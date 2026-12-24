# Consensus: Paxos and Raft

> **Consensus** is the problem of getting multiple distributed nodes to **agree on a single value** — even when some nodes crash or messages get lost. Raft and Paxos are the two most important algorithms that solve it.

**Level:** 4 · **Topic:** 3 · **Prerequisites:** [CAP Theorem](../01-CAP-Theorem/README.md) · [Consistency Models](../02-Consistency-Models/README.md) · [Database Replication](../../Level-02-Data-Layer/01-Database-Replication/README.md)

---

## 🎯 The Problem

You have five database nodes. You need them to agree on a sequence of log entries — "what was the Nth command executed?" — so all replicas stay identical.

Sounds simple. But:
- Messages can be delayed or reordered
- Any node can crash at any time
- Crashed nodes can restart and rejoin
- You cannot tell the difference between "a node is slow" and "a node is dead"

**FLP Impossibility (Fischer, Lynch, Paterson, 1985):** In a purely asynchronous system (no timing guarantees), *no* deterministic algorithm can achieve consensus if even one node might fail.

This sounds catastrophic. The escape hatch: real systems are *partially* asynchronous — we can use timeouts. That's enough for practical consensus. Paxos and Raft work by assuming messages *eventually* arrive and timeouts allow detecting failure.

---

## 🌍 Real-World Analogy

Imagine a committee of five members trying to pass a resolution. Any member can leave the room (crash) at any time. Messages passed between rooms can arrive late.

The committee's rules:
1. A resolution only passes if a **majority** (3 of 5) agree to it
2. Once passed, the resolution **cannot be undone**
3. A new chairperson (leader) can be elected if the current one leaves — but only if a majority elect them

This is essentially Raft's [leader election](../05-Leader-Election/README.md) and log replication. The majority rule (quorum) is the key insight: any two majorities overlap in at least one member, which prevents two conflicting decisions from both being "approved."

---

## 🧠 Core Idea

### The Key Insight: Quorum Overlap

With N nodes, any two majorities of size ⌊N/2⌋ + 1 must share at least one node:

```
N=5: majority = 3
Two groups of 3 from 5 always share ≥1 node
→ That shared node cannot agree to two conflicting decisions
```

This overlap property is what makes consensus possible. No decision can be made without a quorum, and any two quorums share a witness.

### Why Consensus Is Hard

- **Crashes:** A node can fail mid-vote — did it vote? Did it not?
- **Network splits:** Messages arrive out of order; you can't distinguish "slow" from "dead"
- **Leader failures:** What if the leader crashes after sending commit to 2 of 5 nodes?
- **The "two generals" problem:** You cannot guarantee message delivery in the face of unreliable networks

Consensus algorithms solve these by sacrificing one thing: **liveness** under certain conditions. They guarantee safety (never decide wrong) always; they guarantee liveness (eventually decide) only when the system is partially synchronous.

---

## 📊 How It Works — Raft In Depth

Raft was designed by Diego Ongaro and John Ousterhout (2014) with one explicit goal: **understandability**. It decomposes the consensus problem into three relatively independent sub-problems:

1. **Leader Election** — elect exactly one leader per term
2. **Log Replication** — leader receives commands, replicates to followers
3. **Safety** — if a log entry is committed, it will appear in all future leaders' logs

### Raft Architecture

```mermaid
flowchart TD
    subgraph cluster["Raft Cluster (5 nodes)"]
        L["🏆 Leader<br/>(Node 1, Term 3)<br/>Handles all writes"]:::leader
        F1["Follower<br/>(Node 2)<br/>Synced"]:::follower
        F2["Follower<br/>(Node 3)<br/>Synced"]:::follower
        F3["Follower<br/>(Node 4)<br/>Synced"]:::follower
        F4["Follower<br/>(Node 5)<br/>Lagging"]:::lagging
    end

    C([Client]) -->|"write request"| L
    L -->|"AppendEntries RPC"| F1
    L -->|"AppendEntries RPC"| F2
    L -->|"AppendEntries RPC"| F3
    L -->|"AppendEntries RPC"| F4

    F1 -->|"ACK"| L
    F2 -->|"ACK"| L
    F3 -->|"ACK"| L

    L -->|"committed at 3 of 5 copies<br/>(leader + 2 ACKs)<br/>Respond to client"| C

    style cluster fill:#f0fdf4,stroke:#059669,color:#000
    style L fill:#fce7f3,stroke:#ec4899,color:#000
    style F1 fill:#dbeafe,stroke:#3b82f6,color:#000
    style F2 fill:#dbeafe,stroke:#3b82f6,color:#000
    style F3 fill:#dbeafe,stroke:#3b82f6,color:#000
    style F4 fill:#fef9c3,stroke:#ca8a04,color:#000
    style C fill:#eff6ff,stroke:#3b82f6,color:#000
```

*Caption: The leader can answer the client after 3 of 5 nodes hold the entry, so the lagging Node 5 does not block the commit.*

### Raft Leader Election

```mermaid
sequenceDiagram
    participant N1 as Node 1<br/>(Old leader)
    participant N2 as Node 2<br/>(Candidate)
    participant N3 as Node 3<br/>(Follower)
    participant N4 as Node 4<br/>(Follower)
    participant N5 as Node 5<br/>(Follower)

    Note over N1: 💥 Leader of term 3 crashes
    Note over N2: Election timeout fires here first
    N2->>N2: Increment term to 4, vote for self
    N2-xN1: RequestVote (no answer)
    N2->>N3: RequestVote(term=4, lastLogIndex, lastLogTerm)
    N2->>N4: RequestVote(term=4, lastLogIndex, lastLogTerm)
    N2->>N5: RequestVote(term=4, lastLogIndex, lastLogTerm)

    N3-->>N2: VoteGranted (N3 hasn't voted in term 4, N2's log is at least as up-to-date)
    N4-->>N2: VoteGranted

    Note over N2: Has 3 votes (including self) = majority of 5 ✅
    N2->>N2: Become Leader for Term 4
    N5-->>N2: VoteGranted (late, no longer needed)

    N2->>N3: AppendEntries(heartbeat, term=4)
    N2->>N4: AppendEntries(heartbeat, term=4)
    N2->>N5: AppendEntries(heartbeat, term=4)

    Note over N3,N5: All followers update term, reset election timers
```

*Caption: Notice that N2 becomes leader as soon as it holds a majority of votes, then immediately sends heartbeats so other nodes do not start competing elections.*

**Election rules:**
- Each node starts as a **Follower**, with an election timeout (randomized 150–300ms)
- If no heartbeat received before timeout → become **Candidate**, increment term, request votes
- A node grants a vote only if: (a) it hasn't voted in this term yet, AND (b) the candidate's log is at least as up-to-date as its own
- Win a majority → become **Leader** for this term
- Randomized timeouts prevent split votes (two candidates get same vote count) from persisting

### Raft Log Replication

```mermaid
sequenceDiagram
    participant C as Client
    participant L as Leader
    participant F1 as Follower 1
    participant F2 as Follower 2

    C->>L: "Set x=10"
    L->>L: Append to local log<br/>index=42, term=3
    L->>F1: AppendEntries(index=42, term=3, entry="x=10")
    L->>F2: AppendEntries(index=42, term=3, entry="x=10")

    F1->>F1: Append to log
    F1-->>L: Success

    Note over L: Majority reached (self + 1 follower = 2 of 3)
    L->>L: Mark index=42 as COMMITTED
    L-->>C: Success ✅
    F2->>F2: Append to log
    F2-->>L: Success (late, not waited for)

    L->>F1: AppendEntries(commitIndex=42)
    L->>F2: AppendEntries(commitIndex=42)
    F1->>F1: Apply x=10 to state machine
    F2->>F2: Apply x=10 to state machine
```

*Caption: The leader acknowledges the client once a majority has appended the entry, and followers only apply it after learning the new commit index.*

**Commit rule:** An entry is committed only when stored on a majority of nodes. Once committed, it's permanent.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Copies, Votes and Majorities

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Commit a write.** Five nodes keep the same log. Node 1 is the leader of term 3, and Node 5 is slow today.

1. **A write arrives.** All writes go to the leader, Node 1.
2. **The leader logs it.** The leader appends the write to its own log as entry 42. It is not committed yet.
3. **Copies go out.** The leader sends the entry to every follower. Nodes 2 and 3 write it into their logs first.
4. **Two followers confirm.** Nodes 2 and 3 confirm. With the leader’s own copy, three nodes now hold the entry.
5. **Committed.** The third copy decides it. The entry is committed and the client gets its answer, without waiting for Nodes 4 and 5.
6. **The others catch up.** Node 4 confirms late. The leader tells everyone that entry 42 is committed, and the followers apply x = 10. Node 5 follows when it can.

*Why is an entry safe once three of the five nodes hold it, even if the leader dies a second later?* The next leader needs votes from a majority, and any two majorities of five share at least one node. So at least one voter has the entry, and a node only votes for a candidate whose log is at least as up to date as its own. Whoever wins has the entry.

**The leader dies.** Node 1 leads term 3 and sends heartbeats to show that it is alive. Then it crashes.

1. **The leader dies.** Node 1 crashes, and its heartbeats stop.
2. **Node 2 stands for election.** Every node waits a random 150 to 300 ms for a heartbeat. Node 2 runs out of patience first. It starts term 4 and votes for itself.
3. **It asks for votes.** It asks every other node for a vote. Node 1 is down and cannot answer.
4. **Two votes come back.** Nodes 3 and 4 have not voted in term 4 yet, and Node 2’s log is as up to date as theirs. Both say yes.
5. **Node 2 becomes leader.** The third vote is enough. Node 2 leads term 4 and does not have to wait for Node 5.
6. **Heartbeats begin.** It sends heartbeats at once. They reset everyone’s timer, so no second election starts.
7. **The old leader returns.** Node 1 restarts as a follower. Term 4 is higher than its own term 3, so it accepts the new leader and catches up.

*Why can two nodes never win the election for the same term?* A winner needs at least three votes, and every node has only one vote per term. Two winners would need six votes, but there are only five.

**Three nodes fail.** Now it gets worse: the leader goes down together with two other nodes.

1. **Three nodes are gone.** Nodes 1, 4 and 5 are down. Only two of the five are left.
2. **Node 2 asks for votes.** Node 2 starts term 4, votes for itself and asks the others.
3. **Only one answers.** Node 3 says yes. That makes two votes, and nobody else is there to ask.
4. **No leader, no writes.** Without a majority there is no leader, and without a leader nothing can be committed. Node 2 starts term 5, votes for itself and tries again.
5. **A third node returns.** Once Node 4 is back, a third vote is possible. Node 2 gets it, leads term 5, and the cluster works again.

*Why does the cluster stop, instead of letting the two living nodes carry on?* The two cannot tell whether the other three are dead or only cut off from them. If they were only cut off, those three could elect a leader of their own, and both sides would accept different writes. Stopping costs availability, but the log can never split in two.

</details>

<!-- flow:end -->

### Raft Safety Guarantee

The log matching property ensures:
- If two logs have the same index and term for an entry, all preceding entries are identical
- A leader only commits entries from its *own* term (this prevents subtle re-commit bugs)
- A candidate can only win election if its log is at least as up-to-date as the majority

This means: once an entry is committed, every future leader will have it.

### Raft Terms

Terms are monotonically increasing logical clocks:
- Each election starts a new term
- A node that sees a higher term than its own adopts it and becomes a follower
- Stale leaders (lower term) immediately step down when they receive a message with a higher term

```mermaid
timeline
    title Raft Terms
    Term 1 : Node A elected leader
    Term 1 : Normal operation
    Term 2 : Node A crashes — election
             : Node B wins
    Term 2 : Normal operation
    Term 3 : Split vote — two candidates at once
             : Neither wins a majority
             : Both time out
    Term 4 : Node C wins election
             : Stable operation resumes
```

*Caption: Every election starts a new term, a term has at most one leader, and a term in which nobody wins a majority simply ends and is followed by another.*

### Raft Membership Changes

Adding or removing nodes from a Raft cluster is tricky — if you go from 5 to 6 nodes, for a moment you have two different "majority" definitions.

Raft handles this with **joint consensus** (or single-server changes):
1. Single-server changes (one node at a time) are the simplest approach — a majority of the old and new configuration always overlap
2. Joint consensus: cluster transitions through a joint config where both old and new majorities must agree

---

## 📊 Paxos — The Original (Briefly)

Paxos was invented by Leslie Lamport (1989, published 1998 in "The Part-Time Parliament"). It's the original consensus algorithm — notoriously hard to understand, which motivated Raft.

### The Three Roles

- **Proposer:** Tries to get a value accepted
- **Acceptor:** Votes on proposed values
- **Learner:** Learns the decided value

### Single-Decree Paxos (Two Phases)

**Phase 1 — Prepare:**
1. Proposer picks a ballot number N, sends `Prepare(N)` to majority of acceptors
2. Acceptors: if N > any seen ballot, respond `Promise(N, previously_accepted_value_if_any)`

**Phase 2 — Accept:**
1. Proposer sends `Accept(N, v)` where `v` is either proposer's value or the highest-ballot value from phase 1
2. Acceptors: if N ≥ their promised ballot, accept. Send `Accepted(N, v)` to learners.

Once a majority accepts → value is decided.

### Multi-Paxos (for a Log)

For a replicated log (which is what you actually need for a database), you run Paxos repeatedly. In practice, you optimize by electing a stable leader who skips Phase 1 for subsequent entries — which is essentially what Raft formalizes.

### Paxos vs Raft

| | **Paxos** | **Raft** |
|---|---|---|
| **Designed for** | Single-value consensus | Replicated log |
| **Understandability** | Very hard (Lamport himself called it confusing) | Designed to be understandable |
| **Leader election** | Not specified (Multi-Paxos implied) | Explicit, term-based |
| **Log management** | Not specified in basic form | Explicit AppendEntries, commit index |
| **Membership changes** | Not specified in basic form | Defined (joint consensus / single-server) |
| **Used in** | Chubby (Google), some academic systems | etcd, CockroachDB, TiKV |

---

## 🏢 Real-World Examples

### etcd (Raft)
etcd is a distributed key-value store used as [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md)' primary data store. It implements Raft directly and is used for leader election, service discovery, and configuration storage across the entire Kubernetes control plane. Every `kubectl` command touching cluster state goes through etcd consensus.

### CockroachDB (Raft)
CockroachDB runs a separate Raft group per range (contiguous span of key space, default 512MB in current versions, 64MB in older ones). Each Raft group independently elects leaders and replicates that range's data. A 3-node CockroachDB cluster might run hundreds of Raft groups simultaneously.

### Apache ZooKeeper (ZAB — Zookeeper Atomic Broadcast)
ZooKeeper uses ZAB, not Raft or Paxos, but ZAB achieves the same goals. ZooKeeper is used for leader election in HBase and many other systems, and was used by Kafka until KRaft replaced it (ZooKeeper support was removed in Kafka 4.0). Unlike etcd/Raft, ZAB distinguishes between "recovery mode" and "broadcast mode."

### Consul (Raft)
HashiCorp's Consul uses Raft for its consensus and is commonly used for [service mesh](../../Level-05-Architecture-Patterns/09-Service-Mesh/README.md) coordination and distributed locking. The Consul leader handles all writes; followers forward writes to the leader.

### Google Chubby / Bigtable (Paxos)
Google's Chubby lock service (described in a 2006 paper) uses Paxos internally. Chubby underpins Bigtable and many other Google systems. The Chubby paper is a great case study in how to build a practical lock service on top of consensus.

---

## ⚖️ Trade-offs

| Property | Behavior |
|---|---|
| **Safety** | Always guaranteed — never commits conflicting values |
| **Liveness** | Guaranteed only in partial synchrony (not under Byzantine failures or infinite message delays) |
| **Throughput** | Limited by leader throughput and network RTT |
| **Latency** | 1 RTT for leader→follower on commit (2 for initial election) |
| **Availability** | Can survive ⌊(N−1)/2⌋ failures — with N=5, tolerates 2 failures |
| **Write scalability** | All writes through the leader — vertical bottleneck |

### Fault Tolerance

| Cluster Size | Can Tolerate | Requires |
|---|---|---|
| 3 nodes | 1 failure | 2 nodes up |
| 5 nodes | 2 failures | 3 nodes up |
| 7 nodes | 3 failures | 4 nodes up |

> Adding nodes increases fault tolerance but decreases throughput (more nodes to replicate to).

---

## ✅ When to Use / ❌ When NOT to Use

### Use Consensus When:
- You need a single source of truth: leader election, [distributed locks](../08-Distributed-Locking/README.md), configuration
- You're building a replicated state machine (database, coordination service)
- You need linearizable reads and writes

### Don't Use Consensus When:
- You can tolerate eventual consistency — consensus is expensive
- You need very high write throughput — a single leader is a bottleneck
- Latency is critical and you're geographically distributed — a Raft round-trip from US to EU adds 100ms+

### Use an Existing Library Instead:
- Don't implement Raft yourself. Use etcd, ZooKeeper, or Consul as a coordination service.
- For databases: CockroachDB and TiDB already embed Raft. The coordinators of FoundationDB use Paxos.

---

## ⚠️ Common Pitfalls

1. **Leader bottleneck.** All writes go through the leader. High write throughput systems need to shard across multiple Raft groups (like CockroachDB).

2. **Stale reads from followers.** A follower might have a slightly old log entry. For linearizable reads, either read from the leader or use a "read index" (leader confirms its commit index with a heartbeat before serving read).

3. **Election storms.** If election timeouts are too short (or too similar across nodes), you'll see constant elections. Raft's randomized timeouts help, but it's still a tuning concern in practice.

4. **Log compaction and snapshots.** The Raft log grows forever unless you compact it. Snapshotting lets you truncate old log entries — but sending a snapshot to a lagging follower is expensive.

5. **Byzantine fault assumption.** Raft (and Paxos) assume crash-stop failures — nodes either run correctly or crash. They cannot handle **Byzantine** failures (nodes that lie, send corrupt data, or act maliciously). For Byzantine fault tolerance, you need BFT algorithms like PBFT.

6. **Confusing Raft safety with Raft liveness.** Raft guarantees it will never commit conflicting values (safety). It does NOT guarantee it will always make progress (liveness) — a network partition can stall indefinitely.

---

## 🎤 Interview Tips

- **Walk through Raft leader election step-by-step.** This is the most common ask. Know: election timeout fires → increment term → request votes → win majority → send heartbeats.
- **Explain commit:** "A log entry is committed once a majority of nodes have written it to their log. The leader then tells followers to apply it."
- **Know the FLP impossibility** by name — just "in a purely async system with even one crash, consensus is impossible — so Raft uses timeouts" is enough.
- **Know the fault tolerance formula:** N nodes → tolerate ⌊(N−1)/2⌋ failures → need ⌊N/2⌋+1 alive.
- **Why Raft over Paxos?** "Raft was explicitly designed for understandability. Paxos doesn't fully specify multi-decree consensus or membership changes — Raft does."
- **Real systems:** etcd (Kubernetes), ZooKeeper (Kafka, HBase), CockroachDB.
- **Common question:** "How do you ensure linearizable reads in Raft?" Answer: route reads to leader, or use read index (leader sends heartbeat, confirms it's still the leader, then serves read).

---

## 📝 TL;DR

- Consensus = getting N nodes to agree on one value, even when some crash
- FLP impossibility → consensus is impossible in pure async systems; timeouts are the escape hatch
- **Raft** decomposes into leader election (terms + randomized timeouts), log replication (AppendEntries RPC), and safety (log matching property)
- **Commit** = majority of nodes have the entry in their log
- **Paxos** is the original; Raft is easier to understand and more fully specified
- Fault tolerance: N=5 tolerates 2 failures; need majority alive
- Real systems: etcd (Kubernetes), ZooKeeper (Kafka), CockroachDB, Consul

---

## 🧪 Test Yourself

1. Walk through Raft leader election from scratch. What triggers it? What are the voting rules? How does a node become leader?
2. When is a Raft log entry considered "committed"? Can a committed entry ever be lost?
3. With a 5-node Raft cluster, how many nodes can fail before the cluster can no longer commit new entries?
4. What is the FLP impossibility result, and why doesn't it make Raft useless in practice?
5. How would you achieve linearizable reads in a Raft cluster? (Reading from a follower is not sufficient — why?)
6. How does Raft prevent two leaders from existing simultaneously (split brain)?

---

## 📚 Further Reading

- **Raft paper (2014):** "In Search of an Understandable Consensus Algorithm" — Diego Ongaro & John Ousterhout — the primary source; also see ongaro.net/thesis for the extended dissertation
- **Raft visualization:** raft.github.io — interactive demo, absolutely essential for understanding
- **Paxos Made Simple (2001):** Leslie Lamport — the most readable Paxos description (only 14 pages)
- **The Part-Time Parliament (1998):** Leslie Lamport — the original Paxos paper
- **DDIA Chapter 9:** *Designing Data-Intensive Applications* by Martin Kleppmann — "Consensus and Total Order Broadcast"
- **Chubby (2006):** "The Chubby Lock Service for Loosely-Coupled Distributed Systems" — Google — practical consensus in production
- **ZooKeeper (2010):** "ZooKeeper: Wait-free Coordination for Internet-scale Systems" — USENIX ATC
- **CockroachDB blog:** "How CockroachDB Does Distributed Atomic Transactions" — explains per-range Raft groups

---

<!-- nav:start -->

⬅️ **Previous:** [Consistency Models](../02-Consistency-Models/README.md) · 🏠 [Level 4 — Distributed Systems](../README.md) · ➡️ **Next:** [Distributed Transactions](../04-Distributed-Transactions/README.md)

🧩 **See it applied in:** [24 · Stock Exchange](../../Bonus-Real-World-Architectures/24-Stock-Exchange/README.md) · [39 · Distributed Coordination Service (ZooKeeper / etcd)](../../Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md) · [46 · Distributed SQL Database (Spanner / CockroachDB)](../../Bonus-Real-World-Architectures/46-Distributed-SQL-Database/README.md) · [19 · Distributed Message Queue](../../Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md) · [37 · Distributed File System (GFS / HDFS)](../../Bonus-Real-World-Architectures/37-Distributed-File-System/README.md)

<!-- nav:end -->
