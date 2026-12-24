# Design Ad Click Aggregator

> A real-time system that ingests billions of ad click events per day, deduplicates them accurately (it's money!), and surfaces per-minute click counts to advertisers within seconds.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md) ·
[Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) ·
[Distributed Message Queue](../19-Distributed-Message-Queue/README.md)

---

## 1. 🎯 Problem & Scope

Ad click counting is deceptively simple ("just count clicks") but is one of the most financially critical data pipelines in tech. Google and Meta's revenue depends on it. A 1% overcount means advertisers overpay by millions. A crash means refunds and contract violations.

The three hard problems:
1. **Volume** — billions of clicks/day arrive in bursty spikes (a viral post triggers a celebrity-ad click storm).
2. **Accuracy** — click deduplication (bots, double-clicks, page refreshes all generate duplicate events).
3. **Latency** — advertisers want to see spend and click counts within seconds, not hours.

**In scope:** click ingestion, deduplication/fraud filtering, windowed aggregation (per minute/hour/day), real-time query API, batch reconciliation (lambda architecture).

**Out of scope:** ad serving/ranking, bid management, view-through attribution, offline ML training pipelines.

---

## 2. 📋 Requirements

### Functional
- Ingest click events: `{clickId, adId, userId, timestamp, ipAddress, userAgent}`
- Deduplicate: same user clicking same ad within the same clock minute = 1 billable click
- Aggregate click counts per `(adId, minute)` window
- Query API: "How many clicks did ad X get in the last 5 minutes?"
- Dashboard: real-time chart (≤ 5 s latency from click to visible count)
- Nightly batch reconciliation to correct any real-time inaccuracies
- Fraud filtering: filter bot clicks before billing

### Non-Functional
- **10 B clicks/day** → ~115 000 clicks/s average; **~460 000 clicks/s** peak (4× average, viral event)
- End-to-end latency from click to aggregated count visible: **< 5 s** [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md)
- Aggregation accuracy: **< 0.1% error** vs. batch ground truth
- Exactly-once counting — no double-billing
- Query API p99: **< 100 ms**
- 99.99% availability for ingestion; 99.9% for query

---

## 3. 🧮 Capacity Estimation

**Click ingestion**
- 10 B clicks/day ÷ 86 400 s = **115 000 clicks/s** average
- Peak (Super Bowl ad): 4× → **460 000 clicks/s**
- Each click event: 200 bytes → **23 MB/s** average, **92 MB/s** peak

**Kafka sizing**
- 92 MB/s × 3× replication = **276 MB/s** Kafka write throughput
- At 200 MB/s/broker → **2 Kafka brokers** minimum; use 6 for headroom
- 10 B events × 200 bytes × 7-day retention = **14 TB** Kafka storage

**Deduplication window**
- Dedup key = `hash(adId + userId + floor(timestamp / 60s))`
- Active dedup keys: 115 000 clicks/s × 60 s window × 10% unique = ~690 000 keys
- Each key: 32 bytes → **~22 MB** for dedup [bloom filter](../../Level-07-Big-Data-and-Specialized/06-Probabilistic-Data-Structures/README.md) — fits in Flink operator state

**Aggregation output**
- 100 000 active ads × 1 440 minutes/day = **144 M rows/day** in time-series store
- Each row: 64 bytes → **9.2 GB/day** — trivial for ClickHouse/Druid

**Nightly batch**
- 10 B rows × 200 bytes = 2 TB raw; Parquet compressed ≈ **200 GB** → S3

---

## 4. 🔌 API Design

```http
# Click event ingestion (fire-and-forget from ad SDK)
POST /v1/clicks
Body: {
  "clickId": "c_abc123",
  "adId": "ad_456",
  "userId": "u_789",        // hashed/anonymized for privacy
  "timestamp": 1722470400,
  "ipAddress": "203.0.113.1",
  "userAgent": "Mozilla/5.0 ...",
  "pageUrl": "https://example.com/article"
}
→ 202 Accepted   (async — no sync processing)

# Query: click counts for an ad
GET /v1/ads/{adId}/clicks?start=2025-08-01T10:00:00Z&end=2025-08-01T11:00:00Z&granularity=minute
→ 200 {
    "adId": "ad_456",
    "granularity": "minute",
    "data": [
      { "window": "2025-08-01T10:00:00Z", "clicks": 1423 },
      { "window": "2025-08-01T10:01:00Z", "clicks": 1891 },
      ...
    ]
  }

# Real-time: last N minutes (served from cache)
GET /v1/ads/{adId}/clicks/realtime?minutes=5
→ 200 { "clicks": 8234, "updatedAt": "2025-08-01T10:05:02Z" }

# Budget alert threshold
PUT /v1/ads/{adId}/alert
Body: { "clickThreshold": 10000, "windowMinutes": 60 }
→ 200 OK
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    CLICK_EVENT {
        string clickId PK
        string adId
        string userId
        timestamp clickTime
        string ipAddress
        string userAgent
        bool isDeduplicated
        bool isFraud
    }
    CLICK_AGGREGATE {
        string adId PK
        timestamp windowStart PK
        string granularity PK
        bigint clickCount
        bigint fraudClickCount
        timestamp lastUpdatedAt
    }
    DEDUP_WINDOW {
        string dedupKey PK
        timestamp expiresAt
    }
    AD {
        string adId PK
        string advertiserId
        string campaignId
        decimal dailyBudget
        enum status
    }
    RECONCILIATION_RUN {
        uuid runId PK
        date runDate
        bigint totalClicksStream
        bigint totalClicksBatch
        decimal discrepancyPct
        enum status
    }

    CLICK_EVENT }o--|| AD : "for"
    CLICK_AGGREGATE }o--|| AD : "summarizes"
    RECONCILIATION_RUN ||--o{ CLICK_AGGREGATE : "validates"
```

*Caption: Notice aggregates are keyed by ad, window start, and granularity, and each reconciliation run validates those aggregates against the batch ground truth.*

**Storage choices:**
- **Kafka** — raw click event stream (7-day retention); source of truth for replay
- **Apache Flink** — stateful stream processor; keeps the dedup state (Bloom filter per 1-minute window + exact clickId set) and the windowed aggregates
- **ClickHouse** — columnar OLAP store for aggregated counts; sub-100ms analytical queries
- **Redis (aggregation cache)** — latest 1-hour aggregates cached for low-latency API
- **S3 + Parquet** — raw click events for nightly batch reconciliation (Spark job)

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Browsers(["🌐 Ad SDKs<br/>in Browsers / Apps"])
    LB["Load Balancer<br/>(anycast, geo-routed)"]
    IS["Ingestion Service<br/>(stateless, ×100 nodes)"]
    Kafka["📨 Kafka Cluster<br/>Topic: raw-clicks<br/>100 partitions<br/>(keyed by adId)"]
    Flink["⚡ Apache Flink<br/>Stream Processor<br/>1. Dedup filter<br/>2. Fraud filter<br/>3. Windowed aggregation<br/>4. Exactly-once sink"]
    CH["🏛️ ClickHouse<br/>click_aggregates table<br/>(OLAP, columnar)"]
    Redis["⚡ Redis<br/>Realtime agg cache"]
    QueryAPI["Query API<br/>Service"]
    Alert["Alert<br/>Service"]
    S3[("☁️ S3<br/>raw-clicks/year=.../month=.../")]
    Spark["🔥 Spark Batch<br/>(nightly reconciliation)"]
    Dashboard(["📊 Advertiser<br/>Dashboard"])

    Browsers -->|"POST /v1/clicks<br/>fire-and-forget"| LB
    LB --> IS
    IS -->|"produce to partition<br/>= hash(adId)"| Kafka
    IS -->|"async copy"| S3
    Kafka --> Flink
    Flink -->|"clean aggregates<br/>exactly-once"| CH
    Flink -->|"live counts<br/>(last 5 min)"| Redis
    Flink -->|"budget alerts"| Alert
    CH --> QueryAPI
    Redis --> QueryAPI
    S3 --> Spark
    Spark -->|"corrected aggregates<br/>(T+1 day)"| CH
    QueryAPI --> Dashboard

    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef svc fill:#dcfce7,stroke:#86efac,color:#000
    classDef infra fill:#fef9c3,stroke:#fde047,color:#000
    classDef ext fill:#f3e8ff,stroke:#c084fc,color:#000

    class CH,Redis,S3 store
    class IS,Flink,Spark,QueryAPI,Alert svc
    class LB,Kafka infra
    class Browsers,Dashboard ext
```

*Caption: Notice ingestion forks every click to Kafka for the real-time Flink path and to S3 for the nightly Spark path that later corrects ClickHouse.*

**Walk-through (click event, hot ad):**
1. Browser SDK fires `POST /v1/clicks` immediately on click; `202 Accepted` in < 5 ms (no sync processing).
2. Ingestion Service writes to Kafka partition `hash(adId) % 100` — all clicks for the same ad go to the same partition (preserves order, simplifies dedup).
3. Flink consumer group reads from Kafka. For each event:
   a. **Dedup filter**: check Flink operator state (bloom filter keyed by `hash(adId+userId+minuteBucket)`). If seen → discard. Else → mark and pass through.
   b. **Fraud filter**: rule-based checks (IP rate limit, user-agent blacklist, click velocity). ML model score (async, < 1 ms via embedded model).
   c. **Windowed aggregator**: tumbling 1-minute window, keyed by `adId`. Accumulate count.
4. While a window is open, Flink updates the 5-minute rolling count in Redis every few seconds, which keeps the dashboard within its 5 s target. At window close (every 60 s) it writes the final aggregate to ClickHouse.
5. Query API serves dashboard from Redis (< 1 ms) for real-time views; from ClickHouse for historical queries.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: From a Click to a Number You Can Bill

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A normal click.** At 10:00:40 a user clicks the ad ad_456. In this minute the ad already has 41 clicks. Follow the click until it is part of the count.

1. **The browser is done at once.** The Ingestion Service only takes the click in and answers in a few milliseconds. The counting comes later.
2. **Into the log.** The click goes into Kafka. There it is safe, even if the counting is slow or has to start again.
3. **Two checks.** Now the stream processor Flink takes over, in three stages. Has this user clicked this ad in this minute before? Does the click look like a bot?
4. **It counts.** Both answers are no. The third stage counts all clicks of ad_456 from 10:00 to 10:01, and this one makes it 42.
5. **The minute is over.** Only one row is written: ad_456, 10:00, 42 clicks. Then the window for the next minute starts at 0.

*Why does the browser get its answer before the click is counted?* A web page must not wait for filters and databases. And clicks come in bursts, up to 460,000 per second at the peak. Kafka takes them in at this speed, and the stages behind it work through them as fast as they can.

**Repeated clicks.** A user double-clicks the ad, which makes two clicks: c_1 and c_2. A network error makes the app send c_1 once more. So far this minute has 41 clicks.

1. **The first click counts.** c_1 is new. The dedup filter remembers its ID, and also the user, the ad and the minute.
2. **The double click does not.** An advertiser pays for one click per user, ad and minute. So c_2 is dropped, and the count stays at 42.
3. **The repeated message.** The filter knows this ID already and drops the message. So the app can send the same message again without causing a second charge.
4. **A minute later.** At 10:01 the same user clicks the ad again. It is a new minute, so this click counts, even if only a few seconds have passed.

*Why does the filter need both checks, the ID and the user with ad and minute?* The ID finds one message that was sent twice, even if the copy comes a few minutes late, and this check is exact. But in a double click every click has an ID of its own. The ID alone would let both pass, so user, ad and minute are needed too.

**A bot attack.** A program sends 1,000 clicks from one IP address, each with another user ID. The dedup filter drops clicks with the same user, ad and minute. So far this minute has 42 clicks.

1. **Every click looks new.** The dedup filter finds no repeat, because each click has another user ID. All 1,000 pass.
2. **Too many from one address.** The fraud filter counts clicks per IP address. In this example it allows 5 per minute, so the other 995 are dropped.
3. **Not perfect, but close.** The minute ends with 47 clicks, and 5 of them came from the bot. The filter let these pass, because at first nothing looked wrong.

*Why not block an IP address after its first click?* Many real people can share one address, for example in an office or on a mobile network. A limit that is too strict throws away valid clicks. So the filter combines several signs: the clicks per address, the browser name and the score of a small ML model.

**One click too few.** 43 different users click the ad in one minute. Kafka has all 43 clicks, and the storage S3 has a copy of them. The fraud filter is left out here.

1. **One click is dropped by mistake.** The dedup filter is a Bloom filter: small and fast, but it takes about 1 in 1,000 new clicks for a repeat. Here it drops one.
2. **The quick number.** The row says 42. For a chart on a dashboard this is good enough.
3. **Spark counts again.** At night Spark reads the raw clicks of the whole day. It looks for repeats by exact comparison, without a Bloom filter, and finds 43 clicks.
4. **The exact number replaces it.** Spark overwrites the row. The bill for the advertiser is based on its numbers, not on the quick ones.

*Why is there a quick count at all, if the exact one follows at night?* Advertisers want to see during the day how an ad does, and they want an alert when the budget runs out. The quick count is there long before the night. The bill can wait until the next day, but it has to be right. Two paths serve both needs.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Exactly-Once Counting — No Double-Billing

The stream processor may crash and restart, replaying events from the last Kafka checkpoint. Without exactly-once semantics, reprocessed events would double-count clicks — an overcharge to advertisers.

**Flink's exactly-once mechanism:**
- Flink periodically **checkpoints** its operator state (dedup bloom filter, aggregation accumulators) to S3.
- Checkpoint is triggered by injecting a **barrier** into the stream at every source (Kafka-reading) task.
- When all operators have seen the barrier → checkpoint is complete → Flink commits Kafka offsets.
- On recovery: restore state from last checkpoint; re-read Kafka from the checkpointed offset (at-least-once re-delivery). But since aggregation state is also restored to the same point, re-read events are applied to that state exactly once.
- Output to ClickHouse is made **idempotent** rather than transactional (ClickHouse has no general-purpose multi-statement transactions): each window's result is keyed by `(adId, windowStart)` in a ReplacingMergeTree table, and every insert batch carries a deduplication token derived from the checkpoint ID. A batch replayed after recovery is ignored or overwrites the same row instead of double-counting. (Sinks that do support transactions, such as Kafka, use Flink's [two-phase commit](../../Level-04-Distributed-Systems/04-Distributed-Transactions/README.md) instead.)

```mermaid
sequenceDiagram
    participant K as Kafka
    participant F as Flink
    participant S3 as Checkpoint Store
    participant CH as ClickHouse

    K->>F: events offset 1000–1999
    F->>F: process, accumulate state
    K->>F: BARRIER (checkpoint N)
    F->>S3: snapshot state (offsets, agg accumulators, bloom filter)
    S3-->>F: snapshot confirmed
    F->>CH: INSERT window aggregates (dedup token = checkpoint N)
    Note over F: crash & restart
    F->>S3: restore state from checkpoint N
    F->>K: seek to offset 2000 (checkpointed offset, re-read)
    F->>F: replayed events applied once to restored state
    F->>CH: a re-sent batch carries the same token and is ignored
    Note over F: no double-count in output
```

*Caption: After a crash Flink rewinds both its state and its Kafka position to the same checkpoint, so replayed events are counted once, and the deduplication token stops a repeated insert from landing twice.*

See [Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) for the general pattern.

### 7.2 Click Deduplication

A user who double-clicks, refreshes, or has a buggy SDK fires multiple `clickId`s for what should be one billable event. Bots fire thousands.

**Deduplication key:** `SHA256(adId + userId + floor(timestamp / 60))` — same user, same ad, same minute = same key.

**Bloom filter for efficiency:**
- A Bloom filter says "definitely not seen" or "probably seen" — no false negatives, some false positives.
- Size: for 1 M dedup keys/minute and 0.1% false positive rate → **~1.8 MB** (≈14.4 bits per key) per 1-minute window.
- The minute bucket is part of the key, so a duplicate can only match inside its own minute. Flink keeps the filters for the current and the two previous minutes so that late-arriving events are still checked against the filter for the minute they belong to.
- On minute rollover: discard oldest, create fresh filter.

**clickId dedup (exact):** For the exact same `clickId` (e.g., SDK retried the POST), maintain an exact set in Flink's RocksDB-backed state store with 5-minute TTL. Bloom filter handles approximate semantic dedup; exact clickId set handles protocol-level dedup.

```mermaid
flowchart LR
    E["Click Event"] --> C1{"clickId in<br/>exact set?"}
    C1 -->|Yes| DROP1["DROP<br/>(duplicate POST)"]
    C1 -->|No| C2{"dedupKey in<br/>bloom filter?"}
    C2 -->|Yes| DROP2["DROP<br/>(semantic duplicate)"]
    C2 -->|No| ADD["Add to exact set<br/>+ bloom filter<br/>→ COUNT as billable"]

    classDef drop fill:#fecaca,stroke:#f87171,color:#000
    classDef pass fill:#dcfce7,stroke:#86efac,color:#000
    classDef check fill:#fef9c3,stroke:#fde047,color:#000
    class DROP1,DROP2 drop
    class ADD pass
    class C1,C2 check
```

*Caption: Two filters in a row: an exact set catches the same click sent twice, and a Bloom filter catches the same user clicking the same ad again within the minute.*

### 7.3 Hot Partition / Celebrity Ad Problem

A celebrity posts a sponsored story. 1 million people click in 60 seconds. All clicks route to the same Kafka partition (`hash(adId) % 100` = partition 47). Partition 47's consumer is overwhelmed.

**Mitigations:**

1. **Partition key salting:** for hot ads, append a random suffix to the partition key: `hash(adId + random(0,9))` → 10× parallelism. The Flink aggregation layer reduces across all 10 sub-partitions at window close.

2. **Dynamic repartitioning:** Ingestion Service detects hot ads (> threshold clicks/s) and switches to salted key at runtime. A separate Kafka topic `hot-ads-repartitioned` receives their events.

3. **Flink operator chaining:** the aggregation operator is co-located with the dedup operator on the same task slot for hot ad partitions, eliminating network shuffle.

```mermaid
flowchart LR
    Ad["Hot Ad: ad_456<br/>(1M clicks/min)"]
    Ad -->|"salt=0"| P0["Kafka Partition 47-0"]
    Ad -->|"salt=1"| P1["Kafka Partition 47-1"]
    Ad -->|"..."| Px["..."]
    Ad -->|"salt=9"| P9["Kafka Partition 47-9"]
    P0 --> FA["Flink Subtask 1<br/>partial count: 100K"]
    P1 --> FB["Flink Subtask 2<br/>partial count: 98K"]
    P9 --> FJ["Flink Subtask 10<br/>partial count: 102K"]
    FA --> Merge["Merge Aggregator<br/>total = 1M"]
    FB --> Merge
    FJ --> Merge

    classDef part fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef flink fill:#dcfce7,stroke:#86efac,color:#000
    class P0,P1,Px,P9 part
    class FA,FB,FJ,Merge flink
```

*Caption: Notice salting spreads one hot ad across ten partitions, each Flink subtask keeps a partial count, and a merge step sums them at window close.*

### 7.4 Lambda Architecture — Real-Time + Batch Reconciliation

Real-time stream processing is fast but can have subtle bugs: a Flink operator state corruption, a network glitch that skips Kafka messages, a bloom filter false positive that drops valid clicks. At billing scale, even 0.01% error matters.

**Lambda architecture** runs two parallel pipelines:
- **Speed layer** (Flink): low latency, approximate, used for dashboards and real-time alerts
- **Batch layer** (Spark on S3): runs nightly, processes raw clicks from S3 (written in parallel by Ingestion Service), produces ground-truth aggregates
- **Serving layer** (ClickHouse): serves both; batch results overwrite stream results for historical windows

```mermaid
flowchart TD
    Clicks["Raw Click Events"] --> Kafka["Kafka<br/>(speed layer)"]
    Clicks --> S3["S3 Parquet<br/>(batch layer)"]
    Kafka --> Flink["Flink<br/>Real-time aggregation<br/>(< 5s latency)"]
    S3 --> Spark["Spark Batch<br/>(T+24h, exact)"]
    Flink -->|"real-time counts"| CH["ClickHouse"]
    Spark -->|"corrected counts<br/>(overwrite)"| CH
    CH --> API["Query API"]

    classDef speed fill:#dcfce7,stroke:#86efac,color:#000
    classDef batch fill:#fef9c3,stroke:#fde047,color:#000
    classDef store fill:#dbeafe,stroke:#93c5fd,color:#000
    class Flink speed
    class Spark,S3 batch
    class CH,Kafka store
```

**Reconciliation flow:**
1. Spark reads all clicks for `date=T` from S3.
2. Applies same dedup logic (exact, using full day's clickId set — no bloom filter false positives).
3. Computes exact per-(adId, minute) counts.
4. Compares with Flink stream counts already in ClickHouse.
5. Discrepancy > 0.1% → overwrite with Spark counts; alert on-call.
6. Advertiser invoices generated from **Spark counts** (ground truth), never from stream.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Symptom | Mitigation |
|---|---|---|
| Hot Kafka partition | One consumer thread maxed out | Key salting for hot ads; increase partition count |
| Flink state size | Dedup bloom filter grows unbounded | Rolling 3-window filter; RocksDB-backed state with TTL |
| ClickHouse write throughput | Aggregation inserts back up | Batch inserts; async insert mode; OLAP tuned for bulk writes |
| Redis hot key (ad realtime) | Single key for top ad hammered | Fan out: cache per ad at different TTLs; local L1 in Query API |
| S3 small files | Millions of tiny Parquet files → slow Spark | Ingestor batches by time window; Spark merge job compacts daily |

**Failure modes:**
- **Flink job crash** → restores from last checkpoint (every 60 s); replays Kafka from checkpoint offset; dedup state restored → no double-count.
- **Kafka broker failure** → ISR replication; [leader election](../../Level-04-Distributed-Systems/05-Leader-Election/README.md) promotes an in-sync replica within seconds; producer retries; possible duplicate events during retry → deduplicated by Flink.
- **ClickHouse node failure** → ClickHouse replica serves reads; writes queued; eventual consistency within seconds.
- **S3 unavailable** → Ingestion Service buffers in local disk (bounded); Spark batch delayed; stream aggregates still available.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Partition key | `adId` (with salting for hot ads) | Random (round-robin) | Same-ad events co-located for efficient windowed aggregation |
| Dedup | Bloom filter (approximate) + exact clickId set | Only exact (Redis SET) | Bloom filter scales to billions of events; exact set for protocol dedup |
| Stream processor | Apache Flink | Spark Structured Streaming | Flink has lower latency (true streaming vs. micro-batch); better state management |
| Ground truth | Spark batch on S3 (lambda) | Flink exactly-once only | Batch provides true correctness; Flink exactly-once is complex and hard to audit |
| Time-series store | ClickHouse | Druid, TimescaleDB | ClickHouse: excellent compression, fast aggregation queries, easy ops |

---

## 10. 🌐 How It's Actually Done

**Google Ads** published **Photon** (SIGMOD 2013), which joins ad click and query streams exactly-once across datacenters, and **Mesa** (VLDB 2014), the geo-replicated warehouse that stores ad metrics. On Google Cloud the equivalent pipeline is **Pub/Sub → Dataflow → Bigtable/BigQuery**.

**Meta (Facebook Ads):** Described in "Scuba: Diving into Data at Facebook" — a real-time aggregation store that ingests ~1 M events/s per table. Their counting pipeline uses approximate counting (HyperLogLog for unique users) alongside exact dedup for billing.

**Twitter** (pre-acquisition) published details of their **EventBus** system — a Kafka-like infrastructure that powers their analytics pipeline, including ad click counting for Twitter Ads.

**ClickHouse** is widely used in ad tech for aggregation queries. Companies like Cloudflare, Contentsquare, and many DSPs use it specifically for its exceptional performance on `GROUP BY adId, windowStart` queries — the exact pattern of this system.

**Flink exactly-once** was introduced in Flink 1.4 (2017) with two-phase commit sinks. Production deployments at Alibaba (using Flink for Double 11 Singles' Day at 1 B+ events/s) validate the approach at the highest scales.

---

## 11. 📝 Summary

| Aspect | Decision |
|---|---|
| Ingestion | [Stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md) ingestion → Kafka (partitioned by adId) + S3 (raw for batch) |
| Dedup | Bloom filter (semantic, per minute window) + exact clickId set (protocol dedup) |
| Stream processing | Flink with exactly-once checkpointing + idempotent, deduplicated inserts into ClickHouse |
| Hot ad | Key salting → N parallel Kafka partitions → Flink merge at window close |
| Real-time API | Flink → Redis (≤ 5s lag); ClickHouse for historical queries |
| Ground truth | Nightly Spark batch on S3 Parquet → overwrites stream aggregates in ClickHouse |
| Billing | Always billed from Spark batch counts (exact); stream counts are advisory only |

The decisive architectural choice is the **lambda architecture**: accept that real-time is fast-but-approximate, batch is slow-but-exact, and bill from the exact number. This separates the product requirement (advertisers see near-real-time data) from the financial requirement (they're charged the right amount), letting you optimize each path independently.

---

<!-- nav:start -->

⬅️ **Previous:** [19 · Distributed Message Queue](../19-Distributed-Message-Queue/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [21 · Distributed Job Scheduler](../21-Distributed-Job-Scheduler/README.md)

<!-- nav:end -->
