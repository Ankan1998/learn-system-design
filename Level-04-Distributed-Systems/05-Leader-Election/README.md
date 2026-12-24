# Leader Election

> **Leader Election** is the process by which distributed nodes collectively choose one node as the designated coordinator — so that at most one node acts as leader at a time, even when nodes crash and rejoin.

**Level:** 4 · **Topic:** 5 · **Prerequisites:** [Consensus: Paxos and Raft](../03-Consensus-Paxos-Raft/README.md) · [CAP Theorem](../01-CAP-Theorem/README.md)

---

## 🎯 The Problem

You have a distributed database with five nodes. For consistency, you want all writes to flow through a single **primary** node — the leader. But:

- Leaders crash. Who takes over?
- Network partitions can make it *look* like the leader died when it's just unreachable
- If two nodes both think they're the leader (**split-brain**), they'll accept conflicting writes, corrupting data

Leader election solves this: when the current leader fails, the remaining nodes run an algorithm to elect exactly one new leader and agree on who it is.

---

## 🌍 Real-World Analogy

Think of a country's government. The President (leader) has executive authority. If the President dies mid-term, there's a defined succession process — the Vice President takes over. Everyone agrees on the succession because the rules are established in advance.

The challenge in distributed systems: imagine if, during the succession, news of the President's death took different amounts of time to reach different officials. Some might declare a new leader while the "dead" President is actually alive and making decisions on the other side of the country. That's split-brain.

---

## 🧠 Core Idea

### Why a Single Leader Simplifies Things

With a single leader:
- **Writes** have one authoritative entry point — no conflicts
- **Reads** from the leader are fresh (linearizable), as long as it really still is the leader (see leases below)
- **Ordering** is straightforward — the leader sequences all operations

Without a single leader (multi-master), you must handle:
- Write conflicts (two nodes accept conflicting updates to the same key)
- Complex merge logic
- Cycle detection in replication graphs

Leader election is the mechanism that maintains the single-leader property when the current leader fails.

### The Core Requirements

1. **Safety (at most one leader):** Never have two simultaneous leaders
2. **Liveness (eventual progress):** Eventually, a leader is elected
3. **Agreement:** All nodes agree on who the leader is

These map directly to consensus requirements. In fact, reliable leader election **requires consensus**.

---

## 📊 How It Works

### Algorithm 1 — The Bully Algorithm

Each node has a unique numeric ID. The node with the **highest ID** becomes the leader.

```mermaid
sequenceDiagram
    participant N1 as Node 1 (ID=1)
    participant N3 as Node 3 (ID=3)
    participant N5 as Node 5 (ID=5)
    participant N7 as Node 7 (ID=7 — dead)

    Note over N7: Node 7 (leader) crashes
    Note over N3: Heartbeat from 7 times out, start an election

    N3->>N5: Election (from ID=3)
    N3->>N7: Election (from ID=3)
    N5-->>N3: OK, I outrank you and take over (the bully)
    Note over N7: No response (dead)

    N5->>N7: Election (from ID=5)
    Note over N5: Timeout, nobody higher answered

    Note over N5: N5 wins, highest live ID
    N5->>N3: Coordinator, I am the new leader
    N5->>N1: Coordinator, I am the new leader
```

*Caption: A node only ever challenges nodes with higher IDs. Any live higher node answers OK and takes over the election, so the highest live ID ends up announcing itself as coordinator to everyone below it.*

**Bully Algorithm Properties:**
- Simple to implement
- Deterministic (highest ID always wins)
- **Not safe under network partitions** — N5 might bully N7 when N7 is alive but temporarily unreachable
- High message complexity: O(N²) in worst case

### Algorithm 2 — Ring Election

Nodes are arranged in a logical ring. The election message circulates around the ring, accumulating the highest ID seen.

```mermaid
flowchart LR
    N1["Node 1"] -->|"Election(1)"| N2["Node 2"]
    N2 -->|"Election(2)"| N3["Node 3"]
    N3 -->|"Election(3)"| N4["Node 4"]
    N4 -->|"Election(4)"| N5["Node 5"]
    N5 -->|"Election(5)"| N6["Node 6"]
    N6 -->|"Election(6)"| N7["Node 7"]
    N7 -->|"Election(7)"| N8["Node 8 (dead)<br/>the old leader"]
    N7 -->|"skip dead node"| N1

    Note1["When N1 sees 7 come back,<br/>it knows 7 is the winner<br/>and broadcasts 'Leader=7'"]

    style N8 fill:#fee2e2,stroke:#ef4444,color:#000
    style Note1 fill:#fef9c3,stroke:#ca8a04,color:#000
```

**Ring Algorithm Properties:**
- Lower message count: O(N)
- Still fragile under multiple simultaneous failures
- Not widely used in modern systems

### Algorithm 3 — Consensus-Based Election (the Right Way)

Modern systems use a consensus protocol (Raft, ZAB, Paxos) for leader election. This provides the strongest guarantees.

```mermaid
flowchart TD
    A["Current leader crashes<br/>or heartbeat times out"] --> B["Candidate increments term<br/>requests votes from peers"]
    B --> C{Got<br/>majority?}
    C -- Yes --> D["Wins election<br/>becomes leader<br/>sends heartbeats"]
    C -- No --> E["Split vote:<br/>randomized backoff<br/>try again next timeout"]
    E --> B

    D --> F["Followers reset election timers<br/>when they receive heartbeats"]
    F --> G{Next heartbeat<br/>before timeout?}
    G -- Yes --> F
    G -- No --> A

    style A fill:#fee2e2,stroke:#ef4444,color:#000
    style D fill:#d1fae5,stroke:#059669,color:#000
    style C fill:#fef9c3,stroke:#ca8a04,color:#000
```

*Caption: A candidate becomes leader only with a majority of votes, and a split vote is resolved by retrying after a randomized delay, so two leaders can never be elected in the same term.*

This is exactly what Raft does (see [Consensus: Paxos and Raft](../03-Consensus-Paxos-Raft/README.md)). The randomized election timeout is key: nodes wait a random duration before calling an election, which prevents all nodes from calling elections simultaneously and causing a split vote.

### Algorithm 4 — Leases

A **lease** is a time-bounded grant of leadership. The leader holds a lease (e.g., "you are the leader until t+10s"). During that window, it can act as leader without constantly re-confirming.

```mermaid
sequenceDiagram
    participant L as Leader
    participant F1 as Follower 1
    participant F2 as Follower 2

    L->>F1: Heartbeat + lease renewal request
    L->>F2: Heartbeat + lease renewal request

    F1-->>L: ACK (lease granted until T+10s)
    F2-->>L: ACK (lease granted until T+10s)

    Note over L: Leader valid until T+10s
    Note over L: Serves reads/writes without re-confirming

    Note over L,F2: T+8s — renew before lease expires
    L->>F1: Heartbeat + renewal
    L->>F2: Heartbeat + renewal

    F1-->>L: ACK (renewed until T+18s)
    F2-->>L: ACK (renewed until T+18s)
```

**Lease properties:**
- Low overhead — no per-request consensus
- Leader must renew before expiry (heartbeats serve double duty)
- On expiry without renewal → lease lapses → others can elect new leader
- **Critical:** The old leader must stop acting as leader when its lease expires — even if it thinks it's still healthy

---

## ⚠️ Split-Brain and Fencing Tokens

### The Split-Brain Problem

A network partition can isolate the leader from the majority. The majority elects a new leader. Now there are **two leaders** — one on each side of the partition.

```mermaid
flowchart TD
    subgraph left["Data Center A (isolated)"]
        L_OLD["Old Leader<br/>(thinks it's still leader)"]
        F1["Follower 1"]
    end

    subgraph right["Data Center B (majority)"]
        L_NEW["New Leader<br/>(elected by majority)"]
        F2["Follower 2"]
        F3["Follower 3"]
    end

    WALL["💥 Network Partition"] -.- left
    WALL -.- right

    Note1["Both leaders accept writes<br/>Data diverges!"]

    style left fill:#fee2e2,stroke:#ef4444,color:#000
    style right fill:#d1fae5,stroke:#059669,color:#000
    style WALL fill:#fef9c3,stroke:#ca8a04,color:#000
```

*Caption: Split-brain: the isolated old leader keeps accepting writes while the majority side has already elected a new one, which is why leaders need leases and fencing tokens.*

The old leader on the isolated side must eventually realize it's no longer the leader and **stop acting**. How?

### Fencing Tokens

A **[fencing token](../08-Distributed-Locking/README.md)** is a monotonically increasing number issued with each leadership grant.

```mermaid
sequenceDiagram
    participant L as Old Leader (token=5)
    participant L2 as New Leader (token=6)
    participant S as Storage Service

    Note over L,S: Network partition — L isolated
    Note over L2: L2 elected, given token=6

    Note over L: Sends Write X=10<br/>(token=5), but the<br/>network holds it up

    L2->>S: Write X=99 (token=6)
    S-->>L2: Accepted ✅
    Note over S: Highest token seen is now 6

    L->>S: The late write arrives: X=10 (token=5)
    S-->>L: Rejected ❌ (token 5 < current 6)

    Note over S: Storage always<br/>rejects lower-token<br/>requests
```

**How fencing tokens work:**
1. Each leadership grant comes with a monotonically increasing token (e.g., a Raft term number)
2. Every write to external services includes the token
3. External services (storage, lock managers) reject any write with a token lower than the highest they've seen
4. Once storage has seen the new leader's token, the old leader's writes are rejected, even if it still thinks it's the leader

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: When the Leader Goes Silent

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-04-Distributed-Systems/05-Leader-Election/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**The highest ID wins.** In the bully algorithm, the living node with the highest ID leads. Right now that is Node 7. All followers listen for its heartbeats, regular signs of life.

1. **The leader goes silent.** The heartbeats of Node 7 stop. Node 3 is the first to notice.
2. **Node 3 calls an election.** Node 3 asks only the nodes with a higher ID: 5 and 7. If none of them answers, Node 3 leads.
3. **Node 5 takes over.** Node 5 outranks Node 3. It asks Node 7, the only one above it, and hears nothing.
4. **The new leader speaks.** Node 5 tells everyone below it. The group has a leader again.
5. **It was only cut off.** Node 7 never stopped leading, because no message reached it. A silent node may be dead or only cut off, and the bully algorithm cannot tell which.

*How would it help if a new leader needed the votes of more than half of all nodes?* Two groups cannot both be more than half, so a small group that is cut off can never elect a leader of its own. Raft, a widely used method, works like this. But votes alone do not stop an old leader, as the next case shows.

**The link breaks.** Node A leads a group of five nodes at two sites, and the leader writes to a shared storage. To become leader, a node needs three of the five votes.

1. **All is well.** Node A sends heartbeats. As long as they arrive, nobody asks for a new leader.
2. **The link breaks.** The connection between the two sites fails. Nodes C, D and E no longer hear from the leader.
3. **Three votes for Node C.** Node C votes for itself and gets two more votes. Three of five is a majority, so Node C is the new leader.
4. **The new leader writes.** Node C does its job and stores X = 99.
5. **The old leader writes too.** X = 99 is lost. Two leaders at once are called split-brain. The election was correct, and still the data is damaged.

*Could Node A have known that it is no longer the leader?* It cannot know it, but it can suspect it. Three of five nodes no longer answer, and those three are enough to elect someone else. A leader without a majority behind it should stop. The lease in the next case turns this into a fixed rule.

**With lease and token.** Leadership is now a lease: it ends after 10 seconds unless a majority of the five nodes renews it. Every write carries a token number. Node A leads with token 5, but nodes C, D and E cannot hear it any more.

1. **A write gets stuck.** Node A sends a write while its lease is still valid. The network holds it up on the way to the storage.
2. **The lease runs out.** Node A asks for more time, but C, D and E do not answer. Without a majority the lease ends, and Node A stops acting as leader by itself.
3. **Node C takes over.** The lease is over, so the others may elect again. Node C gets three of five votes, its own included. Every new leader gets a higher number: token 6.
4. **The new leader writes.** The storage accepts the write and remembers the highest token it has seen.
5. **The late write arrives.** Token 5 is lower than 6, so the storage rejects the write. X = 99 is safe.

*Why use both, the lease and the token?* They cover different gaps. The lease makes a cut-off leader stop. But it cannot call back a write that is already on its way, and it relies on a good clock. The token is checked where the write arrives. Once the storage has seen a newer token, it also catches what the lease misses.

</details>

<!-- flow:end -->

### STONITH (Shoot The Other Node In The Head)

Some systems use **STONITH** as a more aggressive split-brain remedy. When a new leader is elected, it actively powers off (via IPMI/DRAC) or fences the old leader before taking over. This guarantees the old leader cannot make any more writes — but requires hardware-level access and adds operational complexity.

---

## 🔧 Types / Variations / Strategies

### Leader Election Service Comparison

| Service | Algorithm | Use Case |
|---|---|---|
| **ZooKeeper** | ZAB (Zookeeper Atomic Broadcast) | Kafka controller election (pre-KRaft), HBase master election |
| **etcd** | Raft | [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md) node/pod leadership, general distributed locking |
| **Consul** | Raft | [Service mesh](../../Level-05-Architecture-Patterns/09-Service-Mesh/README.md), distributed locks, service leader election |
| **PostgreSQL Patroni** | etcd/Consul/ZooKeeper-backed | PostgreSQL primary election and failover |
| **Redis Sentinel** | Custom (majority-based) | Redis master failover |

### Heartbeats and Timeouts — Tuning

| Parameter | Too Small | Too Large |
|---|---|---|
| **Heartbeat interval** | Network chatter, CPU overhead | Slow failure detection |
| **Election timeout** | Spurious elections (leader load spike = election) | Slow recovery after real failure |
| **Lease duration** | Frequent renewals | Long wait for a new leader if the old one crashes |

**Rule of thumb:** Election timeout should be roughly 10× the heartbeat interval. etcd defaults to a 100ms heartbeat and a 1000ms election timeout; the Raft paper suggests 150–300ms election timeouts.

---

## 🏢 Real-World Examples

### Kafka — ZooKeeper-Based (Legacy) / KRaft (Modern)
Kafka used ZooKeeper for controller election (which broker is the "controller" responsible for partition leader assignments). Modern Kafka uses KRaft (introduced in 2.8, production-ready in 3.3, the only mode since 4.0) — Raft built into Kafka itself — eliminating the ZooKeeper dependency. The KRaft controller leader is elected via Raft among a dedicated set of controller nodes.

### Kubernetes — etcd + kube-controller-manager
Kubernetes runs multiple controller-manager replicas for HA. They use etcd to elect a single active controller-manager leader. The leader holds a lease in etcd; if the lease expires (heartbeat missing), another replica acquires it and becomes the new leader.

### Elasticsearch — Master Node Election
Elasticsearch runs a cluster with dedicated master-eligible nodes. They elect a master via a custom voting process requiring a majority of master-eligible nodes. Before Elasticsearch 7.0, minimum master nodes (`discovery.zen.minimum_master_nodes`) had to be set to ⌊N/2⌋+1 to prevent split-brain — one of the most common Elasticsearch operational mistakes when not set correctly. Since 7.0, Elasticsearch manages the voting quorum automatically.

### Redis Sentinel
Redis Sentinel monitors Redis instances and performs automatic failover. When the master is unreachable, Sentinels vote (majority required) to elect a new master and reconfigure slaves to replicate from it. Sentinels themselves must reach a quorum — a deployment with 3 Sentinels can tolerate 1 failure.

---

## ⚖️ Trade-offs

| Trade-off | Faster Election | Safer Election |
|---|---|---|
| **Timeout tuning** | Short timeout → fast election → more false elections | Long timeout → fewer false elections → slower recovery |
| **Quorum size** | Smaller quorum → faster agreement, but below a majority two leaders can be elected | Majority (⌊N/2⌋+1) → never two winners in one term, but no election without a majority |
| **Algorithm** | Bully: simple, O(N²) msgs | Consensus: safe, requires majority |
| **Leases** | Fast leader serving (no per-op consensus) | Risk of acting as leader past lease expiry |

---

## ✅ When to Use / ❌ When NOT to Use

### Use Leader Election When:
- You have a primary-secondary replication model and need automatic failover
- You're building any coordination service (distributed locks, sequence numbers, config)
- You need a single point of decision-making to avoid conflicts

### Avoid Rolling Your Own When:
- Use ZooKeeper, etcd, or Consul instead — they're battle-tested
- The correctness stakes are high; subtle bugs in leader election cause data loss

### Consider Leaderless Designs When:
- You need write throughput a single leader can't provide (Cassandra, DynamoDB)
- You're willing to accept eventual consistency in exchange for no single-leader bottleneck

---

## ⚠️ Common Pitfalls

1. **Split-brain without fencing.** If your system doesn't use fencing tokens or STONITH, a partitioned old leader can continue making writes that conflict with the new leader's writes.

2. **Asymmetric network issues.** A follower that cannot hear the leader's heartbeats, but can still reach the other nodes, keeps timing out and starting elections with ever-higher terms, repeatedly deposing a perfectly healthy leader. Raft's PreVote and CheckQuorum extensions (both available in etcd) exist to stop exactly this.

3. **Clock skew in lease-based election.** If the leader's clock runs fast, its lease expires earlier than expected. If the clock runs slow, it might act as leader past the safe window. Lease-based systems must account for clock uncertainty.

4. **Too-small election quorum.** Elasticsearch's classic (pre-7.0) split-brain came from setting `minimum_master_nodes` too low. Always set quorum to ⌊N/2⌋+1.

5. **Slow election after leader crash.** If election timeouts are too long, there's significant downtime after a crash. Tune timeouts based on your SLA requirements.

6. **Leader doing too much work.** All writes go through the leader — it's a bottleneck. Use [read replicas](../../Level-02-Data-Layer/01-Database-Replication/README.md) for reads; shard your data across multiple Raft groups for write scale.

---

## 🎤 Interview Tips

- **State the requirements first:** "We need at-most-one leader (safety) and we need to eventually elect one (liveness)."
- **Lead with consensus:** "The right way to do leader election is through a consensus protocol like Raft. Simpler algorithms like Bully aren't safe under network partitions."
- **Mention split-brain and fencing tokens** — this distinguishes candidates who've thought about failure modes.
- **Name real services:** "In production, I'd use etcd or ZooKeeper rather than implementing election myself. Kubernetes does this with kube-controller-manager holding a lease in etcd."
- **For database failover questions:** "Patroni uses etcd/Consul/ZooKeeper to elect a PostgreSQL primary. The primary holds a leader key with a TTL and must keep renewing it. If it cannot, it demotes itself before the TTL runs out, and a watchdog device can force a reboot if the Patroni process itself hangs. That self-fencing is what prevents two primaries."
- **Lease vs Raft consensus per-read:** "Leases are cheaper for leader-serving reads but require careful clock management. For strict linearizability, you need Raft's read-index approach."

---

## 📝 TL;DR

- Leader election picks one node to act as primary and replaces it when it fails
- **Bully algorithm:** highest ID wins — simple but unsafe under partitions
- **Ring algorithm:** message circulates, highest ID wins — O(N) messages but fragile
- **Consensus-based (Raft/ZAB):** the right way — safe, handles partitions
- **Leases:** time-bounded leadership — efficient, requires clock discipline
- **Split-brain** is the critical failure mode: two nodes both think they're leader
- **Fencing tokens** prevent split-brain writes: reject writes with stale tokens
- Use ZooKeeper, etcd, or Consul — don't implement election yourself

---

## 🧪 Test Yourself

1. Explain the Bully algorithm. What's its failure mode under a network partition?
2. What is split-brain? Give a concrete example of data corruption it could cause in a database.
3. How do fencing tokens prevent split-brain? Walk through a scenario.
4. A Raft cluster of 5 nodes has a network partition that isolates 2 nodes from the other 3. What happens? Which side can elect a leader?
5. Your Redis Sentinel setup has 3 Sentinels. The Redis master fails. Walk through how failover happens.
6. Why does lease-based leader serving require careful clock management?

---

## 📚 Further Reading

- **DDIA Chapter 8 & 9:** *Designing Data-Intensive Applications* by Martin Kleppmann — "The Trouble with Distributed Systems" and "Consistency and Consensus" — excellent coverage of split-brain, fencing tokens, and leases
- **Raft paper (2014):** "In Search of an Understandable Consensus Algorithm" — Ongaro & Ousterhout — leader election is a core component
- **Chubby (2006):** "The Chubby Lock Service for Loosely-Coupled Distributed Systems" — Google — real-world lease-based leadership
- **ZooKeeper (2010):** "ZooKeeper: Wait-free Coordination for Internet-scale Systems" — USENIX ATC — ZAB-based election
- **Patroni documentation:** github.com/zalando/patroni — PostgreSQL HA using etcd/Consul/ZooKeeper for election
- **Elasticsearch: Zen Discovery:** Elasticsearch docs on master node election and split-brain prevention
- **"Database Reliability Engineering"** — Campbell & Majors, O'Reilly — operational coverage of failover, fencing (STONITH), and split-brain

---

<!-- nav:start -->

⬅️ **Previous:** [Distributed Transactions](../04-Distributed-Transactions/README.md) · 🏠 [Level 4 — Distributed Systems](../README.md) · ➡️ **Next:** [Clocks and Ordering](../06-Clocks-and-Ordering/README.md)

🧩 **See it applied in:** [21 · Distributed Job Scheduler](../../Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md) · [26 · Unique ID Generator](../../Bonus-Real-World-Architectures/26-Unique-ID-Generator/README.md) · [37 · Distributed File System (GFS / HDFS)](../../Bonus-Real-World-Architectures/37-Distributed-File-System/README.md) · [39 · Distributed Coordination Service (ZooKeeper / etcd)](../../Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md) · [18 · Distributed Cache](../../Bonus-Real-World-Architectures/18-Distributed-Cache/README.md) · [19 · Distributed Message Queue](../../Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md) · [20 · Ad Click Aggregator](../../Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/README.md) · [24 · Stock Exchange](../../Bonus-Real-World-Architectures/24-Stock-Exchange/README.md) · …and 1 more in the [designs index](../../Bonus-Real-World-Architectures/README.md)

<!-- nav:end -->
