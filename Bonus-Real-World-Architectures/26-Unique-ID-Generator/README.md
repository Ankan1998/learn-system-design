# Design Unique ID Generator

> A distributed service that produces globally unique, roughly time-sortable 64-bit IDs at high throughput with no single point of failure.

**Difficulty:** ⭐⭐ · **Builds on:**
[Sharding & Partitioning](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md) ·
[Leader Election](../../Level-04-Distributed-Systems/05-Leader-Election/README.md)

---

## 1. 🎯 Problem & Scope

Almost every large-scale system needs to assign unique identifiers to rows, events, or objects across many databases, [microservices](../../Level-05-Architecture-Patterns/01-Monolith-vs-Microservices/README.md), and data centres. The naive solution — a single auto-incrementing database column — breaks the moment you shard your data or want high availability.

**What we're building:** a lightweight, horizontally scalable ID generation service that any microservice can call (or run in-process) to get a guaranteed-unique, 64-bit integer ID.

**In scope:**
- Globally unique IDs across all nodes and data centres
- IDs are roughly time-sortable (useful for pagination, debugging, and compressing B-tree indexes)
- 64-bit integers (fits in a `BIGINT`, friendly for URLs; send them to JavaScript as strings)
- High throughput: ≥ 10 000 IDs / second per node, millions/second cluster-wide
- High availability — no SPOF

**Out of scope:**
- Cryptographically secure random tokens (use UUID v4 or a CSPRNG for those)
- Human-readable slug generation
- Sequential IDs with zero gaps

---

## 2. 📋 Requirements

### Functional
- Generate a unique 64-bit integer ID on request
- IDs must be monotonically increasing within a single generator node
- IDs generated later should (almost always) be numerically greater than IDs generated earlier, even across nodes

### Non-Functional
- **Throughput:** ≥ 10 000 IDs/s per node; cluster target ≥ 1 000 000 IDs/s
- **Latency:** [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) < 1 ms (in-process generation), p99 < 5 ms (network call)
- **Availability:** 99.99 %+ — survive the loss of any single node
- **Uniqueness guarantee:** zero duplicates, ever
- **ID length:** exactly 64 bits (fits `BIGINT UNSIGNED`)

---

## 3. 🧮 Capacity Estimation

```
Target: 100 000 IDs / second cluster-wide

Twitter Snowflake bit layout (explained in §6):
  - 12-bit sequence counter → 2^12 = 4 096 IDs / ms / node
  - 10-bit machine ID      → 2^10 = 1 024 nodes max

Per-node ceiling: 4 096 IDs/ms = ~4 000 000 IDs/s
Cluster ceiling:  4 096 × 1 024 nodes = ~4 billion IDs/second

For 100 000 IDs/s we need:
  100 000 / 4 096 000 ≈ 0.02 → 1 node suffices (run 2–3 for HA) — very comfortable headroom.

Timestamp field (41 bits, milliseconds since custom epoch):
  2^41 ms ≈ 69 years of IDs before overflow
  Custom epoch 2010-11-04 → exhausts ~2080
```

Storage is irrelevant — IDs are generated on the fly and stored only by the calling service.

---

## 4. 🔌 API Design

### Option A — HTTP service

```
POST /v1/id
Response 200 OK
{
  "id": "7061564782964695040",   // 64-bit integer as string (JS safe)
  "id_int": 7061564782964695040
}

POST /v1/ids?count=100
Response 200 OK
{ "ids": ["706156...", "706156...", ...] }
```

### Option B — gRPC (preferred for low latency)

```protobuf
service IdService {
  rpc NextId(NextIdRequest)     returns (NextIdResponse);
  rpc NextIds(NextIdsRequest)   returns (NextIdsResponse);
}
message NextIdRequest  {}
message NextIdResponse { uint64 id = 1; }
message NextIdsRequest { uint32 count = 1; }
message NextIdsResponse { repeated uint64 ids = 1; }
```

### Option C — in-process library (zero network hop)

```python
from snowflake import SnowflakeGenerator
gen = SnowflakeGenerator(machine_id=42)
id = gen.next_id()   # returns int
```

In-process is fastest and removes network as a failure domain. Many systems embed generation in the application (or database) process, e.g. Instagram generates IDs inside PostgreSQL; Twitter's original Snowflake was a standalone Thrift service.

---

## 5. 🗄️ Data Model

There is no persistent data model — IDs are stateless by design. The only persistent state is:

| Store | Content | Why |
|-------|---------|-----|
| Config service (ZooKeeper / etcd) | `machine_id` assignment per node | Avoids two nodes sharing the same ID prefix |
| Application DB (caller's) | The generated IDs as primary keys | Normal row storage |

**Machine ID registry (etcd example):**

```
Key:   /machines/42
Value: { "node": "<hostname>", "allocated_at": "2024-01-15T10:00:00Z" }
TTL:   30 s lease, renewed every 10 s (see §7.4)
```

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Callers["Calling Services"]
        A[Order Service]
        B[User Service]
        C[Feed Service]
    end

    subgraph IDLayer["ID Generation Layer"]
        G1[Snowflake Node 1<br/>machine_id=1]
        G2[Snowflake Node 2<br/>machine_id=2]
        G3[Snowflake Node 3<br/>machine_id=3]
    end

    subgraph Coord["Coordination"]
        ZK[(etcd / ZooKeeper<br/>machine_id registry)]
    end

    A -->|gRPC| G1
    B -->|gRPC| G2
    C -->|gRPC| G3
    G1 <-->|register / heartbeat| ZK
    G2 <-->|register / heartbeat| ZK
    G3 <-->|register / heartbeat| ZK

    style G1 fill:#d4edda,color:#000
    style G2 fill:#d4edda,color:#000
    style G3 fill:#d4edda,color:#000
    style ZK  fill:#fff3cd,color:#000
```

*Caption: Generator nodes never talk to each other; etcd/ZooKeeper is only used to hand out unique machine IDs, so ID generation itself needs no coordination.*

**Walk-through:**
1. On startup each Snowflake node claims a unique `machine_id` from etcd via a compare-and-swap (CAS) write.
2. A calling service picks any healthy node via client-side [load balancing](../../Level-01-Building-Blocks/02-Load-Balancing/README.md) (or embeds the library in-process).
3. The node generates the next ID in microseconds by combining timestamp + machine_id + sequence (see §7.1).
4. If a node dies, callers transparently route to a different node. No state is lost because each node's IDs are independent.

---

## 7. 🔬 Deep Dives

### 7.1 Approach Comparison

Before committing to Snowflake, you should know all the options — interviewers love asking why you rejected alternatives.

| Approach | Unique? | Sortable? | 64-bit? | No SPOF? | Notes |
|----------|---------|-----------|---------|-------|-------|
| UUID v4 | ✅ | ❌ | ❌ (128-bit) | ✅ | Random; poor index locality; 128 bits bloats indexes |
| DB auto-increment | ✅ | ✅ | ✅ | ❌ | Single DB = bottleneck & SPOF; can't shard |
| Flickr ticket server | ✅ | ✅ | ✅ | Partial | Two DBs (odd/even) reduce SPOF; still low throughput |
| Range/segment allocation | ✅ | ✅ | ✅ | ✅ | Each node pre-grabs a block (e.g. 1 000–1 999); gaps on crash |
| **Twitter Snowflake** | ✅ | ✅ | ✅ | ✅ | Best overall; see below |

**Flickr ticket server** uses two MySQL servers, one for odd IDs and one for even:
```sql
-- Server A (odd)
REPLACE INTO Tickets64 (stub) VALUES ('a');
SELECT LAST_INSERT_ID();   -- 1, 3, 5, ...

-- Server B (even) with auto_increment_increment=2, auto_increment_offset=2
-- 2, 4, 6, ...
```
Simple but limited to ~1 000 IDs/s and still needs a load balancer in front.

**Range allocation** is simpler than Snowflake and has no clock dependency, but gaps appear whenever a node crashes mid-range and the IDs within a segment aren't truly time-sorted globally.

### 7.2 Twitter Snowflake — Bit Layout

```mermaid
block-beta
  columns 16
  sign["0<br/>(sign)"]:1
  ts["41 bits — millisecond timestamp<br/>(since custom epoch 2010-11-04)"]:8
  dc["5 bits<br/>datacenter"]:3
  wk["5 bits<br/>worker"]:2
  seq["12 bits<br/>sequence"]:2

  style sign fill:#f8d7da,color:#000
  style ts   fill:#d4edda,color:#000
  style dc   fill:#cce5ff,color:#000
  style wk   fill:#e2d9f3,color:#000
  style seq  fill:#fff3cd,color:#000
```

*Caption: The timestamp occupies the most significant bits, which is why Snowflake IDs sort by creation time; the 10 machine bits and 12 sequence bits guarantee uniqueness.*

| Field | Bits | Max value | Purpose |
|-------|------|-----------|---------|
| Unused sign bit | 1 | 0 | Keep ID positive in signed 64-bit langs |
| Timestamp (ms) | 41 | 2^41 − 1 ≈ 69 years | Milliseconds since epoch 2010-11-04 |
| Datacenter ID | 5 | 31 | Identify data centre |
| Worker/Machine ID | 5 | 31 | Identify node within DC |
| Sequence | 12 | 4 095 | Counter reset each millisecond |

**Generation algorithm (pseudo-code):**

```python
def next_id():
    ts = current_ms() - EPOCH          # 41-bit timestamp
    if ts < last_ts:
        raise ClockRollbackError()     # or stall if the step is small, see 7.3
    if ts == last_ts:
        seq = (seq + 1) & 0xFFF        # 12-bit mask; wraps at 4096
        if seq == 0:
            ts = wait_next_ms(last_ts) # sequence exhausted; stall 1 ms
    else:
        seq = 0                        # new millisecond, reset sequence
    last_ts = ts
    return (ts << 22) | (datacenter_id << 17) | (worker_id << 12) | seq
```

No locks needed beyond a single thread (or one goroutine) per generator instance — the sequence counter is local state.

### 7.3 Clock Skew & Clock Rollback

This is the hardest part of Snowflake-style generation. System clocks drift and NTP can step a clock backwards.

**Problems:**
- If `current_ms()` returns a value less than `last_ts`, we'd re-issue IDs already given out (duplicates!).
- Leap seconds can cause clocks to repeat a second.

**Mitigations:**

| Problem | Mitigation |
|---------|-----------|
| Small rollback (< 10 ms) | Stall the generator until `current_ms() >= last_ts` |
| Large rollback (≥ 10 ms) | Refuse to generate; alert on-call; restart with a new `machine_id` |
| NTP leap second smearing | Use Google/AWS leap-second smearing (spreads the correction over hours) |
| Clock drift between nodes | Use PTP (Precision Time Protocol) hardware timestamping in the DC |

**Sonyflake** (Sony's variant) uses 39-bit timestamps in 10 ms units to reduce clock sensitivity and supports 65 536 machines via a 16-bit machine field.

**Instagram IDs** use a similar layout but embed the shard ID rather than a machine ID, which lets them later migrate data between shards while keeping IDs stable.

*The generator's decision path on every call, with the clock-rollback and sequence-overflow branches that the naive version forgets.*

```mermaid
flowchart TD
    START["Request an id"]
    NOW["now = current time in ms"]
    CMP{"compare now with last_ts"}
    BACK{"how big is the rollback?"}
    WAIT["stall until now reaches last_ts"]
    REFUSE["refuse, alert on-call,<br/>restart with a new machine id"]
    SAME["same millisecond:<br/>sequence = sequence + 1"]
    OVER{"sequence reached 4096?"}
    SPIN["spin until the next millisecond,<br/>sequence = 0"]
    NEWMS["new millisecond:<br/>sequence = 0"]
    BUILD["id = timestamp bits, then datacenter,<br/>then worker, then sequence<br/>last_ts = now"]
    OUT["return the 64-bit id"]

    START --> NOW --> CMP
    CMP -->|"now is earlier: the clock went backwards"| BACK
    BACK -->|"under 10 ms"| WAIT --> NOW
    BACK -->|"10 ms or more"| REFUSE
    CMP -->|"equal"| SAME --> OVER
    OVER -->|"yes"| SPIN --> BUILD
    OVER -->|"no"| BUILD
    CMP -->|"later"| NEWMS --> BUILD
    BUILD --> OUT

    style REFUSE fill:#fecaca,color:#000
    style WAIT fill:#fef9c3,color:#000
    style SPIN fill:#fef9c3,color:#000
    style BUILD fill:#dbeafe,color:#000
    style OUT fill:#bbf7d0,color:#000
```

*Caption: Within one node, only two things can produce a duplicate — a clock that goes backwards and a sequence that wraps within one millisecond. Both branches exist purely to make that impossible.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Time, Machine, Sequence

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/26-Unique-ID-Generator/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Three calls.** An order service gets its IDs from machine 42. The clock counts milliseconds since a fixed start day, here small numbers as an example.

1. **The first ID.** The generator has not used the time 1000 yet, so the sequence starts at 0. The ID is made of time, machine and sequence: 1000-42-0.
2. **Again in the same moment.** The time is the same as last time, so the sequence goes up by one. The two IDs differ in their last part.
3. **A new millisecond.** The clock has moved on, so the sequence starts at 0 again. The new time already makes this ID different from the first one.
4. **Packed into one number.** In reality an ID is one number of 64 bits. 1000-42-1 becomes 4,194,476,033, and 1001-42-0 becomes 4,198,670,336.

*Why does the time come first in the ID?* The first bits count the most when numbers are compared. So a later ID is almost always a larger number, and sorting by ID means sorting by time. Only between machines can clocks differ a little. A database can add new rows at the end of its index, instead of at random places as with UUID v4.

**Three machines at once.** One generator is not enough, because it could fail. Three nodes start up, and none of them talks to the others. An ID is made of time, machine number and sequence.

1. **Each node gets a number.** At the start each node claims a machine number from etcd, a small shared store. No two nodes can hold the same number.
2. **The same millisecond.** All three are called at time 1000, each with sequence 0. But the machine number in the middle differs, so the three IDs are different.
3. **etcd fails.** The nodes keep working. Only a new node would have to wait, because it cannot get a number.

*Why not let one database count 1, 2, 3 for everybody?* Then every new row anywhere would need a trip to this one database. It would limit the speed of the whole system, and if it failed, nobody could create anything. Here the nodes share the work beforehand: each one has its own part of all possible IDs.

**A very busy moment.** An ID is made of time, machine number and sequence. The sequence has 12 bits, so it can count from 0 to 4095. A large import now needs a lot of IDs at once.

1. **4,096 IDs in a millisecond.** All these calls arrive within millisecond 2000. The IDs run from 2000-42-0 to 2000-42-4095, and the sequence is used up.
2. **One call too many.** The generator waits until the clock shows 2001. That takes less than a millisecond.
3. **And on it goes.** In the new millisecond there are 4,096 fresh IDs. The caller hardly noticed the wait.

*What if a machine needed more than 4,096 IDs in every millisecond?* Then you add machines. Each has its own number and its own sequence, so ten machines can make ten times as many IDs without talking to each other. But one machine already makes about 4 million IDs per second, so this is rare.

**The clock jumps back.** Computers compare their clocks with a time server and correct them. Sometimes that means setting them back.

1. **A normal ID.** The generator makes an ID from time, machine number and sequence. It remembers the time it has used: 5000.
2. **Set back a little.** The clock was a bit fast, so it is set back by 3 milliseconds, to 4997. The generator is not told about it.
3. **The generator waits.** 4997 is earlier than the last time used. The generator waits until the clock is back at 5000, then takes the next sequence number.
4. **Set back a lot.** Later the clock jumps back by 2 seconds, from 5200 to 3200. For 10 milliseconds or more the generator does not wait. It refuses, raises an alarm and needs a new machine number.

*Why is it better to refuse than to risk one double ID?* Nobody compares all IDs with each other. Two orders on different database servers could get the same ID and be mixed up, and it might take weeks until someone notices. A refused call is seen at once, and the caller can ask another node in the meantime.

</details>

<!-- flow:end -->

### 7.4 Machine ID Assignment

Two safe strategies:

**Strategy 1 — etcd CAS (recommended):**
```
PUT /machines/<id>?prevExist=false  →  claim machine_id atomically
Renew the 30 s lease every 10 s
On death TTL expires; another node may reuse the id ONLY after
  the original node's last_ts is safely in the past (wait ≥ 1 s)
```

```mermaid
sequenceDiagram
    participant N as Generator node 7
    participant E as etcd
    participant M as Replacement node

    N->>E: PUT /machines/42 only if absent, attach a 30 s lease
    E-->>N: OK, machine id 42 is yours
    loop every 10 s
        N->>E: keepalive for the lease
    end
    Note over N: node 7 crashes and the keepalives stop
    Note over E: 30 s later the lease expires and /machines/42 is deleted
    M->>E: PUT /machines/42 only if absent, attach a 30 s lease
    E-->>M: OK, id 42 reassigned
    Note over M: wait at least 1 s before issuing ids so node 7's last timestamp is safely in the past
```

*Caption: The lease turns "is node 7 still alive?" into something etcd decides, and the compare-and-set on `absent` guarantees two nodes can never hold the same machine ID at once.*

**Strategy 2 — Embed in deployment config:**
Each pod/VM has `MACHINE_ID=42` set by the orchestrator. [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md) StatefulSets give stable ordinal indices (pod-0, pod-1, …) which map directly to machine IDs. Simple, no runtime coordination needed.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Scenario | Impact | Mitigation |
|----------|--------|-----------|
| Generator node dies | Callers retry another node; ~100 ms blip | Multiple nodes + client retry |
| Clock rollback ≥ 10 ms | Node stops issuing IDs | Alert + failover; smear clocks |
| etcd outage | New nodes can't register; existing nodes keep running | Cache machine_id locally; read-only etcd fallback |
| Sequence exhaustion (> 4 096 IDs in 1 ms) | Generator stalls until next ms | Add more nodes; each has its own sequence |
| Machine ID collision | Duplicate IDs — catastrophic | Enforce atomic CAS registration; never reuse IDs without safety window |

**Throughput scaling:** since each node is fully independent, you scale throughput by adding nodes. 10 nodes × 4 096 IDs/ms = 40 million IDs/second — far beyond any realistic need.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Trade-off |
|----------|-----------|
| 64-bit vs 128-bit (UUID) | 64-bit is half the storage, better index locality, but too large for a JS `Number` (exact only up to 2^53, so transmit as string); UUID needs no coordination |
| Snowflake vs range allocation | Snowflake sorts by time across nodes (as closely as their clocks agree) and wastes no ranges on crash (IDs are still not contiguous); range allocation has no clock dependency |
| In-process vs network service | In-process: zero latency, no extra infra; network service: centralises machine_id management, easier to audit |
| Custom epoch | Maximises timestamp bits; must document the epoch or IDs become uninterpretable in 20 years |

---

## 10. 🌐 How It's Actually Done

- **Twitter Snowflake** — open-sourced in 2010; the reference implementation. Scala service with ZooKeeper machine_id registration.
- **Discord Snowflakes** — 42-bit timestamp (epoch 2015-01-01) + 5-bit worker ID + 5-bit process ID + 12-bit increment. Sent as strings in the REST API, because JavaScript numbers cannot hold 64-bit integers exactly.
- **Instagram IDs** — 41-bit time + 13-bit shard ID + 10-bit sequence, generated inside PostgreSQL via a stored procedure. The shard ID is embedded so IDs route back to their origin shard.
- **Flickr Ticket Servers** — two MySQL servers with `auto_increment_increment=2` and different offsets; survived years of Flickr's scale.
- **Sonyflake** — 39-bit time (10 ms units) + 8-bit sequence + 16-bit machine ID; trades per-ms throughput for longer machine-ID space.
- **MongoDB ObjectId** — 12 bytes (96 bits): 4-byte timestamp + 5-byte random + 3-byte counter. Not 64-bit but widely used.
- **Stripe** — object IDs are a type prefix plus a random string (`cus_…`, `ch_…`, `pi_…`). They are not time-sortable, but the prefix makes any ID self-describing in logs and support tickets — an idea worth copying.

---

## 11. 📝 Summary

| Requirement | Solution |
|-------------|---------|
| Global uniqueness | Machine ID in every ID guarantees no two nodes ever produce the same number |
| Time-sortability | 41-bit millisecond timestamp in the most-significant bits |
| 64-bit | Exactly 1 + 41 + 10 + 12 = 64 bits |
| High throughput | 4 096 IDs/ms per node; scale by adding nodes |
| No SPOF | Nodes are independent; etcd for coordination is optional at runtime |
| Clock safety | Stall on small rollbacks; refuse + alert on large ones; use NTP smearing |

The Snowflake pattern is elegant because it pushes all the work into a 64-bit integer: you get ordering, sharding hints, and uniqueness guarantees with a single integer comparison. The only real operational risk is clock management — invest in good NTP/PTP infrastructure and you'll never have a duplicate.

---

<!-- nav:start -->

⬅️ **Previous:** [25 · Live Streaming (Twitch / YouTube Live)](../25-Live-Streaming/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [27 · Distributed Key-Value Store](../27-Key-Value-Store/README.md)

<!-- nav:end -->
