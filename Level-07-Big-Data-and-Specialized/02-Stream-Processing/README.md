# Stream Processing

> **Stream processing** is the continuous computation over an **unbounded**, ever-arriving stream of data — processing each event (or small batch) as it arrives, rather than waiting to collect everything first.

---

**Level:** 7 · **Topic:** 2 of 9 · **Prerequisites:** [01 — Batch Processing](../01-Batch-Processing/README.md) · [Level 3 — Pub-Sub](../../Level-03-Communication/05-Pub-Sub/README.md) · [Level 4 — Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)

---

## 🎯 The Problem

Your e-commerce site processes 500,000 orders per minute. You need to:
- Detect fraudulent transactions **within 200 ms** of each order
- Show a real-time dashboard of revenue with **5-second** granularity
- Alert operations if error rates exceed 1% in any **60-second window**

Batch processing runs every hour — that's 59 minutes too late. You need a system that treats data as a **continuous stream**, processes it the moment it arrives, and scales horizontally as traffic grows.

---

## 🌍 Real-World Analogy

Think of a city's traffic management system. A **batch** approach would be: collect all traffic data from midnight to midnight, analyze it the next day, and send updated signal timings the following week. Useless for today's gridlock.

A **stream** approach is like having sensors at every intersection feeding a central computer in real time. The moment a blockage forms on Main St., the computer reroutes signals within seconds. The data never stops — it's unbounded — and decisions must happen in milliseconds.

---

## 🧠 Core Idea

Stream processing rests on three fundamental ideas:

1. **The stream is infinite.** Unlike batch, there's no "end of file." Your system must run forever.
2. **Event time vs. processing time.** An event *happened* at 3:00:01 PM (event time) but arrived at your processor at 3:00:05 PM (processing time). They differ due to network lag, retries, or mobile devices going offline. Getting this right is crucial.
3. **Windows define "done."** Since streams never end, you group events into finite **windows** to compute aggregations.

---

## 📊 How It Works

### Diagram 1 — Apache Kafka: The Distributed Log

Kafka is the most widely used streaming backbone. Its core abstraction is the **commit log** — an immutable, append-only sequence of records.

```mermaid
flowchart TD
    subgraph PRODUCERS["Producers (write)"]
        P1["Mobile App"]
        P2["Web Server"]
        P3["IoT Sensor"]
    end

    subgraph KAFKA["Kafka Cluster — Topic: 'orders' (3 partitions)"]
        subgraph PART0["Partition 0<br/>(Broker 1 — Leader)"]
            O0["offset 0: {order_id:1}"]
            O1["offset 1: {order_id:4}"]
            O2["offset 2: {order_id:7}"]
        end
        subgraph PART1["Partition 1<br/>(Broker 2 — Leader)"]
            O3["offset 0: {order_id:2}"]
            O4["offset 1: {order_id:5}"]
        end
        subgraph PART2["Partition 2<br/>(Broker 3 — Leader)"]
            O5["offset 0: {order_id:3}"]
            O6["offset 1: {order_id:6}"]
        end
    end

    subgraph CG1["Consumer Group: fraud-detector (3 consumers)"]
        C1["Consumer 1<br/>← Partition 0"]
        C2["Consumer 2<br/>← Partition 1"]
        C3["Consumer 3<br/>← Partition 2"]
    end

    subgraph CG2["Consumer Group: analytics (2 consumers)"]
        C4["Consumer A<br/>← Part 0 + 1"]
        C5["Consumer B<br/>← Partition 2"]
    end

    HASH["hash(key) % 3<br/>picks exactly one partition<br/>for each record"]
    P1 & P2 & P3 --> HASH
    HASH -->|"orders 1, 4, 7"| PART0
    HASH -->|"orders 2, 5"| PART1
    HASH -->|"orders 3, 6"| PART2
    PART0 --> C1
    PART1 --> C2
    PART2 --> C3
    PART0 & PART1 --> C4
    PART2 --> C5

    style PRODUCERS fill:#dce8fb,color:#000
    style KAFKA fill:#fef3dc,color:#000
    style CG1 fill:#fce8f3,color:#000
    style CG2 fill:#e8f8f0,color:#000
```

**Caption:** Kafka topics are split into partitions, and each record goes to exactly one of them. Each partition is an ordered, immutable log. Multiple independent consumer groups can read the same topic at their own pace — Kafka retains messages for a configurable retention period (e.g., 7 days), so replaying from any offset is free.

**Key Kafka concepts:**

| Concept | Description |
|---------|-------------|
| **Topic** | A named, ordered stream of records (like a database table) |
| **Partition** | A topic's log is split into N partitions for parallelism; each partition is fully ordered |
| **Offset** | A monotonically increasing integer identifying each record's position within a partition |
| **Consumer Group** | A set of consumers that jointly consume a topic; each partition assigned to exactly one consumer in the group |
| **Retention** | Kafka keeps messages for a configured time (e.g., 7 days) — consumers can replay from any point |
| **Replication** | Each partition has a leader + N-1 followers; leader handles reads/writes, followers replicate |

### Diagram 2 — Windowing: Grouping the Infinite Stream

Since streams never end, we slice time into windows to compute aggregations.

```mermaid
flowchart LR
    subgraph EVENTS["Event Stream (time flows right →)"]
        direction LR
        E1["e1<br/>t=1"] --- E2["e2<br/>t=2"] --- E3["e3<br/>t=4"] --- E4["e4<br/>t=5"] --- E5["e5<br/>t=8"] --- E6["e6<br/>t=9"] --- E7["e7<br/>t=12"] --- E8["e8<br/>t=13"]
    end

    subgraph TUMBLING["Tumbling Windows (size=5, no overlap)"]
        TW1["Window 1<br/>t=0–5<br/>e1,e2,e3"]
        TW2["Window 2<br/>t=5–10<br/>e4,e5,e6"]
        TW3["Window 3<br/>t=10–15<br/>e7,e8"]
    end

    subgraph SLIDING["Sliding Windows (size=6, slide=3)"]
        SW1["Window A<br/>t=0–6<br/>e1,e2,e3,e4"]
        SW2["Window B<br/>t=3–9<br/>e3,e4,e5"]
        SW3["Window C<br/>t=6–12<br/>e5,e6"]
    end

    subgraph SESSION["Session Windows (gap=3)"]
        SEW1["Session 1<br/>t=1–5<br/>e1,e2,e3,e4"]
        SEW2["Session 2<br/>t=8–9<br/>e5,e6"]
        SEW3["Session 3<br/>t=12–13<br/>e7,e8"]
    end

    EVENTS --> TUMBLING
    EVENTS --> SLIDING
    EVENTS --> SESSION

    style EVENTS fill:#dce8fb,color:#000
    style TUMBLING fill:#fef3dc,color:#000
    style SLIDING fill:#fce8f3,color:#000
    style SESSION fill:#e8f8f0,color:#000
```

**Caption:** Three window types. Tumbling windows are non-overlapping buckets (hourly reports). Sliding windows overlap — every 3 s, compute the last 6 s (smoothing metrics). Session windows close when activity stops for a configurable gap (user session analytics).

### Late Data & Watermarks

Events arrive out of order. A watermark is the processor's estimate of the current event time: "I believe all events before time T have now arrived." Events arriving after the watermark is past their window are **late data**.

Strategies for late data:
- **Ignore it** (simplest — acceptable if <0.1% of events)
- **Reopen the window** for late events within a grace period
- **Side-output** late events to a separate stream for manual reconciliation

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: When Is a Time Window Complete?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-07-Big-Data-and-Specialized/02-Stream-Processing/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Events in order.** How many events happen in every 5 seconds? Each event carries the second in which it happened. The processor puts it into the window for that time.

1. **Three events for window 1.** They happened at seconds 1, 2 and 4, so all three belong to window 1.
2. **The watermark follows.** The watermark is a guess: everything older has probably arrived. Here it stays 2 seconds behind the newest event, so 4 − 2 = 2.
3. **An event for window 2.** e4 goes into window 2. The watermark is now at 3. That is before 5, the end of window 1, so window 1 stays open.
4. **The watermark passes the end.** e5 moves the watermark to 6. It has passed 5, so window 1 closes and its result goes out: 3 events.

*A batch job does not need a watermark. Why does a stream?* A batch job reads a finished set of data, and at the end it has seen all of it. A stream has no end. The processor can never be sure that nothing older is on its way, so it needs a rule for when to stop waiting.

**By the processor’s clock.** How many events happen in every 5 seconds? In this simpler design, the processor only looks at its own clock.

1. **Two events arrive without delay.** e1 and e2 arrive in the same second in which they happened. Both go into window 1.
2. **e3 cannot be sent.** e3 happens at second 4, but the phone is in a tunnel. It keeps the event until it has a connection again.
3. **Window 1 closes on time.** The clock shows 5, so window 1 is over. It reports 2 events.
4. **e3 arrives.** e3 is counted in window 2, although it happened in window 1. Now window 1 has one too few and window 2 one too many.

*No event was lost and nothing crashed. Why is this design still dangerous?* The numbers are wrong, and nothing shows it. They depend on how fast the network was, not on what really happened. And if you replay the same events later, all of them arrive at another time, and you get yet another result.

**A small delay.** Each event goes into the window in which it happened. A window closes when the watermark, which stays 2 seconds behind the newest event, reaches its end. e3, from second 4, is delayed.

1. **Two events arrive.** e1 and e2 go into window 1. The newest event is from second 2, so the watermark is at 0.
2. **e4 overtakes e3.** e4 arrives before e3, although it happened later. The watermark moves to 3.
3. **e3 is still in time.** Window 1 is still open and takes e3. An older event does not move the watermark back, so it stays at 3.
4. **Window 1 closes, complete.** e5 moves the watermark to 6, and window 1 closes with 3 events. This is correct, in spite of the delay.

*What does the correct number cost?* Time. Window 1 ended at second 5, but its result only came with an event from second 8. The further the watermark stays behind, the more delayed events are still counted, and the longer everybody waits for every result.

**A long delay.** Each event goes into the window in which it happened. A window closes when the watermark, which stays 2 seconds behind the newest event, reaches its end. e3, from second 4, is still missing.

1. **e5 arrives first.** e5 moves the watermark to 6. Window 1 closes and reports the 2 events it has.
2. **e3 comes too late.** The processor does not hide the problem. It puts e3 into a separate output for late events.
3. **The result is corrected later.** Somebody checks the late events and corrects the total from 2 to 3. Other systems ignore late events, or reopen the window for a while.

*Why not let the watermark stay 60 seconds behind, so that e3 would be counted?* Then every result would come about a minute later, also when nothing is delayed. For fraud detection that is far too slow. So one picks a delay that catches nearly all events, and decides what happens with the rest.

</details>

<!-- flow:end -->

---

## 🔧 Types / Variations / Strategies

### Stream Processing Frameworks

| Framework | Model | State | Exactly-Once | Sweet Spot |
|-----------|-------|-------|-------------|------------|
| **Apache Kafka Streams** | Stream-stream joins, windowing | RocksDB local state | Yes (transactional) | Microservices, simple topologies |
| **Apache Flink** | Stateful stream processing | Distributed snapshots (Chandy-Lamport) | Yes | Complex CEP, low-latency, large state |
| **Spark Structured Streaming** | Micro-batch (default) or continuous | Checkpoints | Yes | Teams already using Spark; near-real-time |
| **Google Dataflow** | Apache Beam runtime | Managed | Yes | GCP-native, fully managed |
| **Amazon Kinesis** | Managed Kafka-like | DynamoDB checkpoints | At-least-once | AWS-native, simple pipelines |

### Lambda vs. Kappa Architecture

These are two competing philosophies for combining batch and stream processing:

```mermaid
flowchart TD
    subgraph LAMBDA["Lambda Architecture"]
        LS["Raw Events"] --> LB["Batch Layer<br/>(Hadoop/Spark — accurate, slow)"] & LSP["Speed Layer<br/>(Kafka Streams — fast, approximate)"]
        LB --> LBV["Batch View<br/>(hours latency)"]
        LSP --> LSV["Real-Time View<br/>(seconds latency)"]
        LBV & LSV --> LMV["Serving Layer<br/>(merge batch + real-time views)"]
    end

    subgraph KAPPA["Kappa Architecture"]
        KS["Raw Events"] --> KK["Kafka<br/>(source of truth — retain forever)"]
        KK --> KSP["Stream Processor<br/>(single codebase — Flink/Kafka Streams)"]
        KSP --> KV["Serving Store<br/>(replayable if logic changes)"]
    end

    style LAMBDA fill:#fef3dc,color:#000
    style KAPPA fill:#e8f8f0,color:#000
```

*Caption: Lambda keeps two pipelines, an accurate batch one and a fast streaming one, and merges their results, while Kappa keeps a single streaming pipeline and replays the log when the logic changes.*

| Architecture | Pros | Cons |
|-------------|------|------|
| **Lambda** | Accurate batch view corrects stream approximations | Two codebases (batch + stream) → maintenance nightmare |
| **Kappa** | Single codebase; replay Kafka to recompute | Requires Kafka to retain all data forever; harder for complex batch logic |

**Industry trend:** Kappa is winning. Maintaining two codebases is too costly. Systems like Flink and Kafka Streams are accurate enough that the batch correction layer is rarely needed.

### Exactly-Once in Streams

Getting exactly-once semantics in streams is hard. Three delivery guarantees:

| Guarantee | How | Risk |
|-----------|-----|------|
| **At-most-once** | Fire and forget | Drop events on failure |
| **At-least-once** | Retry until ACK | Duplicates (need idempotent consumers) |
| **Exactly-once** | Distributed transactions + idempotent producers | Higher latency, more complex |

Kafka achieves exactly-once with: **idempotent producers** (sequence numbers deduplicate retries) + **transactional API** (atomic write across partitions) + **consumer offsets committed inside the same transaction**.

See also: [Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)

---

## 🏢 Real-World Examples

### LinkedIn — Where Kafka Was Born
LinkedIn built Kafka in 2010 to handle their activity streams (page views, likes, messages) — **1.4 trillion messages per day** at peak. The key insight: treat the log as the source of truth. Open-sourced in 2011, it's now the de facto standard for streaming infrastructure. LinkedIn uses Kafka as the backbone connecting 1,000+ microservices.

### Uber — Real-Time Surge Pricing
Uber's **uReplicator** (a Kafka mirroring system) replicates streams across data centers. Flink jobs process GPS location events from millions of drivers to compute supply and demand in each H3 hexagon every few seconds — feeding the surge pricing model. The pipeline has to react within seconds, because a stale surge multiplier is worse than none.

### Netflix Keystone
Netflix's **Keystone** platform processes **2 trillion+ events per day** — playback quality, A/B test signals, error logs. It uses Kafka as the backbone and Flink for stateful processing. A key use case: if video quality drops for >1% of streams in a region within a 30-second window, Keystone triggers an automatic alert to the CDN operations team within seconds.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Low latency — react to events in milliseconds | More complex than batch — state management, watermarks, late data |
| Handles unbounded data naturally | Exactly-once is hard; at-least-once is default in many systems |
| Scales horizontally (add partitions/consumers) | Debugging stateful streaming jobs is difficult |
| Kafka retains data — replay is free | Operational cost: Kafka clusters need tuning (retention, replication) |
| Single pipeline can serve multiple consumers | Out-of-order events require careful watermark tuning |

---

## ✅ When to Use / ❌ When NOT to Use

**Use stream processing when:**
- Latency requirements are seconds or less (fraud, alerting, real-time dashboards)
- Data is naturally unbounded (user activity, IoT sensors, logs)
- You need to react to events, not just analyze them
- Multiple downstream systems consume the same event stream

**Do NOT use stream processing when:**
- Results can be hours stale — batch is simpler and cheaper
- You need complex multi-table historical joins across terabytes (use a data warehouse)
- Your team doesn't have expertise to operate Kafka + Flink — operational overhead is real
- The problem is fundamentally bounded (backfill, report generation)

---

## ⚠️ Common Pitfalls

1. **Ignoring event time vs. processing time.** Computing a 1-hour window on processing time instead of event time produces wrong results when events arrive late. Always use event time + watermarks.
2. **Unbounded state growth.** Storing state per user forever — RAM exhaustion. Fix: use time-to-live (TTL) on state, evict stale sessions.
3. **Kafka partition hotspots.** Choosing a poor partition key (e.g., `user_id` but one user generates 90% of events) creates one hot partition. Fix: composite key or random salting.
4. **Not handling consumer group rebalancing.** When a consumer crashes and rejoins, Kafka triggers a rebalance — all consumers pause. Fix: use incremental cooperative rebalancing (Kafka 2.4+).
5. **Conflating stream and table.** A Kafka topic is a stream; a state store (RocksDB in Kafka Streams) is a table. Confusion between the two leads to architectural mistakes.
6. **Undersizing Kafka retention.** If retention is too short and a consumer falls behind, it misses messages. Default 7-day retention is often insufficient for disaster recovery replays.

---

## 🎤 Interview Tips

- **"Explain Kafka's architecture."** Cover: topics → partitions → offsets. Consumer groups: each partition → exactly one consumer. Replication: leader/follower per partition. Retention: consumers can replay.
- **"What are windowing strategies?"** Tumbling (non-overlapping, e.g., hourly reports), sliding (overlapping, e.g., 5-min window every 1 min), session (activity-based).
- **"How does Kafka ensure exactly-once?"** Idempotent producers (sequence IDs) + transactional API (atomic offset commit + output write).
- **"Lambda vs. Kappa?"** Lambda: two codebases (batch accuracy + stream speed). Kappa: one codebase, stream is source of truth, replay Kafka for reprocessing. Kappa is now preferred.
- **"What's a watermark?"** The processor's assertion: "all events before time T have arrived." Events after the watermark for their window = late data.
- **Real numbers:** Kafka sustains ~1 GB/s write throughput per broker; typical production clusters handle billions of messages/day; Flink achieves sub-100 ms end-to-end latency.

---

## 📝 TL;DR

- **Stream processing** handles unbounded, continuously arriving data with low latency.
- **Kafka** is the backbone: immutable partitioned log, consumer groups, offset-based replay, 7-day retention.
- **Windowing** (tumbling/sliding/session) groups infinite streams into finite buckets for aggregations.
- **Watermarks** handle out-of-order events by estimating when a time window is "complete."
- **Exactly-once** requires idempotent producers + transactional commits.
- **Flink** is the leading stateful stream processor; **Kafka Streams** is simpler for microservices.
- **Lambda** (batch + stream) vs **Kappa** (stream only) — Kappa is winning.

---

## 🧪 Test Yourself

1. A sensor sends GPS coordinates every second. You want the average speed in each 1-minute window. What window type do you use, and why?
2. An event has `event_time=14:59:58` but arrives at your Flink job at `15:00:05` — 5 seconds after the 15:00:00 window closed. How do you handle this?
3. Your Kafka topic has 12 partitions. You have a consumer group with 15 consumers. How many consumers are actually doing work? Why?
4. Describe the difference between "at-least-once" and "exactly-once" in Kafka. What mechanisms enable exactly-once?
5. You're computing a rolling count of unique users in the last 5 minutes, updating every 30 seconds. What window type is this? What's the challenge with "unique users"?
6. Why would you choose Kappa over Lambda architecture? What trade-off does Kappa accept?

---

## 📚 Further Reading

- [Kafka: The Definitive Guide](https://www.confluent.io/resources/kafka-the-definitive-guide/) — Free from Confluent
- [Apache Flink Documentation](https://nightlies.apache.org/flink/flink-docs-stable/) — Especially the "Stateful Stream Processing" section
- [Questioning the Lambda Architecture](https://www.oreilly.com/radar/questioning-the-lambda-architecture/) — Jay Kreps (Kafka creator) on why Kappa is better
- [Designing Data-Intensive Applications](https://dataintensive.net/) — Chapter 11 (Stream Processing) by Martin Kleppmann
- Related: [Bonus 19 — Distributed Message Queue](../../Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md)
- Related: [Bonus 20 — Ad Click Aggregator](../../Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [Batch Processing](../01-Batch-Processing/README.md) · 🏠 [Level 7 — Big Data & Specialized Systems](../README.md) · ➡️ **Next:** [Data Warehouses & Lakes](../03-Data-Warehouses-and-Lakes/README.md)

🧩 **See it applied in:** [06 · Twitter/X News Feed](../../Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md) · [21 · Distributed Job Scheduler](../../Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md) · [22 · Google Search](../../Bonus-Real-World-Architectures/22-Google-Search/README.md) · [23 · Distributed Counter & Analytics](../../Bonus-Real-World-Architectures/23-Distributed-Counter-Analytics/README.md) · [25 · Live Streaming (Twitch / YouTube Live)](../../Bonus-Real-World-Architectures/25-Live-Streaming/README.md) · [32 · Gmail-Style Email Service](../../Bonus-Real-World-Architectures/32-Email-Service/README.md) · [34 · Distributed Logging & Monitoring](../../Bonus-Real-World-Architectures/34-Distributed-Logging-Monitoring/README.md) · [40 · A/B Testing (Experimentation) Platform](../../Bonus-Real-World-Architectures/40-Experimentation-Platform/README.md) · …and 1 more in the [designs index](../../Bonus-Real-World-Architectures/README.md)

<!-- nav:end -->
