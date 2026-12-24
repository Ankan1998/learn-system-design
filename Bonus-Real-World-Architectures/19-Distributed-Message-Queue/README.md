# Design Distributed Message Queue

> A Kafka-like distributed commit-log message queue that durably stores event streams, scales through partitioning, and supports multiple independent consumer groups replaying data at their own pace.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Distributed Systems](../../Level-04-Distributed-Systems/README.md) ·
[Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) ·
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md)

---

## 1. 🎯 Problem & Scope

Traditional [message queues](../../Level-03-Communication/04-Message-Queues/README.md) (RabbitMQ) delete messages after delivery. A log-based message queue never deletes on consumption — it appends every message to an ordered, immutable log. Consumers track their own position (offset) and can replay from any point.

This enables **decoupling at scale**: producers don't know about consumers; consumers can join days later and catch up; different teams can consume the same event stream for entirely different purposes (analytics, notifications, ML training).

We're designing the internals of **Apache Kafka**: brokers, topics, partitions, replication with ISR, consumer groups, offset management, and delivery guarantees up to exactly-once.

**In scope:** message ingestion, partitioning, replication (ISR), consumer groups & offsets, retention, delivery semantics, controller & metadata.

**Out of scope:** Kafka Streams/ksqlDB (stream processing built on top), [Schema Registry](../../Level-03-Communication/09-Data-Serialization-and-Schema-Evolution/README.md), Kafka Connect connectors.

---

## 2. 📋 Requirements

### Functional
- Producers publish messages to named **topics**
- Topics divided into **partitions** for parallelism
- Messages within a partition are **totally ordered** by offset
- Multiple **consumer groups** independently consume; each group tracks its own offsets
- Messages retained for configurable duration (default 7 days), regardless of consumption
- Consumers can **seek** to any offset (replay)
- Partition count and replication factor configurable per topic

### Non-Functional
- Write throughput: **1 M messages/s** per cluster (~1 KB messages)
- End-to-end latency (producer → consumer): **< 10 ms** [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md)
- Durability: messages survive loss of up to `replication_factor - 1` brokers
- Ordering guarantee: **per-partition** total order
- Delivery semantics: at-least-once by default; exactly-once available
- Horizontal scale: add brokers without downtime

---

## 3. 🧮 Capacity Estimation

**Write throughput**
- 1 M messages/s × 1 KB avg = **1 GB/s** raw ingest
- With replication factor 3 → 3 GB/s total network writes across cluster
- Batch writes (producers batch 100 messages) → 10 000 batch writes/s cluster-wide

**Storage**
- 1 GB/s × 7 days retention = **~600 TB** total cluster storage
- With 3× replication: **1.8 PB** raw disk
- Per broker (20 nodes): 1.8 PB / 20 = **90 TB** per broker → 10× 10 TB HDDs per broker
- Use sequential writes → HDDs are fine (sequential I/O ≈ 200 MB/s vs. random 2 MB/s)

**Partition count**
- 1 M msg/s; each partition handles ~50 000 msg/s → need **≥ 20 partitions per topic**
- Large topics: 1000+ partitions across 20 brokers = 50 partitions/broker

**Consumer groups**
- 10 consumer groups × 20 partitions = 200 consumer threads cluster-wide
- Each partition assigned to exactly 1 consumer per group → parallelism = min(consumers, partitions)

---

## 4. 🔌 API Design

```java
// Producer API
ProducerRecord<String, String> record = new ProducerRecord<>(
    "user-events",           // topic
    "user:123",              // key (determines partition via hash)
    "{\"event\":\"login\"}"  // value
);
producer.send(record, (metadata, ex) -> {
    // metadata.offset(), metadata.partition(), metadata.timestamp()
});

// Producer config for exactly-once
props.put("enable.idempotence", "true");
props.put("acks", "all");           // wait for all ISR replicas
props.put("retries", Integer.MAX_VALUE);

// Consumer API
consumer.subscribe(Arrays.asList("user-events"));
while (true) {
    ConsumerRecords<String, String> records = consumer.poll(Duration.ofMillis(100));
    for (ConsumerRecord<String, String> record : records) {
        process(record.value());
    }
    consumer.commitSync();           // commit offsets after processing
}

// Seek to specific offset (replay)
consumer.seek(new TopicPartition("user-events", 0), 1_000_000L);

// Admin API (HTTP/CLI)
POST /v1/topics         { name: "user-events", partitions: 100, replicationFactor: 3 }
GET  /v1/topics/{name}  → { partitions: [...], configs: {...} }
GET  /v1/consumer-groups/{group}/offsets
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    TOPIC {
        string name PK
        int partitionCount
        int replicationFactor
        int retentionMs
        timestamp createdAt
    }
    PARTITION {
        int id PK
        string topicName FK
        string leaderId
        string[] isrList
        long logEndOffset
        long logStartOffset
    }
    SEGMENT_FILE {
        string path PK
        int partitionId FK
        long baseOffset
        long endOffset
        int sizeBytes
        bool active
    }
    CONSUMER_GROUP {
        string groupId PK
        string[] memberIds
        string state
    }
    CONSUMER_OFFSET {
        string groupId FK
        string topicName FK
        int partitionId FK
        long committedOffset
        timestamp commitTime
    }
    BROKER {
        string brokerId PK
        string host
        int port
        bool isController
    }

    TOPIC ||--o{ PARTITION : "split into"
    PARTITION ||--o{ SEGMENT_FILE : "stored in"
    CONSUMER_GROUP ||--o{ CONSUMER_OFFSET : "tracks"
    BROKER ||--o{ PARTITION : "leads"
```

*Caption: Notice offsets are tracked per consumer group and partition, independent of the topic data, which is why groups can replay at their own pace.*

**Storage on broker disk:**
- Each partition = directory of **segment files** (default 1 GB each)
- Active segment is append-only; older segments immutable
- `.index` file alongside each `.log`: sparse offset-to-byte-position index (every 4096 bytes)
- `.timeindex`: sparse timestamp-to-offset index (for time-based seeks)
- Consumer offsets stored in special topic `__consumer_offsets` (Kafka internal topic, 50 partitions)

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Producers(["📤 Producers<br/>(app servers, services)"])
    Consumers(["📥 Consumer Groups<br/>(analytics, notifications,<br/>ML pipeline)"])
    B1["Broker 1<br/>(Controller)<br/>Partition 0 Leader<br/>Partition 3 Follower"]
    B2["Broker 2<br/>Partition 1 Leader<br/>Partition 0 Follower"]
    B3["Broker 3<br/>Partition 2 Leader<br/>Partition 0 Follower<br/>Partition 1 Follower"]
    Meta["📋 Metadata Store<br/>(KRaft / ZooKeeper)<br/>topic config,<br/>partition leaders,<br/>ISR lists"]
    Disk1[("💾 Disk 1<br/>Segment Files<br/>P0, P3")]
    Disk2[("💾 Disk 2<br/>Segment Files<br/>P1, P0-replica")]
    Disk3[("💾 Disk 3<br/>Segment Files<br/>P2, P0-replica,<br/>P1-replica")]

    Producers -->|"batch write<br/>to partition leader"| B1
    Producers -->|"batch write<br/>to partition leader"| B2
    Producers -->|"batch write<br/>to partition leader"| B3
    B1 <-->|"replication<br/>(ISR)"| B2
    B2 <-->|"replication<br/>(ISR)"| B3
    B1 <-->|"replication<br/>(ISR)"| B3
    B1 <--> Meta
    B2 <--> Meta
    B3 <--> Meta
    B1 --> Disk1
    B2 --> Disk2
    B3 --> Disk3
    Consumers -->|"poll from<br/>partition leader/follower"| B1
    Consumers -->|"poll from<br/>partition leader/follower"| B2
    Consumers -->|"poll from<br/>partition leader/follower"| B3

    classDef broker fill:#dcfce7,stroke:#86efac,color:#000
    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef ext fill:#f3e8ff,stroke:#c084fc,color:#000
    classDef meta fill:#fef9c3,stroke:#fde047,color:#000

    class B1,B2,B3 broker
    class Disk1,Disk2,Disk3 store
    class Producers,Consumers ext
    class Meta meta
```

*Caption: Notice each broker leads some partitions and follows others, producers write only to leaders, and the metadata store tracks leaders and ISR lists.*

**Walk-through (producer write):**
1. Producer fetches metadata (once, cached): learns Partition 0's leader is Broker 1.
2. Producer batches messages locally (up to `batch.size` bytes or `linger.ms` time).
3. Sends `ProduceRequest` to Broker 1 (leader of Partition 0).
4. Broker 1 appends to the active segment on disk (sequential write).
5. Followers (Broker 2, 3) fetch via `FetchRequest` (pull model) and append to their replicas.
6. Once all **ISR** replicas have the message, leader advances the **High Watermark (HW)**.
7. With `acks=all`, Broker 1 now responds to the producer with the offset (with `acks=1` it already does so after step 4).
8. Consumer polls Broker 1 (or a follower replica) and gets messages only up to the HW.

---

## 7. 🔬 Deep Dives

### 7.1 The Append-Only Commit Log

The core abstraction is beautiful: a partition is just a **directory of files**, each a sequential byte stream of encoded messages.

```
/data/topics/user-events/partition-0/
    00000000000000000000.log    (segment: offsets 0 – 999 999)
    00000000000000000000.index
    00000000000001000000.log    (segment: offsets 1M – 1.999 999M)
    00000000000001000000.index
    00000000000002000000.log    (active segment, append-only)
    00000000000002000000.index
```

**Why sequential writes?** A modern HDD does **200 MB/s sequential** but only **~100 random writes/s** (7200 RPM). By only ever appending, Kafka saturates HDD throughput without SSDs.

**Log compaction (vs. time-based retention):** For topics that represent the latest state of a key (e.g., user settings), Kafka can run **log compaction** instead of time-based deletion: keep only the most recent message per key. The result is a compacted log that represents a full snapshot.

**Zero-copy reads:** When consumers read, Kafka uses the Linux `sendfile()` syscall to transfer data from the page cache directly to the network socket — no user-space copy. This saturates 10 GbE at ~1.2 GB/s with near-zero CPU.

### 7.2 Partitions, Consumer Groups & Offset Management

Partitions are the unit of parallelism. Within a consumer group, each partition is owned by exactly one consumer.

```mermaid
flowchart LR
    subgraph Topic["Topic: user-events (4 partitions)"]
        P0["Partition 0"]
        P1["Partition 1"]
        P2["Partition 2"]
        P3["Partition 3"]
    end

    subgraph GroupA["Consumer Group: analytics"]
        CA1["Consumer A1"]
        CA2["Consumer A2"]
    end

    subgraph GroupB["Consumer Group: notifications"]
        CB1["Consumer B1"]
        CB2["Consumer B2"]
        CB3["Consumer B3"]
    end

    P0 --> CA1
    P1 --> CA1
    P2 --> CA2
    P3 --> CA2

    P0 --> CB1
    P1 --> CB2
    P2 --> CB3
    P3 --> CB1

    classDef part fill:#dcfce7,stroke:#86efac,color:#000
    classDef cons fill:#dbeafe,stroke:#93c5fd,color:#000
    class P0,P1,P2,P3 part
    class CA1,CA2,CB1,CB2,CB3 cons
```

**Offset management:** Consumers commit their offsets to `__consumer_offsets` topic after processing. This enables:
- **At-most-once**: commit before processing (may lose messages if crash after commit, before process)
- **At-least-once**: commit after processing (may reprocess messages if crash after process, before commit)
- **Exactly-once**: write output and commit offset in a single atomic transaction

**Rebalancing:** When a consumer joins/leaves a group, the **group coordinator** (a broker) triggers a rebalance: all consumers rejoin, partitions re-assigned. During rebalance, consumption pauses. Kafka 2.4+ introduced **incremental cooperative rebalancing** to minimize pause time.

### 7.3 ISR Replication & Leader Election

**In-Sync Replicas (ISR)** = the set of replicas that are "caught up" with the leader (within `replica.lag.time.max.ms`, default 30 s).

```
ISR for Partition 0: [Broker1 (leader), Broker2, Broker3]

Producer acks=all: leader answers only when all ISR replicas have the message
Producer acks=1:   leader answers when it has the message itself (may lose on leader crash)
Producer acks=0:   fire-and-forget (best throughput, possible loss)
```

**Leader failure → election:**
1. Controller (the broker elected as cluster controller via KRaft/ZooKeeper) detects broker death.
2. Controller picks the **first broker in ISR list** as new leader (ISR = guaranteed to have all committed messages).
3. Controller updates partition metadata in the metadata store.
4. All brokers refresh metadata; producers reconnect to new leader.

**Out-of-sync replica:** If Broker 3 lags > `replica.lag.time.max.ms`, it's removed from ISR. Writes proceed with ISR = [Broker1, Broker2]. When Broker 3 catches up, it rejoins ISR. This prevents a slow replica from blocking producers. Set `min.insync.replicas=2` as well: otherwise the ISR can shrink to the leader alone, and `acks=all` then waits for no other copy.

**Unclean [leader election](../../Level-04-Distributed-Systems/05-Leader-Election/README.md):** If all ISR replicas die, Kafka can optionally elect an out-of-ISR replica (`unclean.leader.election.enable=true`). This trades durability for availability — the elected replica may be missing committed messages. Default is `false` (prefer correctness).

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: When Is a Message Safe?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/19-Distributed-Message-Queue/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Wait for all copies.** Three brokers hold partition 0, and Broker 1 leads it. With acks=all the producer gets its answer only when each in-sync copy, one that keeps up with the leader, has the message.

1. **The leader writes it down.** Broker 1 appends message 8 to its log on disk. It is drawn hollow until it is certain that all copies have it.
2. **The consumer gets nothing.** Consumers only get messages that each in-sync broker has. This border is called the high watermark.
3. **The followers fetch it.** The leader does not push. The followers keep asking for new messages and append what they get.
4. **Now it is safe.** The next fetch shows that both have message 8. The high watermark moves up, and the producer gets its answer.
5. **The consumer reads it.** The consumer asks again and gets message 8. The brokers keep it, so other consumers can read it too.

*What does the producer pay for acks=all?* Time. The answer has to wait until the followers have fetched the message, usually a few milliseconds. With acks=1 the leader answers as soon as it has the message itself. The next case shows what this can cost.

**Wait for the leader only.** Three brokers hold partition 0, and Broker 1 leads it. This producer uses acks=1: the leader answers as soon as it has the message itself.

1. **A quick answer.** Broker 1 writes message 8 to its log and answers at once. The hollow message is not on the other brokers yet.
2. **The leader dies.** Broker 1 crashes, a moment before the followers fetch message 8.
3. **A new leader.** The controller notices that Broker 1 is gone. It makes the next in-sync broker the leader, Broker 2.
4. **Message 8 is lost.** Message 8 exists only on the dead broker. The producer got an OK for it and will not send it again.
5. **Broker 1 comes back.** Broker 1 is a follower now, and the log of the leader counts. So it cuts message 8 from its own log.

*When is acks=1 still a good choice?* When a few lost messages do no harm, for example for measurements that arrive every second. The producer waits less and can send more. For orders and payments the lost message in this case would be a real problem, so they need acks=all.

**A crash with acks=all.** Broker 1 leads partition 0. With acks=all the producer waits until all in-sync brokers, those that keep up with the leader, have its message. But Broker 1 crashes before that.

1. **The leader has message 8.** Broker 1 writes message 8 to its log. It does not answer yet, because the followers do not have the message.
2. **The leader dies.** Broker 1 crashes before anyone has fetched message 8. The producer waits in vain.
3. **A new leader.** The controller makes Broker 2 the new leader. Broker 1 no longer counts as in-sync, so nobody has to wait for it.
4. **The producer tries again.** The producer sends message 8 to the new leader. This time the answer comes after Broker 3 has its copy.

*What if Broker 2 already had message 8 when Broker 1 died?* Then the retry would write it a second time. An idempotent producer prevents this. It gives each message a sequence number, and a broker that has seen the number before confirms the message without storing it again.

</details>

<!-- flow:end -->

### 7.4 Delivery Semantics & Exactly-Once

| Semantic | Config | Guarantee | Use case |
|---|---|---|---|
| At-most-once | acks=0 or commit-before-process | May lose messages | Metrics, best-effort logs |
| At-least-once | acks=all, commit-after-process | May duplicate | Most pipelines (deduplicate downstream) |
| Exactly-once | Idempotent producer + transactional API | No loss, no duplication | Payments, ledgers |

**Idempotent producer** (enables at-least-once → effectively-once for producer):
- Producer is assigned a `ProducerId (PID)` and sends a monotonically increasing `sequenceNumber` per partition.
- Broker deduplicates: if `sequenceNumber` already seen → ack success without re-writing.
- Handles network retries transparently.

**Transactional API** (full exactly-once across partitions and consumer offsets):
```java
producer.initTransactions();
producer.beginTransaction();
producer.send(new ProducerRecord<>("output-topic", key, value));
producer.sendOffsetsToTransaction(offsets, consumerGroup);
producer.commitTransaction();   // atomic: output written + offsets committed
```
Consumers with `isolation.level=read_committed` only see messages from committed transactions.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Symptom | Mitigation |
|---|---|---|
| Hot partition | One partition receives 90% of writes | Use message keys with better cardinality; custom partitioner; increase partition count |
| Controller overload | Slow leader elections; metadata delays | KRaft removes ZooKeeper bottleneck; controller is now a [Raft](../../Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/README.md) group of 3+ brokers |
| Consumer lag | Consumer group falls behind producer | Add consumers (up to partition count); optimize consumer processing; scale downstream |
| Disk full | Broker stops accepting writes | Monitor disk; reduce retention on hot topics to auto-delete; expand cluster |
| Rebalance storm | Slow consumer triggers frequent rebalances | Increase `session.timeout.ms`; use incremental cooperative rebalancing; optimize consumer poll loop |

**Failure modes:**
- **Broker crash (not controller)** → the controller notices the lost broker session (9 s by default under KRaft) and promotes an in-sync replica to leader for each affected partition within seconds; producers retry transparently; consumers stall briefly.
- **Controller crash** → the KRaft quorum elects a new active controller within seconds; no data loss, and partitions keep serving in the meantime.
- **Network partition** → a leader cut off from the controller and its followers shrinks its ISR and, with `acks=all` and `min.insync.replicas=2`, rejects the writes it cannot replicate; the majority side elects new leaders and keeps going. When the partition heals, the stale replicas truncate their divergent tail and catch up.
- **Full ISR loss (all in-sync replicas dead)** → the partition is unavailable until one of them restarts; an out-of-sync replica can take over only if unclean leader election is enabled, at the cost of losing acknowledged messages.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Log model | Append-only commit log (pull) | Traditional queue (push, delete on ack) | Multiple consumers; replay capability; sequential I/O performance |
| Partition assignment | Producer-side (hash of key) | Broker-side round-robin | Key-based ordering; related messages co-located |
| Replication | ISR pull-based (followers pull from leader) | Synchronous push (leader pushes) | Pull handles slow followers gracefully; leader not blocked |
| Offset storage | `__consumer_offsets` topic (Kafka itself) | External DB (Redis, ZooKeeper) | Atomic commits; eliminates external dependency |
| Controller | KRaft (built-in Raft, Kafka 3.3+) | ZooKeeper | Eliminates ZooKeeper operational overhead; faster metadata propagation |

---

## 10. 🌐 How It's Actually Done

**Apache Kafka** (LinkedIn, 2011): the original paper "Kafka: a Distributed Messaging System for Log Processing" described the append-only log and pull-based consumer model. LinkedIn uses Kafka for >7 trillion messages/day.

**KRaft mode (Kafka 3.3+):** removes the ZooKeeper dependency entirely. The controller quorum is 3 brokers running Raft consensus. Metadata is stored in a dedicated `__cluster_metadata` topic, enabling much faster controller failover (~milliseconds vs. 30+ seconds with ZooKeeper).

**Confluent** (commercial Kafka): adds schema registry, ksqlDB, and Tiered Storage (offload old segments to S3, store only recent data on local disk).

**AWS Kinesis** takes a similar partition (shard) + offset approach but limits shard throughput to 1 MB/s write / 2 MB/s read and manages infrastructure for you.

**Redpanda** (2021): reimplements Kafka protocol compatibility from scratch in C++, using the Seastar framework (per-core threading, no mutexes). Benchmarks show 10× lower latency and simpler ops (no JVM tuning, no ZooKeeper).

---

## 11. 📝 Summary

| Aspect | Decision |
|---|---|
| Core abstraction | Append-only commit log per partition; immutable, sequential, zero-copy reads |
| Parallelism | Topics split into N partitions; each partition has exactly one leader at a time |
| Ordering | Total order per partition; no cross-partition ordering guarantee |
| Replication | ISR pull-based; leader advances HW only when all ISR members ack |
| Consumers | Pull model; consumer groups each track their own offsets independently |
| Exactly-once | Idempotent producer (dedup by PID+seq) + transactional atomic commit |
| Controller | KRaft Raft group (3 brokers); no ZooKeeper in Kafka 3.3+ |

The genius of Kafka is that an **append-only log** — the simplest possible durable data structure — turns out to be exactly the right abstraction for event streaming: it's fast (sequential I/O), replayable (seek to any offset), multi-consumer (each group tracks its own position), and naturally ordered within a partition.

---

<!-- nav:start -->

⬅️ **Previous:** [18 · Distributed Cache](../18-Distributed-Cache/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [20 · Ad Click Aggregator](../20-Ad-Click-Aggregator/README.md)

<!-- nav:end -->
