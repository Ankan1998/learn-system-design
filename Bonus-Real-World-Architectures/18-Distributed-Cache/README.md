# Design Distributed Cache

> A Redis/Memcached-like in-memory cache cluster that partitions data across nodes, survives node failures, and serves reads in microseconds.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Distributed Systems](../../Level-04-Distributed-Systems/README.md) ·
[Database Replication](../../Level-02-Data-Layer/01-Database-Replication/README.md) ·
[Consistent Hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md)

---

## 1. 🎯 Problem & Scope

Every high-traffic service puts a cache in front of its database. But a single-node cache becomes both a bottleneck and a single point of failure. A **distributed cache** spreads data across many nodes, keeps working when nodes fail, and scales horizontally by adding nodes.

We're designing the internals of a system like **Redis Cluster** or **Facebook's Memcached + mcrouter**: multiple cache nodes, automatic [sharding](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md), primary/replica replication, and self-healing cluster membership.

**In scope:** partitioning strategy (consistent hashing), replication & failover, eviction policies, hot-key mitigation, cache invalidation & write policies, cluster membership/gossip.

**Out of scope:** persistence (Redis AOF/RDB are orthogonal), pub/sub, Lua scripting, client SDK internals.

---

## 2. 📋 Requirements

### Functional
- GET / SET / DELETE for string key-value pairs
- Optional TTL per key
- Atomic operations: INCR, SETNX (compare-and-set)
- Cluster scales horizontally by adding/removing nodes
- Data automatically rebalances on cluster change (minimizing movement)
- Reads can be served from replicas (optional consistency trade-off)

### Non-Functional
- GET/SET latency **[p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) < 1 ms** (in-memory, same data center)
- Support **1 M operations/s** per cluster
- Survive loss of up to 1 node per shard without data loss (1 replica per shard)
- **Hot key** single shard should not bottleneck the cluster
- Cluster membership changes (add/remove node) should not require downtime
- Cache hit rate ≥ 95% assumed; design to maximize this

---

## 3. 🧮 Capacity Estimation

**Data size**
- 100 GB of cached data across cluster
- Average key-value: 1 KB → 100 M entries
- 16 GB RAM per node → need **≥ 7 data nodes** (with 10% overhead)
- With 1 replica per shard: **14 nodes** minimum (7 primary + 7 replica)

**Throughput**
- 1 M ops/s total → **~140 000 ops/s per primary node** (7 nodes)
- Each node: 1 CPU core ≈ 100 000 simple ops/s → need ~2 cores per node for ops + 1 for networking
- Network: 1 M ops × 1 KB avg value = **1 GB/s** cluster egress → 10 GbE per node

**Replication lag**
- Async replication: ~0.5 ms within same AZ
- If primary fails before replica syncs: potential loss of last ~0.5 ms of writes (acceptable for cache; not a source of truth)

**Consistent hashing ring**
- 360° ring; 1000 virtual nodes per physical node (7 × 1000 = 7000 ring slots)
- Node addition: only 1/8 of keys migrate (vs. 7/8 in modular hashing)

---

## 4. 🔌 API Design

```
# Core RESP protocol commands (Redis wire protocol)

SET key value [EX seconds] [NX]
→ "OK" | nil (NX — only if not exists)

GET key
→ value | nil

DEL key [key ...]
→ (integer) count of deleted keys

INCR key
→ (integer) new value   # atomic

MGET key [key ...]
→ array of values       # multi-get, single round-trip

TTL key
→ (integer) seconds remaining | -1 (no TTL) | -2 (not found)

# Cluster-level operations (admin)
CLUSTER NODES          → membership list with slots
CLUSTER INFO           → health, slot coverage
CLUSTER ADDSLOTS ...   → assign hash slots to this node
```

Client libraries implement **cluster-aware routing**: on first connection, fetch slot map from any node, cache it locally, send each command directly to the correct node. On `MOVED` redirect error, refresh slot map and retry.

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    CLUSTER {
        string clusterId PK
        int totalSlots
        timestamp lastUpdated
    }
    NODE {
        string nodeId PK
        string clusterId FK
        string ipPort
        enum role "PRIMARY|REPLICA"
        string primaryId
        int[] assignedSlots
        enum state "CONNECTED|PFAIL|FAIL"
    }
    SLOT {
        int slotId PK
        string assignedNodeId FK
        int keyCount
        int memoryBytes
    }
    KEY_ENTRY {
        string key
        bytes value
        int ttlSeconds
        timestamp lastAccessed
        int accessCount
    }

    CLUSTER ||--o{ NODE : "contains"
    NODE ||--o{ SLOT : "owns"
    SLOT ||--o{ KEY_ENTRY : "stores"
```

*Caption: Notice that keys belong to slots, not directly to nodes, so moving a slot between nodes is the unit of rebalancing.*

**Per-node storage (in-memory hash table):**
- Redis uses a **dict** (chained hash table) with incremental rehashing — never pauses for a full rehash; migrates 1 bucket per request.
- Each key-value pair has metadata: LRU clock tick (24 bits), reference count, encoding type, TTL timestamp.
- Encoding optimization: small integers stored as actual integers (not strings); short strings use embedded string encoding (object and string in one allocation).

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Clients(["📱 Application<br/>Clients (×1000)"])
    Router["🗺️ mcrouter /<br/>Cluster-Aware<br/>Client Library"]
    P1["Primary Node 1<br/>Slots 0–5460<br/>16 GB RAM"]
    P2["Primary Node 2<br/>Slots 5461–10922<br/>16 GB RAM"]
    P3["Primary Node 3<br/>Slots 10923–16383<br/>16 GB RAM"]
    R1["Replica 1<br/>(mirrors P1)"]
    R2["Replica 2<br/>(mirrors P2)"]
    R3["Replica 3<br/>(mirrors P3)"]
    Gossip["Gossip Protocol<br/>(PING/PONG<br/>~every 1 s)"]
    DB[("🐘 Source-of-Truth<br/>Database")]

    Clients --> Router
    Router -->|"HASH(key) → slot → node"| P1
    Router -->|"HASH(key) → slot → node"| P2
    Router -->|"HASH(key) → slot → node"| P3
    P1 -->|"async replication"| R1
    P2 -->|"async replication"| R2
    P3 -->|"async replication"| R3
    P1 <-->|"gossip"| Gossip
    P2 <-->|"gossip"| Gossip
    P3 <-->|"gossip"| Gossip
    R1 <-->|"gossip"| Gossip
    Clients -->|"on a cache miss:<br/>read, then SET in cache"| DB

    classDef primary fill:#dcfce7,stroke:#86efac,color:#000
    classDef replica fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef infra fill:#fef9c3,stroke:#fde047,color:#000
    classDef ext fill:#f3e8ff,stroke:#c084fc,color:#000

    class P1,P2,P3 primary
    class R1,R2,R3 replica
    class Router,Gossip infra
    class Clients,DB ext
```

*Caption: Notice the client-side router sends each key straight to the primary owning its slot, while replicas receive asynchronous copies and all nodes gossip membership.*

**Walk-through (GET request):**
1. Client library computes `HASH(key)` → maps to one of 16 384 slots.
2. Client's local slot table maps slot → node IP:port → sends GET directly to correct node.
3. Node checks in-memory hash table. **Hit** → return value, update LRU clock. **Miss** → application falls back to DB, writes result to cache.
4. If client gets `MOVED 3999 192.168.1.4:6380` → slot has migrated; refresh slot table; retry on new node.

---

## 7. 🔬 Deep Dives

### 7.1 Consistent Hashing Ring + Virtual Nodes

Naive modular hashing: `node = hash(key) % N`. Add a node → `N+1` → **almost every key maps to a different node** → cache invalidation wave → thundering herd on DB.

**Consistent hashing** places both nodes and keys on a ring [0, 2^32). A key is assigned to the **first node clockwise** from its position.

```mermaid
flowchart LR
    subgraph Ring["Hash Ring (0 → 2³²)"]
        direction TB
        N1["Node A<br/>vnode A1"]
        N2["Node B<br/>vnode B1"]
        N3["Node A<br/>vnode A2"]
        N4["Node C<br/>vnode C1"]
        N5["Node B<br/>vnode B2"]
        N6["Key K1<br/>→ Node B"]
        N1 --> N2 --> N3 --> N4 --> N5 --> N6 --> N1
    end
```

**Virtual nodes (vnodes):** Each physical node owns multiple points on the ring (e.g., 150 vnodes). Benefits:
- **Even distribution** — without vnodes, random node placement can create hot arcs; vnodes smooth this out.
- **Minimal reshuffling on add/remove** — adding Node D takes ~1/N of keys from each existing node (not all from one neighbor).
- **Weighted assignment** — larger nodes get more vnodes; smaller nodes fewer.

**Redis Cluster** uses a slightly different approach: 16 384 fixed **hash slots**, assigned to nodes. `slot = CRC16(key) % 16384`. This is equivalent to consistent hashing with 16 384 vnodes.

### 7.2 Replication & Failover

Each primary has 1+ replicas. Replication is **asynchronous**: primary writes to memory and responds to client, then propagates to replicas.

**Failover flow (using gossip):**
1. Node A (primary) stops responding.
2. Other nodes mark A as `PFAIL` (possible failure) after missed PINGs.
3. Once a **quorum** (a majority of the primaries) marks A as PFAIL → promote to `FAIL`.
4. A's replicas detect FAIL state; hold an **election**: replica with the most up-to-date replication offset wins.
5. Winning replica sends `FAILOVER_AUTH_REQUEST` to primaries; needs majority vote.
6. Elected replica promotes itself: sends `PONG` with new role, updates slot ownership.
7. Cluster-aware clients notice the change through a connection error or a `MOVED` redirect → refresh their slot table and go to the new primary.

Failover time ≈ `cluster-node-timeout` (15 s by default, often tuned down to ~5 s) plus a second or two for the election.

```mermaid
sequenceDiagram
    participant P as Primary A
    participant R as Replica A
    participant Peers as Other Nodes
    participant Client

    P->>Peers: PING ~every 1s
    Note over P: Primary crashes
    Peers->>Peers: No PONG within node timeout → PFAIL
    Peers->>Peers: Gossip spreads PFAIL
    Peers->>Peers: Quorum reached → FAIL
    R->>Peers: FAILOVER_AUTH_REQUEST
    Peers-->>R: FAILOVER_AUTH_ACK (majority)
    R->>R: Promote to primary
    R->>Peers: PONG with new role and slot ownership
    Client->>Peers: GET key (Primary A does not answer)
    Peers-->>Client: MOVED to Replica A
    Client->>R: GET key (now routes to R)
```

*Caption: Notice failure is declared only after peers agree (PFAIL then FAIL), and the replica needs a majority of votes before promoting itself.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Who Decides That a Node Is Dead?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/18-Distributed-Cache/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A primary dies.** The keys of the cache are divided into slots, and three primaries share the slots. Primary 1 holds the key user:7, and Replica 1 has a copy of it.

1. **Straight to the right node.** The client has a map that says which node holds which slots. So it asks Primary 1 directly.
2. **Primary 1 crashes.** Primary 2 and Primary 3 get no answer to their PING. After some seconds each of them marks Primary 1 as PFAIL, “possible failure”.
3. **They compare.** Two of three primaries say the same, and that is a majority. Only now does Primary 1 count as failed: FAIL.
4. **Replica 1 asks for votes.** Replica 1 asks the primaries. It gets 2 of 3 votes, a majority, and may take over.
5. **The replica takes over.** Replica 1 is a primary now and tells the others which slots it owns.
6. **The client finds the way.** Primary 1 does not answer, so the client asks another node. That node sends it to Replica 1, and the client corrects its map.

*What can get lost when a primary dies?* The last writes. A primary answers the client first and copies the write to its replica a moment later, about half a millisecond. If it dies in between, the write is gone. For a cache this is acceptable, because the database still has the data.

**Cut off, but alive.** The network breaks. Primary 1 still runs, and one client can still reach it. But both are cut off from the other nodes, also from Replica 1, its copy. The key user:7 has the value Ana.

1. **A write on the small side.** In the first seconds Primary 1 works as usual. It accepts the write, but it cannot copy it to Replica 1.
2. **Both sides notice.** After a few seconds, the node timeout, Primary 2 and Primary 3 agree: Primary 1 has failed. Primary 1 notices that it reaches no majority of the primaries.
3. **The next write is refused.** Primary 1 returns an error. Without contact to a majority it does not accept writes any more.
4. **The large side moves on.** On the other side Replica 1 gets 2 of 3 votes and becomes the new primary. It has only what was copied before the break: Ana.
5. **The network is back.** Primary 1 becomes a replica and copies the data of the new primary. The value Ben is lost, although the client got an OK.

*Why does Primary 1 not refuse writes as soon as it loses contact?* Short network problems are common, and each one would stop a part of the cache. The node timeout is a compromise. It is long enough to survive small problems and short enough to limit how many writes can get lost.

**Two primaries at once.** Three primaries share the keys, and Replica 1 is a copy of Primary 1. Primary 1 and Primary 2 stand in the same rack, and the rack loses power.

1. **Primary 3 is alone.** Primary 3 gets no answer from the other two. It marks both as PFAIL, “possible failure”.
2. **Nobody takes over.** One of three primaries is no majority. Primary 1 is never declared failed, and Replica 1 has to wait.
3. **The cache returns errors.** Primary 3 reaches no majority, so it returns errors, even for its own keys. Until enough nodes are back, the application has to ask the database.

*How could one have prevented this outage?* By placing the nodes well. If each primary stands in a different rack or zone, one power failure takes away only one of them. The other two are a majority and can promote the replica. The replica should not share a rack with its own primary either.

</details>

<!-- flow:end -->

### 7.3 Eviction Policies & Memory Management

When memory fills up, the cache must evict keys. Choosing the wrong policy wastes hit rate.

| Policy | Description | Best for |
|---|---|---|
| `allkeys-lru` | Evict least-recently-used across all keys | General purpose; maximize hit rate |
| `volatile-lru` | LRU only among keys with TTL | Mixed TTL/no-TTL workloads |
| `allkeys-lfu` | Least-frequently-used (Redis 4+) | Skewed access (popular keys kept longer) |
| `volatile-ttl` | Evict keys expiring soonest | TTL-heavy workloads |
| `noeviction` | Return error when full | Guaranteed persistence (use DB instead) |

**Redis LRU implementation:** Redis does not maintain a true LRU linked list (too much memory). Instead, each key stores a 24-bit LRU clock (seconds resolution). On eviction, Redis **samples N random keys** (default N=5) and evicts the one with the oldest clock. Increasing N improves approximation quality at the cost of CPU.

**LFU** uses a probabilistic counter (Morris counter) that increments with decreasing probability as the count grows — fits in 8 bits, approximates true frequency.

### 7.4 Hot-Key Problem

A single key (e.g., a celebrity's profile, a product on launch day) receives 100 000 req/s. This overwhelms one node even though the cluster has plenty of capacity.

**Mitigations:**

1. **Local in-process cache** — client-side L1 cache (a small LRU in the application process). Serves hot reads without hitting the cache cluster at all. Invalidation via cache-aside TTL (1–5 s staleness acceptable).

2. **Key replication / read replicas** — for very hot read keys, create `N` copies: `key:0`, `key:1`, ..., `key:N-1`. Clients read `key:hash(clientId) % N`. Writes update all copies (small overhead since hot keys are usually read-heavy).

3. **Local shard splitting** — detect hot slots (if a slot's QPS > threshold) and split its key space across virtual nodes manually.

4. **mcrouter / proxy fan-out** — Facebook's mcrouter detects hot keys and fans out reads to multiple replicas, distributing load.

```mermaid
flowchart LR
    App["Application<br/>Server"] -->|"L1 hit (95%)"| L1["In-Process<br/>LRU Cache<br/>(5 MB, 1s TTL)"]
    App -->|"L1 miss"| Cluster["Cache Cluster<br/>(hot key: 'celeb:123:0'<br/>'celeb:123:1'<br/>'celeb:123:2')"]
    App -->|"miss in both"| DB["Database"]

    classDef cache fill:#dcfce7,stroke:#86efac,color:#000
    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    class L1,Cluster cache
    class DB store
```

*Caption: Notice most hot-key reads stop at the in-process L1 cache, and the rest spread across suffixed key copies before ever reaching the database.*

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Symptom | Mitigation |
|---|---|---|
| Single hot key | One node CPU saturates; latency spikes | L1 local cache + key replication pattern |
| Node addition/removal | Key migration window causes miss spike | Migrate slots gradually; source node serves both old and new requests during migration |
| Network partition | Two cluster halves both believe they're primary | Majority quorum required for writes; minority partition returns errors (prefer correctness) |
| Memory fragmentation | RSS grows beyond maxmemory | `MEMORY PURGE` periodically; jemalloc with background defrag (Redis 4+) |
| Gossip overhead | N² messages in large cluster | Each node pings only a few random peers per second, so traffic grows O(N) per round rather than O(N²), and news still reaches every node in O(log N) rounds |

**Failure modes:**
- **Network partition** → minority shard becomes read-only or returns errors; majority continues normally; resolves on partition heal.
- **[Split-brain](../../Level-04-Distributed-Systems/05-Leader-Election/README.md)** → prevented by requiring majority quorum (≥ N/2+1 primaries) for a replica to be promoted. If quorum unavailable → no promotion → no split-brain.
- **Cache stampede (thundering herd)** → many cache misses hit DB simultaneously. Mitigate with **probabilistic early expiration**: randomly refresh a key before TTL expires for frequent readers.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Partitioning | Consistent hashing (16384 slots) | Modular hashing | Minimal key migration on cluster change |
| Replication | Async (primary ack before replica) | Sync (wait for replica ack) | Sync adds latency; cache is not source of truth; losing last 0.5 ms of cache writes is acceptable |
| Failover | Quorum election (gossip) | External coordinator (ZooKeeper) | No external dependency; simpler ops; slightly slower failover |
| Eviction | LFU (default recommendation) | LRU | LFU better handles scan resistance; under LRU a one-off scan evicts popular keys |
| Hot key | L1 local cache + key replication | Read replicas only | L1 removes network RTT entirely for hottest keys |

---

## 10. 🌐 How It's Actually Done

**Redis Cluster** (OSS): uses exactly 16 384 CRC16-based hash slots, [gossip protocol](../../Level-04-Distributed-Systems/10-Gossip-and-Failure-Detection/README.md) (each node PINGs a few random peers every second), automatic failover with quorum election. `CLUSTER MEET`, `CLUSTER ADDSLOTS`, and `CLUSTER REPLICATE` commands manage topology.

**Facebook Memcached + mcrouter**: described in the 2013 NSDI paper "Scaling Memcache at Facebook." Key insights: (1) **mcrouter** is a proxy that handles sharding, replication, and hot-key fan-out transparently to clients; (2) **lease mechanism** solves stale sets after invalidation (thundering herd prevention); (3) **regional pools** let the frontend clusters in a region share one copy of large, rarely accessed items.

**Pelikan** (Twitter): a cache framework that improves on Memcached's threading model by using a lock-free data structure per core, eliminating mutex contention.

**Dragonfly** (2022): claims 25× throughput vs Redis on same hardware by using a shared-nothing architecture with per-thread data partitioning and a novel lock-free hash table — no global lock for eviction.

---

## 11. 📝 Summary

| Aspect | Decision |
|---|---|
| Partitioning | Consistent hashing with 16 384 slots; virtual nodes for even distribution |
| Replication | Async primary→replica; 1 replica per shard minimum |
| Failover | Gossip-based quorum election; recovery ≈ node timeout + 1–2 s |
| Eviction | LFU (approximated with Morris counter) as default; tunable per use case |
| Hot keys | L1 in-process cache + key replication (key:0 … key:N) |
| Write policy | Cache-aside (lazy population) for most; write-through for strong consistency |

The foundational insight is **consistent hashing with virtual nodes**: it's the reason you can add or remove a cache node without invalidating 85% of your cache. Everything else — replication, gossip, eviction — is layered on top of this core partitioning mechanism.

---

<!-- nav:start -->

⬅️ **Previous:** [17 · Payment System](../17-Payment-System/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [19 · Distributed Message Queue](../19-Distributed-Message-Queue/README.md)

<!-- nav:end -->
