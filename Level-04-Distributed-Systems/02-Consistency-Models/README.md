# Consistency Models

> A **consistency model** is a contract between a distributed system and its clients that defines what values a read is allowed to return relative to prior writes — ranging from "always the absolute latest" (linearizability) to "eventually the same" (eventual consistency).

**Level:** 4 · **Topic:** 2 · **Prerequisites:** [CAP Theorem](../01-CAP-Theorem/README.md) · [Database Replication](../../Level-02-Data-Layer/01-Database-Replication/README.md)

---

## 🎯 The Problem

Your distributed database has three replicas. A client writes `x = 42`. A millisecond later, *another* client reads `x` from a different replica. What should it get?

The answer depends on the **consistency model** the system promises. Should the read always see `42`? Is it okay to see `0` for a while? Can it see `42` and then `0` on the next read?

These aren't bugs — they're intentional design choices, each with different performance and correctness implications.

---

## 🌍 Real-World Analogy

Think of updating your profile photo on a social network:

- **Linearizability:** The moment you tap "Save," everyone in the world sees your new photo instantly. Like magic — but expensive.
- **Read-your-writes:** *You* see your new photo immediately. Your friends might see the old one for a few seconds.
- **Eventual consistency:** The photo will propagate to everyone... eventually. Right after you save it, some of your friends see the old photo and some see the new one.
- **Strong eventual consistency:** Everyone will converge to the same photo — anyone who has received the same set of changes sees the same result, no matter what order those changes arrived in.

Each model trades off freshness, performance, and reasoning complexity.

---

## 🧠 Core Idea

Consistency models form a **spectrum** — stronger models give you more guarantees but cost more (latency, coordination). Weaker models perform better but require you (the application developer) to handle more edge cases.

### The Critical Distinction: Linearizability vs Serializability

These are **different** and commonly confused — even in interviews.

| | **Linearizability** | **Serializability** |
|---|---|---|
| **Domain** | Single-object, concurrent operations | Multi-object transactions |
| **Guarantee** | Operations appear instantaneous, in real-time order | Transactions appear to run one-at-a-time (some serial order) |
| **Scope** | Per-object (register) model | Transaction model |
| **Analogy** | Atomic flip of a switch | Multiple books checked out in a consistent library state |
| **Where used** | etcd, ZooKeeper (writes), Spanner (for single ops) | PostgreSQL, MySQL (transactions) |

> Combining both gives you **strict serializability** (also called "external consistency") — what Google Spanner provides.

---

## 📊 How It Works

### The Consistency Spectrum

```mermaid
graph TD
    A["⬆ Strongest<br/>Strict Serializability<br/>= Linearizable + Serializable"]:::strong
    B["Linearizability (single objects)<br/>Serializability (transactions)"]:::strong
    C["Sequential Consistency"]:::medium
    D["Causal Consistency<br/>(+ session guarantees)"]:::medium
    E["Monotonic Reads / Writes<br/>Read-Your-Writes"]:::weak
    F["Eventual Consistency"]:::weak
    G["⬇ Weakest<br/>No guarantees"]:::weakest

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G

    classDef strong fill:#fee2e2,stroke:#ef4444,color:#000
    classDef medium fill:#fef9c3,stroke:#ca8a04,color:#000
    classDef weak fill:#d1fae5,stroke:#059669,color:#000
    classDef weakest fill:#f3f4f6,stroke:#9ca3af,color:#000
```

*Stronger = more guarantees, higher cost. Weaker = more performance, more application complexity. Linearizability and serializability share a rung because neither implies the other: one is about real-time order on a single object, the other about isolation across a transaction.*

### Consistency Model Definitions

```mermaid
flowchart LR
    subgraph strong["Strong Models"]
        L["Linearizability<br/>Reads always see latest write<br/>Operations appear instantaneous"]
        S["Serializability<br/>Transactions appear serial<br/>No interleaving anomalies"]
    end

    subgraph medium["Medium Models"]
        SEQ["Sequential Consistency<br/>All nodes see same order<br/>(not necessarily real-time order)"]
        CAU["Causal Consistency<br/>Causally related ops ordered<br/>Concurrent ops may differ"]
    end

    subgraph client["Client-Centric (Session) Models"]
        RYW["Read-Your-Writes<br/>You always see your own writes"]
        MR["Monotonic Reads<br/>Reads never go backwards"]
        MW["Monotonic Writes<br/>Your writes applied in order"]
        WFR["Writes-Follow-Reads<br/>Write after read is ordered after it"]
    end

    subgraph weak["Weak Models"]
        EV["Eventual Consistency<br/>All replicas converge eventually"]
        BS["Bounded Staleness<br/>Data at most K seconds/ops old"]
    end

    style strong fill:#fee2e2,stroke:#ef4444,color:#000
    style medium fill:#fef9c3,stroke:#ca8a04,color:#000
    style client fill:#dbeafe,stroke:#3b82f6,color:#000
    style weak fill:#d1fae5,stroke:#059669,color:#000
```

*Caption: Notice that client-centric session models only constrain what a single client observes, while the strong and medium models constrain what every node sees.*

---

## 🔧 Types / Variations / Strategies

### Complete Model Reference Table

| Model | Guarantee | Example Systems | Cost |
|---|---|---|---|
| **Linearizability** | Every operation appears instantaneous; reads reflect all prior writes | etcd, ZooKeeper (writes only; its plain reads can be stale), Spanner | High (consensus required) |
| **Strict Serializability** | Linearizable + serializable transactions | Google Spanner, FoundationDB | Highest |
| **Serializability** | Transactions appear to run one at a time | PostgreSQL (SERIALIZABLE isolation) | High |
| **Sequential Consistency** | All nodes agree on operation order, but order may lag real time | Early Lamport papers; some CPUs | Medium |
| **Causal Consistency** | If A causes B, everyone sees A before B; unrelated ops may differ | COPS (research), MongoDB causal sessions | Medium |
| **Read-Your-Writes** | After you write, your subsequent reads reflect it | Most web sessions, sticky sessions | Low |
| **Monotonic Reads** | Once you read a value, you never read an older one | Pinned replica sessions | Low |
| **Monotonic Writes** | Your writes are applied in the order you sent them | Most single-threaded clients | Low |
| **Bounded Staleness** | Reads are at most T seconds or K versions behind | Azure Cosmos DB option | Low-Medium |
| **Eventual Consistency** | Replicas will converge if writes stop; no ordering guarantee | Cassandra, DynamoDB, DNS | Lowest |

### Session / Client-Centric Guarantees Detail

Session guarantees are *per-client* — they describe what *you* see, not what everyone sees.

```mermaid
sequenceDiagram
    participant C as Client
    participant R1 as Replica 1
    participant R2 as Replica 2

    Note over C,R2: Read-Your-Writes
    C->>R1: write(x = 10)
    R1->>R1: store x=10
    R1-->>C: OK
    C->>R2: read(x)
    Note over R2: R2 hasn't synced yet
    R2-->>C: Not up to date, ask R1
    C->>R1: read(x)
    R1-->>C: x=10 ✅

    Note over C,R2: Monotonic Reads (new example: x was 3, then 5, then 10)
    C->>R1: read(x)
    R1-->>C: x=5
    C->>R2: read(x)
    Note over R2: R2 must return 5 or something newer
    R2-->>C: x=5 or x=10 ✅ (never the older x=3)
```

*Caption: Both guarantees stop a client from seeing time run backwards when it switches replicas: its own writes are always visible, and a later read never returns older data than an earlier one.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: One Write, Three Promises

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-04-Distributed-Systems/02-Consistency-Models/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Eventual consistency.** The system promises only this: if the writes stop, all replicas have the same value at some point. At the start x is 0 everywhere.

1. **A quick write.** Replica 1 stores the value and says “done” at once. The other two know nothing yet.
2. **One copy arrives.** Replica 2 gets its copy. The copy for Replica 3 takes longer.
3. **The first read.** The reader happens to reach Replica 2 and gets the new value. One question, one answer.
4. **The second read.** First 42, then 0: for the reader, time seems to run backwards. This model allows it.
5. **The last copy arrives.** Now all three replicas agree. “Eventual” means exactly that, and it gives no time limit.

*Why would anyone choose a system that can show old values?* Because it is fast and hard to stop. A write waits for one replica, and any replica can answer a read, even when the others are far away or down. For likes or product recommendations, a value that is a little old does no harm.

**Read your own writes.** “Read your own writes” is a session guarantee, a promise to one client: you see what you have written yourself. At the start x is 0 everywhere.

1. **You write.** You write to Replica 1 and get a version number back. Your session remembers it.
2. **You read somewhere else.** Your question carries the version you need. Replica 2 sees that it is behind and sends you to Replica 1.
3. **Now you see your write.** Replica 1 has version 1 and answers. The promise is kept, for the price of a second question.
4. **Someone else reads.** The other client gets the old value. The promise was made to you, not to everyone.
5. **The copy arrives.** Once Replica 2 has caught up, it can answer you as well.

*Why not send every read to Replica 1? It always has the newest value here.* Then one replica would do all the work, and the others would only be spare copies. With a version number most reads can go to any replica that is new enough. Only a read that comes too early has to go somewhere else.

**Linearizable.** The system promises that every read returns the latest finished write, whichever replica you ask. Replica 1 is the leader. At the start x is 0 everywhere.

1. **The leader sends copies.** The leader does not say “done” yet. It first sends the value to the others. The copy for Replica 3 is lost.
2. **Two of three are enough.** Two of three replicas have the value. That is a majority, and only now is the write done.
3. **Ask the slow replica.** Replica 3 still holds 0, and it cannot know that this is old. So it does not trust its own copy and asks the leader first.
4. **Check, then answer.** The leader makes sure that a majority still follows it. Then the value travels back, and Replica 3 stores it too. This read took six messages.
5. **Replica 3 is cut off.** Without the leader Replica 3 cannot keep the promise, so it returns an error. Strong consistency costs messages, time and availability.

*Why does a lock need this strong promise, and a list of likes does not?* If a replica that is behind says that a lock is free, two clients take it, and both believe that they are alone. That can destroy data. A like that shows up a second later hurts nobody. So pay for the strong promise only where an old value does real damage.

</details>

<!-- flow:end -->

---

## 🏢 Real-World Examples

### 1. Google Spanner — Strict Serializability
Spanner provides externally consistent (strict serializable) transactions globally. It achieves this via TrueTime (GPS + atomic clock synchronization — see [Clocks and Ordering](../06-Clocks-and-Ordering/README.md)) and Paxos. The cost is real: commits must wait for the uncertainty window to close (commit-wait), adding ~7ms of guaranteed latency. For global financial transactions, that's worth it.

### 2. Cassandra — Tunable Consistency
Cassandra lets you specify the consistency level per operation. The formula:
- `R + W > N` → strong consistency (every read quorum overlaps every write quorum in at least one replica)
- `W = 1, R = 1` → eventual consistency (fastest, weakest)

With `N=3, R=2, W=2` (quorum), you get strong consistency *without* strict linearizability — two reads in parallel can still see different things if timed just right.

### 3. DynamoDB — Eventually Consistent + Strongly Consistent Reads
DynamoDB defaults to eventually consistent reads (replicated asynchronously). Strongly consistent reads (`ConsistentRead: true`) route to the leader and always return the latest committed data — but cost 2× read capacity units and add latency.

### 4. MongoDB — Causal Consistency Sessions
MongoDB 3.6+ supports causal consistency via session tokens. Operations tagged with a session are routed to replicas that have applied at least that session's writes — guaranteeing read-your-writes and monotonic reads within a session, without requiring global coordination.

### 5. Azure Cosmos DB — Five Consistency Levels
Cosmos DB is notable for explicitly exposing five tunable consistency levels to developers: Strong, Bounded Staleness, Session, Consistent Prefix, and Eventual. This is the clearest commercial implementation of the consistency spectrum concept.

---

## ⚖️ Trade-offs

### The Fundamental Triangle

| Goal | Cost You Pay |
|---|---|
| Strong consistency | Higher latency, more coordination overhead, lower availability |
| High availability | Possible stale reads, application must handle conflicts |
| Low latency | Weaker consistency guarantees |

### Linearizability vs Serializability — Side by Side

```mermaid
flowchart LR
    subgraph Lin["Linearizability"]
        L1["Single object<br/>(one key, one register)"]
        L2["Real-time order<br/>(wall clock matters)"]
        L3["Concurrent ops<br/>(not transactions)"]
    end

    subgraph Ser["Serializability"]
        S1["Multiple objects<br/>(full transaction scope)"]
        S2["Logical order<br/>(some serial order, not necessarily real-time)"]
        S3["Grouped operations<br/>(BEGIN...COMMIT)"]
    end

    Lin -.->|"combine"| SS["Strict Serializability<br/>(Google Spanner)"]
    Ser -.->|"combine"| SS

    style Lin fill:#dbeafe,stroke:#3b82f6,color:#000
    style Ser fill:#fce7f3,stroke:#ec4899,color:#000
    style SS fill:#d1fae5,stroke:#059669,color:#000
```

*Caption: Linearizability governs single objects in real-time order, serializability governs multi-object transactions in some serial order, and strict serializability requires both at once.*

---

## ✅ When to Use / ❌ When NOT to Use

### Linearizability — Use When:
- [Distributed locks](../08-Distributed-Locking/README.md), [leader election](../05-Leader-Election/README.md), sequence number generation
- Any operation where two concurrent actors MUST NOT both think they succeeded
- Financial account balances where reads must reflect the latest state

### Linearizability — Avoid When:
- You need low latency at scale (linearizability requires coordination)
- Geographic distribution across continents (round-trip time dominates)

### Eventual Consistency — Use When:
- Social feeds, product recommendations, DNS
- High write throughput systems where perfect freshness isn't required
- You can design conflict resolution into the application

### Eventual Consistency — Avoid When:
- Users expect to immediately see their own changes
- Two processes must agree on a single value (use consensus instead)

---

## ⚠️ Common Pitfalls

1. **Confusing linearizability and serializability.** These are orthogonal concepts. A system can be serializable (transactions run in some serial order) without being linearizable (that order might not match real-time). Spanner gives you both — most systems give you only one.

2. **Thinking "eventually consistent" means "briefly inconsistent then fine."** Eventual consistency has no time bound. Under high write load, "eventual" could be seconds, minutes, or longer. Design accordingly.

3. **Sticky sessions as a consistency hack.** Routing all of a user's requests to the same replica achieves read-your-writes, but it concentrates load and doesn't help with cross-user coordination.

4. **Quorum doesn't always mean linearizable.** With Cassandra quorum (`R + W > N`), you get *strong* consistency for single values in most cases — but there are still edge cases with concurrent writes and last-write-wins that can violate linearizability.

5. **Assuming strong consistency is always the safe default.** Strong consistency prevents some bugs but introduces others (availability loss, timeout failures, increased latency). Pick the right model for the data type.

---

## 🎤 Interview Tips

- **The top distinction to know cold:** "Linearizability is about single-object operations appearing atomic in real time. Serializability is about transactions over multiple objects appearing to run one at a time. They're different axes."
- **Mention the spectrum proactively.** "Consistency isn't binary — it ranges from linearizability through causal to eventual, and each step trades off differently."
- **Name session guarantees.** Read-your-writes and monotonic reads come up in "how would you ensure a user sees their own profile update" questions.
- **For Cassandra questions:** explain the `R + W > N` quorum formula and when it approximates strong consistency.
- **Cosmos DB** is a great example to name because it explicitly exposes all five levels as product features.

---

## 📝 TL;DR

- Consistency models define what values a read can return relative to prior writes
- **Linearizability:** every read sees the latest write; operations appear instantaneous — the strongest single-object guarantee, and expensive
- **Serializability:** transactions appear to run one at a time — different from linearizability!
- **Causal consistency:** if A causes B, everyone sees A first — practical middle ground
- **Read-your-writes, monotonic reads:** session-scoped guarantees — cheap and practical
- **Eventual consistency:** replicas converge eventually — weakest, highest performance
- Systems like Cassandra let you **tune** per-operation; Cosmos DB makes the spectrum explicit

---

## 🧪 Test Yourself

1. Explain the difference between linearizability and serializability. Give a concrete example of a system that has one but not the other.
2. A user updates their email address and immediately logs out and back in. What consistency guarantee do you need to ensure they see the new email on login?
3. You have N=3 replicas, W=2, R=2 in Cassandra. Is this linearizable? What's the failure mode?
4. Your team argues about whether to use strong or eventual consistency for a user's shopping cart. What questions would you ask before deciding?
5. Azure Cosmos DB's "Session Consistency" is described as "within a session, guaranteeing read-your-writes, monotonic reads, and monotonic writes." How would you implement this in a system that uses multiple replicas?

---

## 📚 Further Reading

- **DDIA Chapter 9:** *Designing Data-Intensive Applications* by Martin Kleppmann — the best practical coverage of linearizability vs serializability
- **Herlihy & Wing (1990):** "Linearizability: A Correctness Condition for Concurrent Objects" — the original paper defining linearizability
- **Vogels (2009):** "Eventually Consistent" — Werner Vogels (Amazon CTO) in ACM Queue — excellent overview of session guarantees
- **Google Spanner (2012):** "Spanner: Google's Globally Distributed Database" — OSDI 2012 — see how TrueTime achieves external consistency
- **Dynamo (2007):** "Dynamo: Amazon's Highly Available Key-Value Store" — SOSP 2007 — the canonical eventually-consistent system
- **Bailis et al. (2013):** "Highly Available Transactions: Virtues and Limitations" — VLDB — which consistency models are achievable under high availability
- **Azure Cosmos DB consistency levels documentation** — excellent interactive diagrams showing each level

---

<!-- nav:start -->

⬅️ **Previous:** [CAP Theorem](../01-CAP-Theorem/README.md) · 🏠 [Level 4 — Distributed Systems](../README.md) · ➡️ **Next:** [Consensus: Paxos and Raft](../03-Consensus-Paxos-Raft/README.md)

🧩 **See it applied in:** [23 · Distributed Counter & Analytics](../../Bonus-Real-World-Architectures/23-Distributed-Counter-Analytics/README.md) · [27 · Distributed Key-Value Store](../../Bonus-Real-World-Architectures/27-Key-Value-Store/README.md) · [28 · Google Docs Collaborative Editing](../../Bonus-Real-World-Architectures/28-Google-Docs-Collaborative-Editing/README.md) · [39 · Distributed Coordination Service (ZooKeeper / etcd)](../../Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md) · [42 · Social Graph Store (Facebook TAO)](../../Bonus-Real-World-Architectures/42-Social-Graph-Store/README.md)

<!-- nav:end -->
