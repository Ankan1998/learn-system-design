# Distributed Transactions

> A **distributed transaction** is an atomic operation that spans multiple services, databases, or shards — ensuring either all parts commit or all parts roll back, even when those parts live on different machines.

**Level:** 4 · **Topic:** 4 · **Prerequisites:** [ACID and Transactions](../../Level-02-Data-Layer/05-ACID-and-Transactions/README.md) · [Consensus: Paxos and Raft](../03-Consensus-Paxos-Raft/README.md) · [CAP Theorem](../01-CAP-Theorem/README.md)

---

## 🎯 The Problem

You're building an e-commerce checkout. When a customer pays:
1. Debit the customer's account (Payment Service / Database A)
2. Reserve the inventory (Inventory Service / Database B)
3. Create the order record (Order Service / Database C)

These must all succeed **together** or all fail together. But they live in separate services, possibly on separate machines. A regular database transaction can't span all three.

What happens if steps 1 and 2 succeed, then step 3 crashes? You've charged the customer and reserved inventory, but there's no order. That's a disaster.

This is the distributed transaction problem.

---

## 🌍 Real-World Analogy

Imagine buying a house: you need to simultaneously sign the purchase contract, transfer the money, and receive the deed. Three separate legal/financial institutions are involved. If any one step fails after the others complete, there's chaos.

Real estate closings solve this with an escrow agent — a trusted third party who holds everything until all conditions are met, then releases simultaneously.

**Two-Phase Commit** is the escrow agent pattern. **Saga** is the "sequence of individual steps with undo procedures if anything goes wrong" pattern.

---

## 🧠 Core Idea

Two main approaches:

| Approach | Mechanism | Guarantees | Drawbacks |
|---|---|---|---|
| **Two-Phase Commit (2PC)** | Coordinator orchestrates prepare → commit | ACID atomicity | Blocking on coordinator failure |
| **Three-Phase Commit (3PC)** | Adds a pre-commit phase | Non-blocking in theory | Doesn't work with network partitions |
| **Saga** | Sequence of local transactions + compensations | Eventual consistency | No isolation between steps |

---

## 📊 How It Works

### Two-Phase Commit (2PC)

2PC uses a **coordinator** (also called a transaction manager) to orchestrate participants.

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant P1 as Payment DB
    participant P2 as Inventory DB
    participant P3 as Order DB

    Note over C,P3: Phase 1 — Prepare
    C->>P1: Prepare (can you commit?)
    C->>P2: Prepare (can you commit?)
    C->>P3: Prepare (can you commit?)

    P1->>P1: Lock rows, write to WAL, do NOT commit yet
    P2->>P2: Lock rows, write to WAL, do NOT commit yet
    P3->>P3: Lock rows, write to WAL, do NOT commit yet

    P1-->>C: Yes (PREPARED)
    P2-->>C: Yes (PREPARED)
    P3-->>C: Yes (PREPARED)

    Note over C,P3: Phase 2 — Commit (all said yes)
    C->>C: Write COMMIT decision to own log
    C->>P1: Commit
    C->>P2: Commit
    C->>P3: Commit

    P1-->>C: Committed ✅
    P2-->>C: Committed ✅
    P3-->>C: Committed ✅

    Note over C,P3: Transaction complete
```

**If any participant says NO in Phase 1:**

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant P1 as Payment DB
    participant P2 as Inventory DB
    participant P3 as Order DB

    C->>P1: Prepare
    C->>P2: Prepare
    C->>P3: Prepare

    P1-->>C: YES (PREPARED)
    P2-->>C: NO (insufficient stock)
    P3-->>C: YES (PREPARED)

    Note over C: One NO → abort entire transaction
    C->>P1: Rollback
    C->>P2: Rollback
    C->>P3: Rollback

    P1-->>C: Rolled back ✅
    P2-->>C: Already aborted ✅
    P3-->>C: Rolled back ✅
```

*Caption: A single NO vote aborts the transaction for everyone, including the participants that were ready to commit.*

### The Blocking Problem — 2PC's Fatal Flaw

What if the **coordinator crashes** after sending COMMIT to P1 but before sending to P2 and P3?

- P1 is committed (locks released, data visible)
- P2 and P3 are in "PREPARED" — they've locked rows and cannot proceed until they hear from the coordinator

This is the **blocking** problem. Participants can be stuck in PREPARED state indefinitely, holding locks, unable to commit or rollback, until the coordinator recovers.

```mermaid
flowchart TD
    A["Coordinator: send COMMIT to P1"] --> B["P1 committed ✅"]
    A --> C["💥 Coordinator crashes!"]
    C --> D["P2 stuck in PREPARED<br/>(holding locks)"]
    C --> E["P3 stuck in PREPARED<br/>(holding locks)"]
    D --> F["⏳ P2 waits...<br/>Cannot commit without coordinator<br/>Cannot rollback safely<br/>(P1 already committed!)"]
    E --> F

    style C fill:#fee2e2,stroke:#ef4444,color:#000
    style D fill:#fef9c3,stroke:#ca8a04,color:#000
    style E fill:#fef9c3,stroke:#ca8a04,color:#000
    style F fill:#fce7f3,stroke:#ec4899,color:#000
```

**Solutions to blocking:**
- **Coordinator recovery log:** Coordinator writes decision to durable log before sending — restart can resume
- **Coordinator replication:** Use Paxos/Raft to replicate the coordinator (Google Spanner does this)
- **Timeouts with heuristic decisions:** Dangerous — participants may guess wrong

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Two-Phase Commit, With and Without a Crash

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-04-Distributed-Systems/04-Distributed-Transactions/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Everyone votes yes.** A checkout touches three databases. Either all three changes happen, or none of them does.

1. **Can you commit?** Phase 1. The coordinator asks every database whether it can commit.
2. **Lock and write down.** Each database locks its rows and writes the change to its own log. Nothing is committed yet.
3. **Three times yes.** A yes is a promise: from now on I can commit whenever you say so.
4. **Write down the decision.** Phase 2. The coordinator first writes the decision into its own log. From here there is no way back.
5. **Commit.** Now it tells everyone to commit. The databases make the change visible and release their locks.
6. **All done.** All three confirm. The payment, the reserved item and the order now exist together.

*Why does this need two rounds, instead of sending “commit” to everyone straight away?* With one round, a database could find out that it cannot commit after another one already has. The first round makes sure that everybody can, and gets a promise to keep it that way. Only then is it safe to say commit.

**One votes no.** The same checkout, but the item is sold out.

1. **Can you commit?** Phase 1. The coordinator asks as before. Payment and Order lock their rows, but Inventory finds that there is not enough stock.
2. **Two yes, one no.** Payment and Order are ready. Inventory says no.
3. **Roll back everywhere.** The coordinator decides to abort and tells all three to roll back.
4. **Nothing happened.** The locks are gone, nobody was charged, and there is no order.

*Why can Payment undo its part so easily, although it had already said yes?* In phase 1 it only locked the rows and wrote the change to its log. Nobody else could see the change, because it was not committed. So rolling back means dropping the change and releasing the locks.

**The coordinator dies.** All three voted yes, and the coordinator has just written COMMIT into its log. Then things go wrong.

1. **Payment hears it.** The coordinator tells Payment first. Payment commits and releases its locks.
2. **The coordinator dies.** Before it can tell Inventory and Order, the coordinator crashes.
3. **Two databases are stuck.** They can only wait, and they keep their rows locked. Everyone else who needs those rows has to wait too.
4. **The coordinator comes back.** After a restart it finds COMMIT in its own log, so it knows how to go on.
5. **The rest commits.** Now Inventory and Order hear it as well. They commit and release their locks at last.

*Why is a crashed coordinator worse than a database that votes no?* A no is an answer: everyone rolls back and releases the locks. Silence is not. A prepared database has promised to commit and may no longer decide for itself, so it holds its locks until the coordinator is back. That is why Google Spanner replicates the coordinator.

**It dies before deciding.** All three voted yes again. This time the coordinator dies before it has written down a decision.

1. **The coordinator dies early.** The coordinator crashes after the votes, but before it writes a decision into its log.
2. **All three are stuck.** All three databases promised to commit and now hear nothing. All of them keep their rows locked.
3. **It decides to abort.** The coordinator is back. Its log holds no decision, so it cannot have told anyone to commit. The safe answer is to abort.
4. **Roll back.** Everyone rolls back and releases the locks. The customer has to try again, but nothing is half done.

*Why may the coordinator roll back here, but not in the case before?* It always writes its decision down before it tells anyone. A log without a decision proves that nobody was told to commit, so undoing everything is safe. In the case before, the log said COMMIT, and Payment had already acted on it.

</details>

<!-- flow:end -->

### Three-Phase Commit (3PC)

3PC adds a "pre-commit" phase between prepare and commit. This allows participants to determine the coordinator's intent even if it crashes.

In theory, 3PC avoids blocking. In practice, it doesn't work under network partitions (which split the cluster and may cause different participants to make different decisions). 3PC is mostly a theoretical solution; real systems rarely use it.

---

## 📊 The Saga Pattern

Saga is the practical alternative. Instead of one giant atomic transaction, you run a **sequence of local transactions**. If any step fails, you run **compensating transactions** to undo the prior steps.

```mermaid
sequenceDiagram
    participant O as Orchestrator
    participant P as Payment Service
    participant I as Inventory Service
    participant OR as Order Service

    Note over O,OR: Happy Path
    O->>P: Charge customer
    P-->>O: Success ✅ (payment_id: 123)

    O->>I: Reserve inventory
    I-->>O: Success ✅ (reservation_id: 456)

    O->>OR: Create order
    OR-->>O: Success ✅ (order_id: 789)

    Note over O: All done! 🎉
```

**When a step fails — compensating transactions run:**

```mermaid
sequenceDiagram
    participant O as Orchestrator
    participant P as Payment Service
    participant I as Inventory Service
    participant OR as Order Service

    O->>P: Charge customer
    P-->>O: Success ✅ (payment_id: 123)

    O->>I: Reserve inventory
    I-->>O: Success ✅ (reservation_id: 456)

    O->>OR: Create order
    OR-->>O: ❌ FAILED (DB down)

    Note over O: Step 3 failed — run compensations in reverse
    O->>I: Cancel reservation (reservation_id: 456)
    I-->>O: Cancelled ✅

    O->>P: Refund payment (payment_id: 123)
    P-->>O: Refunded ✅

    Note over O: System is back to consistent state
```

*Caption: There is no global rollback in a saga: the steps that already succeeded are undone one by one, in reverse order, by their compensating actions.*

### Choreography vs Orchestration

There are two ways to coordinate a Saga:

```mermaid
flowchart LR
    subgraph chor["Choreography (Event-Driven)"]
        direction LR
        PS["Payment<br/>Service"] -->|"PaymentCharged<br/>event"| IS["Inventory<br/>Service"]
        IS -->|"InventoryReserved<br/>event"| OS["Order<br/>Service"]
        OS -->|"OrderCreated<br/>event"| NS["Notification<br/>Service"]
        OS -->|"OrderFailed<br/>event"| IS2["Inventory<br/>Service"]
        IS2 -->|"InventoryReleased<br/>event"| PS2["Payment<br/>Service"]
    end

    subgraph orch["Orchestration (Central Controller)"]
        direction LR
        ORC["Saga<br/>Orchestrator"] -->|"step 1"| PS3["Payment<br/>Service"]
        ORC -->|"step 2"| IS3["Inventory<br/>Service"]
        ORC -->|"step 3"| OS3["Order<br/>Service"]
        ORC -->|"compensate 2"| IS4["Inventory<br/>Service"]
        ORC -->|"compensate 1"| PS4["Payment<br/>Service"]
    end

    style chor fill:#d1fae5,stroke:#059669,color:#000
    style orch fill:#dbeafe,stroke:#3b82f6,color:#000
```

*Caption: In choreography each service reacts to the previous service's event and nobody sees the whole flow, while in orchestration one coordinator calls every step and every compensation.*

| | **Choreography** | **Orchestration** |
|---|---|---|
| **Control** | Decentralized — services react to events | Centralized — orchestrator drives steps |
| **Coupling** | Services know each other's events | Services only know the orchestrator |
| **[Observability](../../Level-06-Scale-and-Reliability/01-Observability/README.md)** | Hard — flow spread across logs | Easy — flow visible in orchestrator |
| **Failure handling** | Complex — each service handles compensations | Easier — orchestrator manages state |
| **Cycle risk** | Easy to create event cycles | Less likely |
| **Best for** | Simple flows, high autonomy | Complex flows, business process visibility |

> See [Level-05-Architecture-Patterns/07-Saga-and-Orchestration](../../Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md) for a deep dive into Saga implementation patterns.

---

## 🔧 Types / Variations / Strategies

### Compensating Transactions — Key Properties

A compensating transaction must:
- **Be idempotent** — running it twice has the same effect as once (see [Idempotency](../07-Idempotency-and-Exactly-Once/README.md))
- **Always succeed eventually** — you can't compensate a compensation
- **Return the system to a semantically valid state** — not necessarily the original state

| Action | Compensation |
|---|---|
| Charge payment | Refund payment |
| Reserve inventory | Release reservation |
| Create order | Cancel order |
| Send email | (Cannot un-send! Mark "cancel confirmed" in user account) |

> Note: Some actions like "send email" are **irreversible**. These are called **pivot transactions** — once you reach them, you must succeed forward. Design Sagas to put irreversible steps last.

### 2PC vs Saga Comparison

| Dimension | 2PC | Saga |
|---|---|---|
| **Atomicity** | True ACID atomicity | Eventual consistency |
| **Isolation** | Full isolation (locks held) | No isolation — intermediate states visible |
| **Blocking** | Yes — on coordinator failure | No — each step is independent |
| **Performance** | Multiple round trips, locks held | Async, no cross-service locks |
| **Complexity** | Protocol complexity | Application logic complexity (compensations) |
| **Best for** | Same-database multi-table ops, Spanner | Microservices, cross-service workflows |

---

## 🏢 Real-World Examples

### Google Spanner — 2PC Over Paxos
Spanner is one of the few systems that makes 2PC practical at scale by making the coordinator itself a Paxos group. If the coordinator fails, Paxos elects a new leader and the transaction can resume. This gives 2PC atomicity without the single-point-of-failure blocking problem. The cost is higher latency.

### Ride-Hailing — Saga with Choreography (and Why Teams Outgrow It)
A trip booking is a natural saga: authorize the payment, match a driver, compute the route. In a choreographed design each service subscribes to the previous step's event and publishes its own, and a failure event (e.g., "payment authorization failed") triggers compensations in the earlier steps. It works until nobody can say where a stuck trip is. That pain is why Uber built Cadence (whose creators later founded Temporal) to run long-lived workflows under an orchestrator instead — see [Saga and Orchestration](../../Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md).

### Amazon — Saga with Orchestration
Amazon's order fulfillment uses orchestration-based Sagas. An order orchestrator tracks state through steps: reserve inventory, charge payment, ship, confirm. If any step fails, the orchestrator runs compensation logic. This keeps the flow visible and auditable.

### Apache Kafka + Kafka Streams — Exactly-Once Semantics
Kafka's "exactly-once semantics" (EOS) uses a form of 2PC internally between the producer, the transaction coordinator (a Kafka broker), and the partition leaders being written to. This provides atomic multi-partition writes — useful for building reliable Saga steps.

---

## ⚖️ Trade-offs

### The Core Tension

```mermaid
flowchart TD
    A["Strong Consistency<br/>(2PC / Spanner)"] -->|"trade"| B["Higher latency<br/>Blocking risk<br/>Harder to scale out"]
    C["Eventual Consistency<br/>(Saga)"] -->|"trade"| D["No isolation<br/>Complex compensation logic<br/>Intermediate state visible"]

    style A fill:#dbeafe,stroke:#3b82f6,color:#000
    style B fill:#fee2e2,stroke:#ef4444,color:#000
    style C fill:#d1fae5,stroke:#059669,color:#000
    style D fill:#fef9c3,stroke:#ca8a04,color:#000
```

*Caption: Neither approach is free: 2PC pays for strong consistency with latency and blocking, while Saga pays for availability with visible intermediate states and compensation logic.*

### When 2PC Holds Locks — Example

With 2PC across Payment and Inventory:
- During Phase 1 ("Prepare"), both databases lock the affected rows
- Locks are held until Phase 2 completes
- If the checkout takes 2 seconds, inventory is locked for 2 seconds
- Under high load, this causes lock contention and slow transactions

---

## ✅ When to Use / ❌ When NOT to Use

### Use 2PC When:
- All participants support XA (the standard 2PC protocol) — e.g., PostgreSQL, MySQL, Oracle
- You need true ACID atomicity across a small number of resources
- Coordinator failure can be tolerated (or coordinator is replicated — like Spanner)
- Transactions are short-lived (minimize lock hold time)

### Use Saga When:
- You're in a microservices architecture — services have separate databases
- Long-running workflows that can't hold locks for their duration
- You can design meaningful compensating transactions
- High throughput is required (no cross-service locks)

### Avoid 2PC When:
- Services are independently owned and don't share a transaction manager
- Transactions are long-running (minutes+)
- You need high availability — 2PC's blocking is unacceptable

### Avoid Saga When:
- You need true isolation — Sagas expose intermediate states
- Compensations are impossible or very complex (many irreversible steps)
- Your team lacks discipline to implement idempotent compensations

---

## ⚠️ Common Pitfalls

1. **Saga without idempotency.** If a Saga step is retried (e.g., network timeout on "charge payment"), you might charge twice. Every Saga step AND its compensation must be idempotent. See [Idempotency](../07-Idempotency-and-Exactly-Once/README.md).

2. **Ignoring intermediate state visibility.** Between steps, the system is in an inconsistent state. Other users might see "order created" before payment succeeds. Design your UI and downstream systems to handle this.

3. **Compensations that can fail.** If your compensation itself can fail and you don't have a retry strategy, you're stuck. Compensations should be retried with exponential backoff until they succeed.

4. **Not considering pivot transactions.** Identify which steps are irreversible early. These should be last in the sequence, not in the middle.

5. **Using 2PC across microservice boundaries.** If you don't own both services, you can't guarantee both will participate in XA transactions. Saga is the answer.

6. **Forgetting about timeouts in 2PC.** The coordinator must not wait forever for a vote: if one is missing after a timeout, it aborts. A participant that has not voted yet may give up as well. Once it has voted yes it may not: it keeps its locks until it hears the decision.

---

## 🎤 Interview Tips

- **Name the 2PC phases:** "Prepare" (can you commit?) and "Commit/Rollback." This is a quick signal of familiarity.
- **Lead with the blocking problem:** "2PC's main weakness is blocking — if the coordinator crashes after the votes, participants holding locks are stuck." This shows real understanding, not just protocol knowledge.
- **Distinguish Saga from 2PC clearly:** "2PC gives real atomicity but holds locks and can block. Saga is eventually consistent, releases locks immediately per step, but has no isolation between steps."
- **Choreography vs Orchestration:** Know both and when to use each. "For a checkout flow with 5+ steps, I'd use orchestration for observability. For a simple 2-step flow between decoupled services, choreography is fine."
- **Always mention idempotency in Saga** — it shows you've thought about failure modes.
- **Mention Spanner** as an example of 2PC done right (coordinator = Paxos group → no blocking).

---

## 📝 TL;DR

- Distributed transactions are needed when a single business operation spans multiple services/databases
- **2PC:** Coordinator asks everyone "can you commit?" → all say yes → coordinator sends commit. Problem: blocking if the coordinator fails after the votes
- **3PC:** Adds a phase to avoid blocking — doesn't work under network partitions
- **Saga:** Sequence of local transactions + compensating transactions for rollback. No isolation, but no cross-service locks and no blocking
- Saga implementations: **Choreography** (event-driven, decentralized) vs **Orchestration** (central controller)
- Key Saga requirements: idempotent steps, idempotent compensations, pivot transactions last
- 2PC works well when one system owns every participant (the shards of Spanner or CockroachDB); Saga is the usual answer across independently owned microservices

---

## 🧪 Test Yourself

1. Describe the two phases of 2PC. What does each participant do in each phase?
2. The coordinator in 2PC crashes after sending COMMIT to participant P1. What happens to P2 and P3, which are in PREPARED state? How do real systems handle this?
3. Design a Saga for hotel + flight + car rental booking. What are the compensating transactions? Which step is the pivot transaction?
4. You're designing a payment service. A client times out on "charge" — should you retry? What property must the "charge" operation have to make retrying safe?
5. Your team debates: use 2PC or Saga for an order checkout that spans three microservices (payment, inventory, order). What factors drive your decision?

---

## 📚 Further Reading

- **DDIA Chapter 9:** *Designing Data-Intensive Applications* by Martin Kleppmann — "Distributed Transactions and Consensus" — best practical overview of 2PC
- **Gray & Reuter (1992):** "Transaction Processing: Concepts and Techniques" — the definitive textbook on 2PC and distributed transactions
- **Saga paper (1987):** Garcia-Molina & Salem, "Sagas" — SIGMOD — the original Saga paper
- **Google Spanner (2012):** "Spanner: Google's Globally Distributed Database" — OSDI 2012 — see Section 4 on transactions and 2PC over Paxos
- **Microservices Patterns (Chris Richardson):** Chapter 4 covers Saga in depth with choreography and orchestration examples
- **Saga pattern deep dive:** [Level-05-Architecture-Patterns/07-Saga-and-Orchestration](../../Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md)
- **Kafka EOS:** "Exactly Once Semantics are Possible: Here's How Kafka Does It" — Confluent engineering blog

---

<!-- nav:start -->

⬅️ **Previous:** [Consensus: Paxos and Raft](../03-Consensus-Paxos-Raft/README.md) · 🏠 [Level 4 — Distributed Systems](../README.md) · ➡️ **Next:** [Leader Election](../05-Leader-Election/README.md)

🧩 **See it applied in:** [21 · Distributed Job Scheduler](../../Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md) · [31 · E-Commerce Platform (Amazon)](../../Bonus-Real-World-Architectures/31-E-Commerce-Platform/README.md) · [46 · Distributed SQL Database (Spanner / CockroachDB)](../../Bonus-Real-World-Architectures/46-Distributed-SQL-Database/README.md) · [20 · Ad Click Aggregator](../../Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/README.md) · [42 · Social Graph Store (Facebook TAO)](../../Bonus-Real-World-Architectures/42-Social-Graph-Store/README.md)

<!-- nav:end -->
