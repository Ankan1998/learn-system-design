# Design Payment System

> A Stripe-like payments platform that charges cards, manages balances, and moves money between parties — with zero double-charges, an immutable audit trail, and exactly-once guarantees at every layer.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) ·
[Saga Pattern](../../Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md) ·
[Distributed Systems](../../Level-04-Distributed-Systems/README.md)

---

## 1. 🎯 Problem & Scope

A payment system is the most correctness-critical software most engineers will ever touch. A bug that double-charges 0.01% of transactions at Stripe's volume (millions/day) means thousands of angry customers and regulatory consequences.

We're designing a **Stripe-like payment processing platform**: merchants integrate our SDK/API to accept card payments; we handle authorization, capture, settlement, and payouts. Money in → hold → capture → settle → payout.

**In scope:** charge creation, authorization, capture, refunds, idempotency, double-entry ledger, PSP/bank integration, webhook delivery, reconciliation.

**Out of scope:** card network infrastructure (Visa/Mastercard internals), fraud ML (treated as a black-box service), KYC/AML onboarding, crypto payments.

---

## 2. 📋 Requirements

### Functional
- Merchants create charges via API (card, ACH, wallet)
- Authorize → capture (two-step) or charge immediately (auth+capture)
- Issue refunds (full or partial)
- Receive webhook callbacks on payment events
- Query transaction history and balance
- Reconcile with external PSP/bank statements nightly

### Non-Functional
- **Zero double-charges** — retries must be idempotent
- **Exactly-once ledger entries** — every debit has a matching credit
- Charge API [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) latency **< 800 ms** (PSP round-trip dominates)
- **99.999% availability** (5 nines) for charge creation
- Financial data must be **strongly consistent** — no eventual consistency on money
- PCI-DSS Level 1 compliance; card data never touches merchant servers
- Audit log immutable, retained 7 years

---

## 3. 🧮 Capacity Estimation

**Transaction volume**
- 5 M charges/day → **58 charges/s** average
- Peak (Black Friday): 10× → **580 charges/s**
- Each charge triggers ≈4 ledger entries (debit customer, credit merchant, debit fee, credit revenue)
- → 2 300 ledger writes/s peak

**Storage**
- Charge record: 1 KB × 5 M/day × 365 × 7 years = **~13 TB** over retention window
- Ledger entries: 4× charge records = **~52 TB** (append-only, never updated)
- Idempotency key store: 5 M/day × 30-day window = 150 M active keys × 256 bytes = **~38 GB** (fits in Redis)

**Webhooks**
- 5 M charges × 3 events avg (created, succeeded, settled) = 15 M webhook deliveries/day → **175/s**
- Each webhook retried up to 5× with exponential backoff → 75 M HTTP calls/day peak

**Reconciliation**
- PSP sends batch file nightly: 5 M rows × 512 bytes = **2.5 GB** file — trivial

---

## 4. 🔌 API Design

```http
# Create a charge (idempotency key required)
POST /v1/charges
Idempotency-Key: merchant-order-abc-001
Body: {
  "amount": 2000,          // cents
  "currency": "usd",
  "payment_method": "pm_card_visa",
  "capture": true,
  "metadata": { "order_id": "ord_123" }
}
→ 200 { id: "ch_xyz", status: "succeeded", amount: 2000, ... }
→ 200 (on retry with same key — same response, no double charge)
→ 402 { error: "card_declined" }

# Two-step: authorize only
POST /v1/charges
Body: { ..., "capture": false }
→ 200 { id: "ch_abc", status: "authorized" }

# Capture authorized charge
POST /v1/charges/{chargeId}/capture
Body: { "amount": 1800 }   // can capture less than authorized
→ 200 { status: "succeeded" }

# Refund
POST /v1/refunds
Body: { "charge": "ch_xyz", "amount": 500 }
→ 200 { id: "re_zzz", status: "pending" }

# List charges
GET /v1/charges?limit=10&starting_after=ch_old
→ 200 { data: [...], has_more: true }

# Webhook endpoint (registered by merchant)
POST https://merchant.com/webhook
Body: { "type": "charge.succeeded", "data": { "object": { ... } } }
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    MERCHANT {
        uuid id PK
        string name
        string apiKey
        enum status "ACTIVE|SUSPENDED"
    }
    PAYMENT_METHOD {
        uuid id PK
        uuid merchantId FK
        string type
        string last4
        string vaultToken
    }
    CHARGE {
        uuid id PK
        uuid merchantId FK
        uuid paymentMethodId FK
        int amountCents
        string currency
        enum status "PENDING|AUTHORIZED|SUCCEEDED|FAILED|REFUNDED"
        string idempotencyKey
        string pspChargeId
        timestamp createdAt
    }
    LEDGER_ENTRY {
        uuid id PK
        uuid chargeId FK
        string accountId
        string entryType
        int amountCents
        string currency
        timestamp createdAt
    }
    REFUND {
        uuid id PK
        uuid chargeId FK
        int amountCents
        enum status "PENDING|SUCCEEDED|FAILED"
        string pspRefundId
    }
    IDEMPOTENCY_KEY {
        string key PK
        uuid merchantId FK
        string requestHash
        json response
        enum status "PROCESSING|COMPLETE"
        timestamp expiresAt
    }
    WEBHOOK_DELIVERY {
        uuid id PK
        uuid merchantId FK
        string eventType
        json payload
        int attemptCount
        enum status "PENDING|DELIVERED|FAILED"
        timestamp nextRetry
    }

    CHARGE }o--|| MERCHANT : "created by"
    CHARGE }o--|| PAYMENT_METHOD : "uses"
    LEDGER_ENTRY }o--|| CHARGE : "records"
    REFUND }o--|| CHARGE : "reverses"
    IDEMPOTENCY_KEY }o--|| MERCHANT : "scoped to"
```

*Caption: Notice that every money-related entity hangs off CHARGE, while idempotency keys are scoped per merchant so retries dedupe within one merchant's namespace.*

**Storage choices:**
- **PostgreSQL** — CHARGE, LEDGER_ENTRY, REFUND: ACID transactions, row-level locks, strong consistency. Sharded by `merchantId` for write scale.
- **Redis** — IDEMPOTENCY_KEY store: TTL-based expiry, sub-millisecond lookup, ~38 GB fits comfortably
- **Cassandra** — WEBHOOK_DELIVERY: high write throughput, retry queue with TTL
- **Vault (HashiCorp)** — card PAN → vault token mapping (PCI scope isolation)

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Merchant(["🏪 Merchant<br/>Server / SDK"])
    APIGW["API Gateway<br/>(TLS termination,<br/>auth, rate limit)"]
    IK["Idempotency<br/>Layer"]
    CS["Charge Service<br/>(orchestrator)"]
    LS["Ledger Service<br/>(double-entry)"]
    PS["PSP Adapter<br/>(Stripe/Adyen/Braintree)"]
    WH["Webhook<br/>Service"]
    RS["Reconciliation<br/>Service (nightly)"]
    Fraud["🔍 Fraud<br/>Service (async)"]
    Vault["🔐 Card Vault<br/>(PCI boundary)"]
    PG[("🐘 PostgreSQL<br/>Charges + Ledger<br/>sharded by merchantId")]
    Redis[("⚡ Redis<br/>Idempotency keys<br/>+ rate limits")]
    Cass[("🗃️ Cassandra<br/>Webhook queue")]
    PSP(["🏦 External PSP<br/>(Stripe/Adyen)"])
    Bank(["🏛️ Bank<br/>(ACH/wire)"])
    S3[("☁️ S3<br/>Reconciliation<br/>files")]

    Merchant -->|"POST /v1/charges<br/>Idempotency-Key: ..."| APIGW
    APIGW --> IK
    IK -->|"key seen → return cached"| Merchant
    IK <-->|"check key,<br/>store response"| Redis
    IK -->|"new key → proceed"| CS
    CS --> Fraud
    CS --> Vault
    CS --> PS
    PS --> PSP
    PSP -->|"async webhook"| CS
    CS --> LS
    LS --> PG
    CS --> WH
    WH --> Cass
    WH -->|"HTTP POST"| Merchant
    Bank -->|"batch file"| S3
    S3 --> RS
    RS --> PG

    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef svc fill:#dcfce7,stroke:#86efac,color:#000
    classDef ext fill:#fce7f3,stroke:#f9a8d4,color:#000
    classDef infra fill:#fef9c3,stroke:#fde047,color:#000

    class PG,Redis,Cass,S3 store
    class CS,LS,PS,WH,RS,Fraud,IK svc
    class PSP,Bank,Merchant ext
    class APIGW,Vault infra
```

*Caption: Notice the idempotency layer sits before the Charge Service, and card data reaches the PSP only through the Vault's PCI boundary.*

**Walk-through (successful charge):**
1. Merchant POSTs `/v1/charges` with `Idempotency-Key: order-abc-001`.
2. **Idempotency layer** checks Redis: key not seen → insert `{key, status:PROCESSING}` and proceed.
3. **Charge Service** calls Fraud Service (async, non-blocking for low-risk scores).
4. Charge Service calls Card Vault to exchange payment method ID for a PSP token (card number never leaves PCI boundary).
5. **PSP Adapter** sends authorization request to the external PSP. PSP responds synchronously (or via webhook for async flows).
6. On authorization success, Charge Service writes CHARGE record (status=AUTHORIZED) in a DB transaction that also calls **Ledger Service** to write the four double-entry rows.
7. If `capture:true`, Charge Service immediately sends a capture request to PSP; CHARGE status → SUCCEEDED.
8. Idempotency layer updates Redis: `{key, status:COMPLETE, response: <charge_json>}`.
9. **Webhook Service** enqueues a `charge.succeeded` event; delivers with retries.

---

## 7. 🔬 Deep Dives

### 7.1 Idempotency Keys — No Double Charge on Retry

The internet is unreliable. A merchant's server times out waiting for a response and retries. Without idempotency, we'd charge the customer twice.

**The pattern** (see [Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)):

```
1. Receive request with Idempotency-Key: K
2. ATOMIC: SET key K → {status: PROCESSING} NX (only if not exists)
   a. If SET succeeded → we are the first; proceed with charge
   b. If SET failed → key exists
      i.  status=COMPLETE → return stored response (deduplicated)
      ii. status=PROCESSING → 409 "request in flight" (ask client to wait and retry)
3. Execute charge (PSP call, ledger write)
4. Update Redis: key K → {status: COMPLETE, response: <result>}
```

The `NX` (only-if-not-exists) atomic Redis operation is the critical step. Between step 2 and 4, if the server crashes, the key is left in `PROCESSING`. A sweeper job after a timeout (e.g., 60 s) resets stuck `PROCESSING` keys so retries can proceed. The crash may have happened after the PSP charged the card, so the PSP call must carry the same key K: then the PSP recognizes the repeated request and does not charge again.

```mermaid
sequenceDiagram
    participant M as Merchant
    participant API as Idempotency Layer
    participant Redis
    participant CS as Charge Service
    participant PSP

    M->>API: POST /charges (Key: K)
    API->>Redis: SET K {PROCESSING} NX EX 3600
    Redis-->>API: OK (new key)
    API->>CS: Process charge
    CS->>PSP: Authorize and capture $20 (Key: K)
    PSP-->>CS: Approved
    CS-->>API: ch_xyz succeeded
    API->>Redis: SET K {COMPLETE, ch_xyz} EX 30 days
    API-->>M: 200 ch_xyz

    Note over M: Network timeout — merchant retries
    M->>API: POST /charges (Key: K) [retry]
    API->>Redis: SET K {PROCESSING} NX
    Redis-->>API: FAIL (key exists)
    API->>Redis: GET K
    Redis-->>API: {COMPLETE, ch_xyz}
    API-->>M: 200 ch_xyz (same response, no new charge)
```

*Caption: The first request claims the key and does the work, and the retry finds the stored result and returns it without touching the payment provider again.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Pay Once, Even If You Ask Twice

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/17-Payment-System/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**The answer gets lost.** A merchant charges a card $20. The request carries a name that the merchant has chosen for this order, the idempotency key K.

1. **A charge with a key.** Before anything happens to the card, the request passes the Idempotency Layer.
2. **The key is new.** Redis stores K only if it does not exist yet. K is new, so this request is the first one and may go on.
3. **The card is charged.** The payment service provider (PSP) accepts the card. The Charge Service reports the finished charge, ch_xyz.
4. **The answer gets lost.** The result is saved under K. Then the network fails, and the merchant does not know whether the customer has paid.
5. **The merchant tries again.** The merchant repeats the request with the same key. This time Redis refuses to create K, because it is there already.
6. **The saved answer comes back.** The merchant gets the answer that was lost before. The Charge Service and the PSP hear nothing of the retry.

*Why does the layer claim the key before the charge, and not after it?* Two equal requests can arrive at almost the same moment. If the key were stored only at the end, neither would find it, and both would charge the card. Redis lets only one request create the key, and only this one goes on.

**A new key for the retry.** The first charge went through with key K, but the merchant never got the answer. Its program tries again and makes up a new key, K2.

1. **The same order, a new key.** Redis has never seen K2, so the layer lets the request pass.
2. **The card is charged again.** The payment service provider (PSP) does not know K2 either. For it this is a normal new charge, and it accepts.
3. **Nobody notices.** The merchant sees one success and thinks that all is well. The customer has paid $40 for one order.

*How should the merchant choose the key?* One key for one order. The merchant creates it together with the order, stores it, and sends the same key with each retry, even after a restart. Only a new purchase gets a new key. The layer cannot repair a wrong key later.

**An impatient retry.** A charge with key K is under way, but the payment service provider (PSP) is slow today. The merchant stops waiting and sends the same request again.

1. **The same request again.** The first request has already claimed K. So Redis refuses, and the second request may not go on.
2. **Not finished yet.** The layer answers with status 409: the first request is still running. The merchant should wait a little and ask again.
3. **The first one finishes.** The PSP answers at last. The result is saved under K.
4. **The next try gets the result.** Three requests, one charge. The merchant now has its answer.

*What happens if the server crashes while K is PROCESSING?* No result ever arrives, and every retry would get a 409. So a cleanup job resets the key after about a minute. But the PSP may have charged the card already. That is why it gets the same key K: then a repeated request does no harm there either.

</details>

<!-- flow:end -->

### 7.2 Double-Entry Ledger

Every financial transaction is recorded as **balanced debit/credit pairs**. This is a 500-year-old accounting principle that makes bugs visible: if debits ≠ credits, something is wrong.

**Example: $20 charge with $0.58 processing fee**

| account | entry_type | amount |
|---|---|---|
| customer:cust_abc | DEBIT | +$20.00 |
| merchant:merch_xyz | CREDIT | +$20.00 |
| merchant:merch_xyz | DEBIT | +$0.58 |
| revenue:fees | CREDIT | +$0.58 |

Sum of debits = Sum of credits = $20.58. ✓

The ledger is **append-only** — entries are never updated or deleted. A refund is a new set of offsetting entries, not a deletion. This creates a complete audit trail.

```mermaid
flowchart LR
    A["Charge $20<br/>ch_xyz"] -->|"4 ledger entries"| L[(Ledger)]
    B["Refund $5<br/>re_abc"] -->|"4 offsetting entries"| L
    C["Settlement<br/>batch"]--->|"2 entries<br/>(move from liability→bank)"| L
    L --> V["∑ debits = ∑ credits<br/>at all times ✓"]

    classDef op fill:#dcfce7,stroke:#86efac,color:#000
    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef check fill:#fef9c3,stroke:#fde047,color:#000
    class A,B,C op
    class L store
    class V check
```

**Implementation:** Ledger writes are **inside the same DB transaction** as the charge status update. You can't have a SUCCEEDED charge without ledger entries, and vice versa.

### 7.3 The Authorize → Capture Saga

For delayed fulfillment (e.g., hotel, car rental), merchants authorize at booking but capture at delivery. The authorize and capture are two separate PSP calls, separated by hours or days.

This is a **distributed saga** (see [Saga Pattern](../../Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md)):

```
Step 1: Authorize   → CHARGE.status = AUTHORIZED, PSP holds funds
Step 2: Capture     → CHARGE.status = SUCCEEDED,  PSP settles
```

Compensating transactions:
- If capture fails → issue void (cancel authorization)
- If merchant never captures → authorization expires (typically 7 days), void automatically

Authorization expirations are tracked with a background job. Merchants who try to capture an expired auth get a clear error and must re-authorize.

### 7.4 Reconciliation — Trust but Verify

Even with correct code, discrepancies arise: network timeouts leave ambiguous PSP states, bank batches arrive late, clock skew causes ordering issues. **Nightly reconciliation** is the safety net.

```
1. PSP sends batch CSV: {psp_charge_id, amount, status, settled_at}
2. Reconciliation Service joins against our CHARGE table
3. Three buckets:
   a. MATCH — psp amount = our amount, statuses agree → OK
   b. MISSING_IN_PSP — we show SUCCEEDED, PSP doesn't have it → investigate
   c. MISSING_IN_US — PSP has a charge we don't → investigate (very rare)
4. Discrepancies → alert on-call + create DISCREPANCY records
5. Auto-resolve if PSP webhook arrives within 24h after batch shows it pending
```

Reconciliation runs on S3-stored batch files using a Spark job, joining ~5 M rows with our DB records. It's tolerant of ordering — we reconcile by `psp_charge_id`, not time.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Symptom | Mitigation |
|---|---|---|
| PSP latency | 95th percentile charge latency degrades | [Circuit breaker](../../Level-05-Architecture-Patterns/06-Resilience-Patterns/README.md); async capture with webhook; multiple PSP providers |
| Ledger write hot spots | High-revenue merchants → hot DB shard | Keep each charge and its ledger entries on the merchant's shard (one local transaction), give very large merchants a dedicated shard, and move balance aggregation off the hot path into an async rollup |
| Idempotency key lookup | Redis becomes bottleneck | Redis Cluster; key scoped per merchant (data locality) |
| Webhook delivery | Slow merchant endpoint backs up queue | Per-merchant delivery queue; timeout after 10 s; max 5 retries |
| Reconciliation lag | Discrepancies undetected for 24h | Supplement batch with real-time PSP webhook events |

**Failure modes:**
- **PSP timeout during authorization** — CHARGE stays PENDING; idempotency key in PROCESSING; the sweeper resets the key after a timeout; the retry repeats the PSP call with the same key K and gets the real outcome instead of a second charge.
- **Server crash after PSP auth, before ledger write** — On restart, CHARGE is PENDING while PSP shows AUTHORIZED; a retry with the same key K brings back the PSP's result; without a retry, reconciliation detects it, followed by manual remediation or an automated void.
- **Idempotency Redis failure** — Fall back to DB-based idempotency table (slower, but correct). Pre-provision DB table as fallback.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Consistency model | Strong (PostgreSQL ACID) | Eventual (NoSQL) | Money requires correctness; CAP → CP |
| Ledger storage | Relational (PostgreSQL) | Append-only Kafka log | Relational joins needed for balance queries and reconciliation |
| Idempotency store | Redis (fast) | DB table | Sub-ms dedup check; DB fallback for Redis failure |
| PSP integration | Synchronous auth + async webhook | Fully async | Sync gives immediate user feedback; webhook for reliability |
| [Shard key](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md) | `merchantId` | `chargeId` | All merchant data co-located for balance queries; hot merchant mitigated by DB routing layer |

---

## 10. 🌐 How It's Actually Done

**Stripe** stores its core data in DocDB, an in-house database-as-a-service built on MongoDB with a custom sharding and data-movement layer. Their idempotency implementation is exactly as described — idempotency keys stored with PROCESSING/COMPLETE states, scoped to the API version and endpoint.

**Stripe's ledger** is described in public talks as a double-entry bookkeeping system with append-only rows. They perform a "ledger check" where total debits must equal total credits; any imbalance triggers an immediate incident.

**PayPal** uses a similar saga pattern for their payment flows, with explicit compensation transactions for each failure mode codified in their order management system.

**Reconciliation at scale:** Stripe processes hundreds of billions of dollars and runs reconciliation against every card network and bank partner. They've published that they catch ~0.002% discrepancy rates, almost always due to network timeouts creating "phantom" transactions.

**PCI compliance:** Card numbers are tokenized at the edge (Stripe.js, Elements) — the raw PAN never reaches the merchant or the application server. Our "Card Vault" mirrors this design.

---

## 11. 📝 Summary

| Aspect | Decision |
|---|---|
| No double charges | Idempotency keys with atomic Redis NX + PROCESSING/COMPLETE state machine |
| Financial correctness | Double-entry ledger; append-only; written in same transaction as charge status |
| PSP integration | Sync auth + async capture webhook; circuit breaker; multiple PSPs |
| Auth→capture flow | Distributed saga with compensating void on failure/expiry |
| Reconciliation | Nightly batch join (PSP CSV vs. DB) + real-time webhook cross-check |
| PCI compliance | Card Vault tokenization at the [TLS](../../Level-00-Foundations/06-HTTP-and-HTTPS/README.md) edge; PAN never in application layer |

The two non-negotiable pillars are **idempotency** (no double charges on retry) and **double-entry ledger** (every dollar has a matching debit and credit). Every other design decision flows from these two correctness requirements.

---

<!-- nav:start -->

⬅️ **Previous:** [16 · Ticketmaster](../16-Ticketmaster/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [18 · Distributed Cache](../18-Distributed-Cache/README.md)

<!-- nav:end -->
