# CQRS and Event Sourcing

> **CQRS** (Command Query Responsibility Segregation) separates the write model from the read model. **Event Sourcing** stores every change as an immutable event rather than updating state in place. Together, they enable audit trails, time-travel debugging, and independently scalable reads and writes.

**Level:** 5 · **Topic:** 3 · **Prerequisites:** [Event-Driven Architecture](../02-Event-Driven-Architecture/README.md) · [Distributed Transactions](../../Level-04-Distributed-Systems/04-Distributed-Transactions/README.md)

---

## 🎯 The Problem

Traditional CRUD systems have one data model that serves everyone: your write operations update it, your read operations query it. This creates tension at scale:

- **Read patterns differ wildly from write patterns.** A bank account is written to one transaction at a time, but you might read it 10 different ways: current balance, monthly statement, transaction history, fraud detection view, analytics aggregation.
- **You can't answer "what happened?"** If a customer disputes a charge, your `accounts` table shows the current balance — not the history of how it got there.
- **Scaling reads and writes together is wasteful.** If you have 1,000 reads per second and 10 writes per second, you're over-engineering the write path.
- **Audit compliance is painful.** SOX, PCI-DSS, and banking regulations often require a complete audit trail that traditional UPDATE statements destroy.

---

## 🌍 Real-World Analogy

**CQRS** is like how a company runs. When you need to ask for a budget increase (a command), you fill out an expense request form and hand it to finance. The finance team processes it and updates their records. But when the CFO wants to see a dashboard of all expenses by department (a query), they run a report from a separate read-optimized data warehouse — not by going through every expense form.

**Event Sourcing** is like double-entry bookkeeping in accounting. Your bank never "updates" your balance directly. Every deposit and withdrawal is recorded as a separate journal entry. Your current balance is the *sum* of all those entries. The journal entries are the source of truth; the balance is derived.

---

## 🧠 Core Idea

### CQRS Fundamentals

The core insight: **reads and writes have different shapes**. Separate them.

- **Command side (Write):** Accepts commands (`PlaceOrder`, `TransferFunds`), validates business rules, applies changes, emits events. Optimized for consistency and integrity.
- **Query side (Read):** Answers queries. Often uses a denormalized, read-optimized data store (Elasticsearch, Redis, a separate [read replica](../../Level-02-Data-Layer/01-Database-Replication/README.md), a materialized view). Optimized for speed and flexibility.

You can have one database (CQRS without Event Sourcing) or separate databases. They sync asynchronously via events or projections.

### Event Sourcing Fundamentals

Instead of storing current state:
```sql
UPDATE accounts SET balance = 1050 WHERE id = 'acc-1';
```

You store every event that led to that state:
```
AccountOpened  { accountId: "acc-1", ownerId: "u-42", timestamp: ... }
MoneyDeposited { accountId: "acc-1", amount: 1000,    timestamp: ... }
MoneyDeposited { accountId: "acc-1", amount: 100,     timestamp: ... }
MoneyWithdrawn { accountId: "acc-1", amount: 50,      timestamp: ... }
```

The current balance (1050) is derived by **replaying** these events.

### CQRS and Event Sourcing Together

They're independent patterns but pair beautifully:
- Event Sourcing gives you a rich event stream on the write side
- That event stream drives **projections** (read models) on the query side via CQRS
- Each projection can be a different shape optimized for a specific query pattern

---

## 📊 How It Works

### CQRS Architecture

```mermaid
graph TD
    Client([Client])

    Client -->|"Command:<br/>PlaceOrder"| CS[Command Handler]
    Client -->|"Query:<br/>GetOrderHistory"| QS[Query Handler]

    CS --> WM[(Write Model<br/>Normalized DB<br/>or Event Store)]
    CS -->|"emit event"| Bus[[Event Bus]]
    Bus --> P1[Projection:<br/>Order Summary]
    Bus --> P2[Projection:<br/>User Dashboard]
    Bus --> P3[Projection:<br/>Analytics View]

    P1 --> RM1[(Read Store 1<br/>PostgreSQL)]
    P2 --> RM2[(Read Store 2<br/>Redis Cache)]
    P3 --> RM3[(Read Store 3<br/>Elasticsearch)]

    QS --> RM1 & RM2 & RM3

    style Client fill:#e8f4f8,color:#000
    style CS fill:#d4e0f7,color:#000
    style QS fill:#d4edda,color:#000
    style WM fill:#fff3cd,color:#000
    style Bus fill:#fff3cd,color:#000
    style RM1 fill:#d4edda,color:#000
    style RM2 fill:#d4edda,color:#000
    style RM3 fill:#d4edda,color:#000
    style P1 fill:#f8d7da,color:#000
    style P2 fill:#f8d7da,color:#000
    style P3 fill:#f8d7da,color:#000
```

*Caption: Commands go to the write side, which emits events. Projections consume events and build read-optimized views. Queries hit the optimized read stores — not the write model.*

---

### Event Sourcing: Command to Event to Projection

```mermaid
sequenceDiagram
    participant C as Client
    participant CH as Command Handler
    participant ES as Event Store
    participant PR as Projection Builder
    participant RM as Read Model

    C->>CH: TransferFunds {from: acc-1, to: acc-2, amount: 200}
    CH->>ES: Load events for acc-1
    ES-->>CH: [AccountOpened, MoneyDeposited x2, MoneyWithdrawn]
    CH->>CH: Replay events → current balance = $1050
    CH->>CH: Validate: $1050 >= $200 ✓
    CH->>ES: Append MoneyTransferred event {acc-1 → acc-2, 200}
    ES-->>CH: OK (event #35;5 written)
    CH-->>C: 200 OK

    Note over ES: Event is now permanent and immutable

    ES->>PR: MoneyTransferred event streamed
    PR->>RM: UPDATE account_summary: acc-1 balance=850
    PR->>RM: UPDATE account_summary: acc-2 balance +200
    PR->>RM: INSERT transaction_history record
```

*Caption: The command handler replays events to get current state, validates the business rule, then appends a new event. The projection builder asynchronously updates the read model.*

---

### Snapshots: Avoiding Full Replay

```mermaid
graph LR
    E1[Event 1] --> E2[Event 2] --> Edots["..."] --> E100[Event 100] --> E101[Event 101] --> E102[Event 102]
    E100 -.->|"state saved beside the log"| S[Snapshot<br/>@ event 100]

    subgraph "Without Snapshot"
        R1[Replay ALL 102 events]
    end

    subgraph "With Snapshot"
        R2[Load Snapshot<br/>+ replay events 101-102]
    end

    style S fill:#d4edda,color:#000
    style R2 fill:#d4edda,color:#000
    style R1 fill:#f8d7da,color:#000
```

*Caption: As an entity accumulates hundreds of events, replaying all of them on every command becomes slow. A snapshot captures the materialized state at a point in time; you only replay events since the last snapshot.*

---

### Time-Travel and Audit

```mermaid
graph LR
    ES[["Event Store<br/>─────────────<br/>E1: AccountOpened<br/>E2: MoneyDeposited +1000<br/>E3: MoneyDeposited +100<br/>E4: MoneyWithdrawn -50<br/>E5: SuspiciousActivity flagged<br/>E6: AccountFrozen<br/>E7: MoneyWithdrawn DENIED"]]

    ES -->|replay E1-E3| S1["State @ 2024-01-15<br/>Balance: $1100<br/>Status: Active"]
    ES -->|replay all| S2["Current State<br/>Balance: $1050<br/>Status: Frozen"]
    ES -->|audit query| AQ["Audit: All events by user<br/>after 2024-01-14"]

    style ES fill:#fff3cd,color:#000
    style S1 fill:#d4edda,color:#000
    style S2 fill:#f8d7da,color:#000
    style AQ fill:#d4e0f7,color:#000
```

*Caption: With Event Sourcing you can reconstruct the state of any entity at any point in time. This is invaluable for debugging, auditing, and regulatory compliance.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: A Bank Account Made of Events

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-05-Architecture-Patterns/03-CQRS-and-Event-Sourcing/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Send 200 dollars.** A client sends $200 from account acc-1 to acc-2. For the bank the truth is not a stored balance. It is a list of events.

1. **A command arrives.** A command is a request, and it can still be refused. The command handler first has to check if there is enough money.
2. **Replay the events.** The handler loads all events of acc-1 and adds them up: 1,000 + 100 − 50. The balance is 1,050, which is enough.
3. **Store the transfer.** The handler adds event 5 to the end of the list. The older events stay exactly as they are.
4. **The read view follows.** A moment later the projection builder reads event 5. It names both accounts, so both change in the read model.

*Why does the bank keep the events and not only the balance?* The number 850 does not say how it came about. The events do. When a customer asks about a charge, or an auditor wants proof, the whole story is there. And if the read model breaks, it can be built again from the events.

**Read right after writing.** Writes go to the event store, a list of all changes. Reads come from the read model, a view built from that list. The client sends $200 and looks at the balance at once.

1. **The write path.** The command handler checks the balance and stores event 5. For the bank the transfer is done.
2. **The read path.** The client still sees 1,050. The money is safe, but the view is a moment behind.
3. **The view catches up.** Now the projection builder gets event 5 and updates the read model.
4. **Look again.** The second look shows 850. Both sides agree again. This is eventual consistency.

*Why accept a view that can be out of date?* Because reading and writing can then grow separately. Many more people look at balances than send money, and each view can have the shape its readers need. The app can hide the gap, for example by showing the new balance itself right after the transfer.

**Back to 15 January.** The bank keeps every change as an event. A customer asks: what was my balance on 15 January? Event 4 happened after that day. The replay starts at zero.

1. **Replay from the start.** The first event opens the account, the second one pays in 1,000.
2. **Stop at 15 January.** Event 3 is the last one up to that day, so the replay stops here. The balance on 15 January was 1,100.
3. **Go on to today.** One more event leads to the balance of today, 1,050. The same list answers both questions.

*Could a normal table with a balance column answer this question?* Not by itself. An UPDATE overwrites the old value, and the 1,100 would be gone. Here nothing is overwritten, so you can stop the replay at any point. That helps with audits, and also with finding out when a mistake began.

**A very long list.** An account has 102 events, one for every change. Before every command, such as a transfer, the handler has to work out the balance from them.

1. **Read all of them.** The handler replays the whole list. For 102 events that works, for 50,000 it becomes slow.
2. **Save a snapshot.** The handler saves the balance as it was after event 100. The snapshot lies next to the list. It is not an event.
3. **Start from the snapshot.** The handler starts from the snapshot and replays only two events. The result is the same.

*Events 1 to 100 are in the snapshot now. Can they be deleted?* The balance no longer needs them, but the history does. Without them there is no way back to an earlier day, no audit and no new view built from the start. The snapshot only saves time. It can be thrown away and made again, the events cannot.

</details>

<!-- flow:end -->

---

## 🔧 Types / Variations / Strategies

### CQRS Variations

| Variation | Description | Complexity | When to Use |
|-----------|-------------|------------|-------------|
| **Simple CQRS** | Separate read/write models, one DB | Low | When read queries are complex but you don't need event sourcing |
| **CQRS + Separate DB** | Write to one DB, sync to read DB | Medium | High read:write ratio, need different storage tech |
| **CQRS + Event Sourcing** | Event store drives projections | High | Full audit trail, complex domain, time-travel needed |
| **CQRS + Read Replicas** | Write to primary, query replicas | Low | Read scaling without separate read model |

### Event Store Options

| Tool | Type | Best For |
|------|------|----------|
| **EventStoreDB** | Purpose-built event store | Native event sourcing, subscriptions |
| **Apache Kafka** | Distributed log | High throughput, event streaming |
| **PostgreSQL** (events table) | Relational, append-only table | Teams already on Postgres, lower complexity |
| **DynamoDB (+ Streams)** | Managed table as the append-only store; Streams feed the projections | AWS ecosystems |
| **Axon Framework** | Java framework with event store | Java/Spring teams |

### Projection Patterns

| Pattern | Description |
|---------|-------------|
| **Inline projection** | Read model updated synchronously in the same transaction |
| **Async projection** | Event handler updates read model asynchronously (eventual consistency) |
| **Catch-up subscription** | New projection built by replaying all historical events |
| **Live subscription** | Projection receives only new events going forward |

---

## 🏢 Real-World Examples

**Banking Systems:** The ledger is the original event-sourced system. Your account balance is derived from an append-only list of transactions — every debit and credit is an immutable record, and a correction is a new entry, never an edit. CQRS separates the write side (ledger entries) from the read side (account summary pages, monthly statements, fraud detection scores). Audit and financial-reporting rules such as SOX require that every change be explainable, which an append-only ledger gives you for free.

**Event Sourcing for E-commerce:** An order in Shopify or Amazon isn't just a row with a status column. It goes through events: `OrderPlaced`, `PaymentAuthorized`, `ItemsPicked`, `Shipped`, `Delivered`, `ReturnRequested`, `RefundIssued`. Each event drives different projections: the customer's order status page, the warehouse pick-list, the finance team's revenue report, the carrier's tracking integration.

**Axon Framework (Java ecosystem):** Many Dutch banks and financial institutions use Axon Framework which implements CQRS + Event Sourcing natively. Commands go to aggregates that emit events; those events are stored and projected into query models. The framework handles the boilerplate of event routing, snapshotting, and replay.

---

## ⚖️ Trade-offs

| Pros | Cons |
|------|------|
| Complete audit trail for free | Significantly higher complexity |
| Time-travel: reconstruct any past state | Eventual consistency between write and read models |
| Independently scale reads and writes | Schema evolution for events is hard (events are immutable) |
| Read models can be optimized per use case | Querying is harder — you must think in projections |
| Replay to build new projections retroactively | Event store can grow very large |
| Natural fit for domain-driven design | Requires team familiarity with the pattern |
| Simplifies concurrent writes (append-only) | Cold-start replay can be slow without snapshots |

---

## ✅ When to Use / ❌ When NOT to Use

**Use CQRS when:**
- Your read patterns are complex and different from your write patterns
- You have a high read-to-write ratio (10:1 or more)
- You need multiple views of the same data optimized differently
- Your domain has complex business logic on the write side

**Use Event Sourcing when:**
- You need a complete audit trail (banking, healthcare, compliance)
- You want the ability to replay history and build new read models from it
- Your domain is naturally event-oriented (e.g., trading, order management)
- You need to support temporal queries ("what was the state on date X?")

**Avoid CQRS/Event Sourcing when:**
- Your application is simple CRUD with no complex business logic
- Your team is not experienced with the pattern (steep learning curve)
- You don't need an audit trail or multiple read views
- You're in early-stage product development (adds too much overhead upfront)
- Simple database read replicas would solve your scaling problem

---

## ⚠️ Common Pitfalls

**Eventual consistency surprises:** After writing a command, the read model may not reflect it immediately. If your UI immediately queries the read model after a write, it might show stale data. Either accept this or use optimistic UI updates.

**Event schema evolution:** Events are immutable and permanent. If you rename a field or change a type in an old event, your replay logic breaks. Use versioned events (`OrderPlacedV1`, `OrderPlacedV2`) or upcasters (transformers that convert old events to new schemas on the fly).

**Projection rebuilds take forever:** If you have 10 years of events and need to rebuild a projection, it might take hours. Plan for this: design events to be compact, maintain efficient snapshots, and use parallel processing for rebuilds.

**Using CQRS everywhere:** Not every aggregate needs CQRS. Apply it to the complex, high-traffic parts of your domain. A user preferences screen probably doesn't need an event store.

**The read model is a cache, not a copy:** Your read model can always be rebuilt from events. Don't treat it as authoritative. Don't write to it directly.

---

## 🎤 Interview Tips

- Start with the problem: "Traditional CRUD conflates reads and writes, which creates scaling and auditability challenges."
- Define CQRS in one sentence: "Separate models for writing data and reading data, synchronized asynchronously."
- Define Event Sourcing: "Store events that describe what happened, not the current state. Derive current state by replaying events."
- Emphasize they're **independent patterns** that work well together but aren't required together.
- Mention **projections** — these are the read models built from the event stream.
- Always bring up the trade-offs: eventual consistency, schema evolution, complexity.
- Use banking as your go-to example — everyone understands a bank account ledger.
- Mention snapshots as the solution to slow replay.

---

## 📝 TL;DR

- **CQRS:** separate write model (commands, business logic) from read model (queries, optimized views)
- **Event Sourcing:** store immutable events instead of mutable state; derive current state by replaying events
- **Projection:** a read model built by consuming the event stream
- **Snapshot:** checkpoint of materialized state to avoid replaying all events
- **Key benefit:** full audit trail, time-travel, independent read/write scaling
- **Key cost:** eventual consistency, schema evolution complexity, steep learning curve
- **Use when:** complex domain, audit requirements, high read:write ratio
- **Avoid when:** simple CRUD, small teams, early-stage products

---

## 🧪 Test Yourself

1. A bank account has accumulated 50,000 events over 5 years. How would you prevent balance lookups from becoming slow, without losing the event history?
2. You added a `discountCode` field to `OrderPlaced` events 6 months ago, but older events don't have it. How do you handle replay of old events?
3. A customer places an order and immediately clicks "View My Orders." The order doesn't show up. Why might this happen in a CQRS system, and how would you handle it?
4. Your analytics team wants a new view: "revenue per product category per month." You have 2 years of `OrderPlaced` events. How do you build this view?
5. You're designing a healthcare system to track patient medication history. Why would Event Sourcing be a good fit here?

---

## 📚 Further Reading

- [Martin Fowler — CQRS](https://martinfowler.com/bliki/CQRS.html) — the original explanation
- [Martin Fowler — Event Sourcing](https://martinfowler.com/eaaDev/EventSourcing.html) — the canonical reference
- [Greg Young — CQRS Documents](https://cqrs.files.wordpress.com/2010/11/cqrs_documents.pdf) — the inventor of the term
- [EventStoreDB Documentation](https://developers.eventstore.com/) — purpose-built event store
- [Axon Framework](https://axoniq.io/) — CQRS/ES framework for Java
- Related: [Event-Driven Architecture](../02-Event-Driven-Architecture/README.md) · [Saga & Orchestration](../07-Saga-and-Orchestration/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [Event-Driven Architecture](../02-Event-Driven-Architecture/README.md) · 🏠 [Level 5 — Architecture Patterns](../README.md) · ➡️ **Next:** [Service Discovery](../04-Service-Discovery/README.md)

🧩 **See it applied in:** [24 · Stock Exchange](../../Bonus-Real-World-Architectures/24-Stock-Exchange/README.md) · [12 · Food Delivery (DoorDash / Swiggy)](../../Bonus-Real-World-Architectures/12-Food-Delivery/README.md)

<!-- nav:end -->
