# Design Distributed Job Scheduler

> A fault-tolerant, horizontally scalable system that executes one-time and recurring (cron) jobs reliably across a worker pool — effectively exactly once, on time, every time.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Distributed Transactions](../../Level-04-Distributed-Systems/04-Distributed-Transactions/README.md) ·
[Leader Election](../../Level-04-Distributed-Systems/05-Leader-Election/README.md) ·
[Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) ·
[Message Queues](../../Level-03-Communication/04-Message-Queues/README.md) ·
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md)

---

## 1. 🎯 Problem & Scope

Every non-trivial system needs scheduled work: send a weekly digest email, charge a subscription at renewal time, purge expired sessions nightly, retry a failed payment in 30 minutes. A distributed job scheduler replaces Unix cron on a single machine with a cluster-wide service that:

- Accepts **one-time** jobs (run at epoch T) and **recurring** jobs (run every cron expression).
- **Guarantees** each job fires **at least once**, and with idempotency guards — effectively **exactly once** from the business perspective.
- Scales to **millions of registered schedules** and **tens of millions of executions/day**.
- Gives operators **visibility**: execution history, logs, retries, alerting on missed jobs.

Real analogues: **Apache Airflow**, **Quartz Scheduler**, **Google Cloud Scheduler**, **Uber Cadence / Temporal**, **Amazon EventBridge Scheduler**.

---

## 2. 📋 Requirements

### Functional
- Register a job: name, cron expression or ISO-8601 timestamp, HTTP callback or worker task type, payload, max retries, timeout.
- Update / delete / pause / resume a job.
- Trigger a job manually.
- Retrieve job history and execution status.
- Support recurring jobs (cron-style, down to 1-minute granularity) and one-time delayed jobs.

### Non-Functional
- **Scale:** 10 million registered jobs, peak 50,000 executions per minute.
- **Timeliness:** fire within ≤15 s of scheduled time ([p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md)): up to one 10 s scan interval plus dispatch.
- **Reliability:** zero missed fires during scheduler node failures; at-least-once delivery.
- **Durability:** job definitions and execution records survive full cluster restarts.
- **Availability:** 99.99 % uptime; no SPOF.
- **[Observability](../../Level-06-Scale-and-Reliability/01-Observability/README.md):** per-job history, alerting on SLA violations.

---

## 3. 🧮 Capacity Estimation

```
Registered jobs:     10,000,000
Avg executions/day:  2 per job  →  20,000,000 executions/day
Peak:                20M / 86,400 s  ≈  231 exec/s avg  →  ~3.6× burst ≈ 50,000 exec/min (bursty)

Schedule scan interval: 10 s buckets
Jobs due per 10 s:  50,000 / 6  ≈  8,333 jobs per tick

Storage — job definitions:
  1 row ≈ 500 B (schedule, payload, metadata)
  10M × 500 B = 5 GB   → fits in a modern DB, well-indexed

Storage — execution history:
  20M rows/day, retain 90 days = 1.8 B rows
  1 row ≈ 200 B  →  1.8 B × 200 B = 360 GB  (partitioned by day, archived to cold storage)

Throughput to workers:
  50,000 exec/min  →  833 exec/s
  Assuming avg job payload 2 KB  →  1.7 MB/s  (trivial for a message broker)
```

---

## 4. 🔌 API Design

```http
# Register a job
POST /v1/jobs
{
  "name": "weekly-digest",
  "schedule": "0 9 * * MON",          // cron expression OR
  "run_at": "2025-09-01T14:00:00Z",   // one-time
  "type": "HTTP_CALLBACK",
  "target": "https://api.example.com/send-digest",
  "payload": { "template": "weekly" },
  "timeout_secs": 30,
  "max_retries": 3,
  "retry_backoff": "EXPONENTIAL"
}
→ 201 { "job_id": "job_9f3a...", "next_run_at": "2025-09-01T09:00:00Z" }

# Retrieve job
GET /v1/jobs/{job_id}
→ 200 { "job_id", "name", "schedule", "status": "ACTIVE", "next_run_at", ... }

# List executions
GET /v1/jobs/{job_id}/executions?limit=50&cursor=<token>
→ 200 { "executions": [ { "execution_id", "status", "started_at", "finished_at", "attempt" } ] }

# Manually trigger
POST /v1/jobs/{job_id}/trigger
→ 202 { "execution_id": "exec_7c2b..." }

# Pause / Resume / Delete
PATCH /v1/jobs/{job_id}   { "action": "PAUSE" | "RESUME" }
DELETE /v1/jobs/{job_id}
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    JOB {
        string  job_id         PK
        string  name
        string  schedule_expr
        string  type
        string  target_url
        jsonb   payload
        int     timeout_secs
        int     max_retries
        string  retry_backoff
        string  status
        datetime next_run_at
        datetime created_at
        datetime updated_at
    }

    EXECUTION {
        string   execution_id  PK
        string   job_id        FK
        int      attempt
        string   status
        datetime scheduled_at
        datetime started_at
        datetime finished_at
        string   worker_id
        text     result_body
        int      http_status
    }

    SCHEDULE_BUCKET {
        int      bucket_epoch  PK
        string   job_id        PK
        bool     claimed
    }

    JOB ||--o{ EXECUTION : "has"
    JOB ||--o{ SCHEDULE_BUCKET : "placed-in"
```

*Caption: Notice each job fans out into pre-materialised schedule-bucket rows with a claimed flag, separate from the execution records that track every attempt.*

**Storage choices:**
- **Job definitions** — PostgreSQL (strong consistency, ACID, rich queries). Indexed on `(status, next_run_at)`.
- **Schedule buckets** — PostgreSQL (same DB, row-level locking for claim).
- **Execution history** — PostgreSQL time-partitioned table (partition by day); offload partitions > 30 days to S3/Parquet for analytics.
- **[Distributed locks](../../Level-04-Distributed-Systems/08-Distributed-Locking/README.md)** — Redis (`SET NX PX`) or ZooKeeper ephemeral nodes.
- **Work queue** — Kafka or SQS (durable, replay-safe).

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Client["Client / API"]:::ext

    subgraph ControlPlane["Control Plane"]
        API["Job API Service<br/>(CRUD, auth)"]:::svc
        DB[("PostgreSQL<br/>jobs + executions")]:::store
    end

    subgraph Scheduler["Scheduler Cluster (leader-elected)"]
        SE1["Scheduler Engine 1<br/>(LEADER)"]:::sched
        SE2["Scheduler Engine 2<br/>(STANDBY)"]:::sched
        ZK["ZooKeeper / etcd<br/>(leader election + locks)"]:::coord
    end

    subgraph Dispatch["Dispatcher"]
        Q["Kafka<br/>job-ready topic"]:::queue
    end

    subgraph Workers["Worker Pool (auto-scaled)"]
        W1["Worker 1"]:::worker
        W2["Worker 2"]:::worker
        Wn["Worker N"]:::worker
    end

    subgraph Observe["Observability"]
        EB["Execution Broker<br/>(result collector)"]:::svc
        AlertMgr["Alert Manager"]:::svc
        Dash["Dashboard / UI"]:::ext
    end

    Client -->|REST| API
    API -->|write| DB
    SE1 -->|poll next_run_at ≤ now| DB
    SE1 -->|publish job_ready| Q
    SE1 <-->|heartbeat + lock| ZK
    SE2 <-->|heartbeat + standby| ZK
    Q -->|consume| W1
    Q -->|consume| W2
    Q -->|consume| Wn
    W1 -->|POST callback / run task| ExtTarget["External Target<br/>(HTTP / Lambda)"]:::ext
    W1 -->|insert execution row, status RUNNING| DB
    W1 -->|report result| EB
    W2 -->|report result| EB
    EB -->|update execution row| DB
    EB -->|SLA check| AlertMgr
    AlertMgr -->|PagerDuty / Slack| Ops["On-call"]:::ext
    Dash -->|read| DB

    classDef svc fill:#d0e8ff,stroke:#5599cc,color:#000
    classDef store fill:#d4f0d4,stroke:#4a9a4a,color:#000
    classDef sched fill:#fff0cc,stroke:#cc9900,color:#000
    classDef queue fill:#f0d4f0,stroke:#9a4a9a,color:#000
    classDef worker fill:#ffd4d4,stroke:#cc4444,color:#000
    classDef coord fill:#ffe8cc,stroke:#cc6600,color:#000
    classDef ext fill:#eeeeee,stroke:#888888,color:#000
```

*Caption: Notice only the leader scheduler polls the database and publishes to Kafka, while a worker writes only the execution row that claims a run and reports its result through the Execution Broker.*

**Walk-through:**
1. **Register** — client POSTs to Job API; row written to PostgreSQL with computed `next_run_at`.
2. **Pre-populate buckets** — the Scheduler Engine (leader only) periodically scans jobs and inserts rows into `schedule_bucket` for the next N minutes (a "look-ahead window").
3. **Tick loop** — every 10 s, the leader scans `schedule_bucket` for `bucket_epoch ≤ now AND claimed = false`, atomically claims rows (UPDATE … WHERE claimed = false RETURNING …) and, in the same transaction, writes one outbox row per job. A relay then publishes each outbox row to the `job-ready` Kafka topic, so a crash between claiming and publishing cannot lose a job.
4. **Worker consumption** — workers pull from Kafka, insert an execution row that claims this run (see §7.2), invoke the target (HTTP callback, Lambda, [gRPC](../../Level-03-Communication/03-gRPC-and-RPC/README.md)), and report the result to the Execution Broker.
5. **Result collection** — Execution Broker updates the execution row; on failure schedules a retry message with exponential backoff.
6. **Leader failover** — if the leader misses its ZooKeeper heartbeat, a standby promotes itself in <30 s; unclaimed bucket rows are picked up on the next tick, and outbox rows that were not published yet are published by the new leader.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: When a Scheduler Crashes

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A job runs on time.** Job 42 is due at 14:00. It has to call a web address, the target.

1. **What is due now?** Every 10 seconds the leader claims the jobs that are due. In the same transaction it puts job 42 into the outbox, a list of what still has to be sent.
2. **Into the queue.** The leader sends job 42 to Kafka and then removes it from the outbox. The leader does not run the job itself.
3. **A worker takes it.** A free worker asks Kafka for work and gets job 42. For Kafka the message stays open until the worker confirms it.
4. **The worker does the job.** First the worker writes a row into the database: job 42 is running. Then it calls the target.
5. **The result is saved.** The worker reports to the execution broker, which saves the result. Only then does the worker confirm the message in Kafka.

*Why does the leader not run the jobs itself?* At peak times 50,000 jobs run per minute, and some of them take long. One machine could not do that, and a slow job would hold up the next look at the clock. The leader only decides what is due. The work is spread over as many workers as needed.

**The leader dies.** Two schedulers are running. Scheduler 1 is the leader. Scheduler 2 is a standby: it does nothing until it is needed. ZooKeeper keeps track of who is the leader.

1. **The leader claims job 42.** Job 42 is now marked as claimed. In the same transaction it goes into the outbox, the list of what still has to be sent.
2. **It dies at a bad moment.** Scheduler 1 crashes before it can send job 42 to Kafka. No worker has heard of the job yet.
3. **The standby takes over.** Scheduler 1 is silent, so its session in ZooKeeper runs out. Scheduler 2 is told and becomes the leader, less than 30 seconds after the crash.
4. **The outbox still has it.** The new leader finds job 42 in the outbox and sends it. The job is late, but it is not lost.
5. **Job 99 was waiting too.** Job 99 became due while there was no leader. Nobody had claimed it, so the next look at the database finds it.

*Why must the claim and the outbox entry be saved together, in one transaction?* If the claim were saved alone, a crash right after it would leave job 42 marked as claimed, and nobody would ever send it. In one transaction either both are saved or neither. Then the job is still due, or it is in the outbox.

**The same job twice.** A leader sent job 42 and crashed before it could note that. The next leader could not know it and sent the job again.

1. **Two workers, one job.** Each worker gets a copy of job 42. Neither of them knows about the other.
2. **One row, one winner.** Worker 1 was first, and its row is stored. Worker 2 reads “0 rows” and knows that the job is taken.
3. **Only one call goes out.** Only Worker 1 calls the target. Worker 2 confirms its copy in Kafka and moves on without doing anything.

*And what happens if Worker 1 crashes in the middle of the job?* Its row stays on “running”. Once the time limit has passed, the execution broker sends the job again as attempt 2, which gets a row of its own. The target may then be called twice. That is why it should recognise a call that it has already handled.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Efficient Due-Job Discovery — Timing Wheel vs. DB Scan

A naive `SELECT * FROM jobs WHERE next_run_at <= NOW()` on 10 M rows every second is a disaster. Two better approaches:

**Approach A — Time-Bucketed DB (used here)**
Pre-materialise `schedule_bucket` rows for a 15-minute look-ahead. Each bucket is keyed on `(bucket_epoch, job_id)`. The scanner only touches future rows within the window — a tiny index scan on `bucket_epoch`.

```mermaid
flowchart LR
    subgraph DB["schedule_bucket table"]
        B1["bucket=14:00 | job_42"]
        B2["bucket=14:00 | job_99"]
        B3["bucket=14:10 | job_42"]
        B4["bucket=14:20 | job_42"]
    end
    Scanner["Scheduler<br/>scan every 10 s"]
    Q["Kafka"]
    Scanner -->|SELECT WHERE bucket_epoch <= now AND NOT claimed| B1
    Scanner -->|UPDATE claimed=true| B1
    Scanner -->|UPDATE claimed=true| B2
    Scanner -->|publish| Q
```

**Approach B — Hierarchical Timing Wheel (in-memory, used by Netty, Kafka)**
A ring buffer of 512 slots, each representing a 100 ms tick. Jobs are inserted into `slot = (fire_time / tick) % slots`. On each tick, drain the current slot. For delays > ring size, cascade through higher-order wheels (minutes → hours). This achieves O(1) insert and O(1) expiry but requires durable state elsewhere.

**Winner for this design:** Time-bucketed DB wins for correctness and durability; timing wheel can augment as an in-memory acceleration layer.

---

### 7.2 Exactly-Once Execution with Distributed Locks

AT-LEAST-ONCE is easy (just retry). EXACTLY-ONCE across crashes requires:

```mermaid
sequenceDiagram
    participant S as Scheduler Leader
    participant DB as PostgreSQL
    participant K as Kafka
    participant W as Worker
    participant EB as Execution Broker

    S->>DB: BEGIN → UPDATE schedule_bucket SET claimed=true<br/>WHERE NOT claimed RETURNING job_ids<br/>+ INSERT INTO outbox (job_id, execution_id) → COMMIT
    S->>K: relay publishes outbox rows (job_id, execution_id, scheduled_at)
    Note over S,K: A crash between COMMIT and publish loses nothing,<br/>the next leader publishes the outbox row (at-least-once)
    W->>K: consume(job_id, execution_id)
    W->>DB: INSERT execution (status=RUNNING, worker_id, attempt)<br/>ON CONFLICT (job_id, scheduled_at, attempt) DO NOTHING
    alt DB insert returned 0 rows (duplicate)
        W-->>W: skip — another worker already running it
    else DB insert returned 1 row
        W->>Target: invoke callback
        W->>EB: result (SUCCESS/FAILED)
        EB->>DB: UPDATE execution SET status=SUCCESS/FAILED
    end
```

*Caption: The claim and the outbox row commit together, so a job is never lost between claiming and publishing, and the unique execution row makes a duplicate delivery a harmless no-op.*

The `(job_id, scheduled_at, attempt)` unique constraint is the idempotency key. If the worker crashes after starting but before writing SUCCESS, the Execution Broker detects the RUNNING row has exceeded `timeout_secs` and enqueues a retry with `attempt+1`.

**Visibility timeout pattern (similar to SQS):** Kafka consumer commits offset only after the job result is persisted. If the worker crashes mid-execution, Kafka re-delivers to another worker; the DB unique constraint makes that worker skip the copy, because the row for this attempt already exists. The actual second run is the retry with `attempt+1`.

---

### 7.3 Leader Election & Scheduler High Availability

```mermaid
flowchart TD
    Z["ZooKeeper / etcd"]
    S1["Scheduler A<br/>(writes ephemeral /leader/A)"]
    S2["Scheduler B<br/>(watches /leader/*)"]
    S3["Scheduler C<br/>(watches /leader/*)"]

    S1 -->|create ephemeral node| Z
    S2 -->|watch, standby| Z
    S3 -->|watch, standby| Z
    Z -->|session expires → node deleted| S2
    S2 -->|try create ephemeral /leader/B| Z
    Z -->|success → B is new leader| S2
```

*Caption: Notice leadership is tied to an ephemeral node, so when the leader's session expires the node vanishes and a watching standby claims leadership.*

- Each scheduler node creates an ephemeral node in ZooKeeper on startup.
- The node with the **lowest sequence number** (or whichever wins the CREATE race) is leader.
- If the leader crashes, its session expires in `session_timeout` (typically 10–30 s), triggering automatic standby promotion.
- To prevent two leaders ("split-brain"), the DB `claimed` flag plus a **fencing token** (monotonically increasing term from ZooKeeper) ensures stale leaders' writes are rejected.

---

### 7.4 Retry, Backoff, and Dead-Letter Handling

```
Attempt 1: immediate
Attempt 2: +30 s (base_delay × 2^0)
Attempt 3: +60 s (base_delay × 2^1)
Attempt 4: +120 s + jitter
...
Max attempts reached → move to Dead-Letter Queue (DLQ)
```

- Jitter (random 0–30 %) avoids thundering-herd retries.
- DLQ is a separate Kafka topic; on-call is alerted; operator can replay from DLQ after root-cause fix.
- Hard timeout (wall-clock deadline) overrides retries — jobs past their deadline are not retried even if under max attempts.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Mitigation |
|---|---|
| DB scan on 10 M jobs | `schedule_bucket` look-ahead + index on `(claimed, bucket_epoch)` |
| Single scheduler leader throughput | Partition jobs by `job_id % N` — N schedulers each own a partition shard |
| Kafka consumer lag during spike | Auto-scale worker pods; Kafka partition count = 100 to allow parallel consumers |
| Worker HTTP callback timeouts | Per-job configurable timeout; worker releases Kafka offset only on completion |
| Missed fires during DB failover | `schedule_bucket` rows persist; after failover, new leader re-scans and picks up unclaimed rows |
| Clock skew between nodes | Use DB server time (`NOW()`) as the reference clock, never local system time |
| Hot partitions (many jobs at :00) | Add sub-second jitter at registration time to spread load |

**Failure modes checklist:**
- Scheduler leader crash → ZK session expires, standby promotes in <30 s; the few 10-s ticks in that gap are delayed, not lost (unclaimed rows are picked up on the next tick).
- Worker crash mid-job → the message Kafka re-delivers is skipped (the row for this attempt exists); after `timeout_secs` the Execution Broker enqueues `attempt+1`. The target may be called twice, so it should be idempotent.
- DB primary failure → PostgreSQL failover (Patroni), ~30 s downtime; scheduler stalls but resumes.
- Target unreachable → retry with backoff → DLQ after max_retries.
- Runaway job (infinite loop) → `timeout_secs` triggers SIGKILL on worker; execution recorded as TIMEOUT.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Schedule store | PostgreSQL + bucket table | Redis sorted set (ZADD job score=fire_time) | DB gives ACID; Redis is faster but needs separate persistence |
| Queue | Kafka | SQS / RabbitMQ | Kafka replay is key for debugging; higher throughput |
| Leader election | ZooKeeper | etcd / DB-based advisory lock | ZooKeeper is battle-tested; etcd is a modern alternative with similar guarantees |
| Worker isolation | [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md) pods | Threads in same process | Pod isolation prevents one runaway job from starving others |
| Cron parsing | Server-side next_run_at | Store raw cron, evaluate per tick | Pre-computed `next_run_at` makes DB queries trivial |

---

## 10. 🌐 How It's Actually Done

**Apache Airflow** uses a Python-based scheduler that polls a PostgreSQL/MySQL metadata DB. Airflow 2.x introduced a HA scheduler using row-level locks (`SELECT … FOR UPDATE SKIP LOCKED`) in the metadata DB — multiple schedulers race to claim DAG runs.

**Quartz Scheduler** (Java) uses a `QRTZ_TRIGGERS` table with a row lock on the `QRTZ_LOCKS` table (`SELECT … FOR UPDATE`) to claim triggers. Every scheduler node runs the same SQL; the one that wins the lock fires the job.

**Google Cloud Scheduler** is a fully managed cron service: each job fires an HTTP, Pub/Sub, or App Engine target with configurable retries and at-least-once delivery, so targets must be idempotent. Its internals are not public; the closest published description is the "Distributed Periodic Scheduling with Cron" chapter of the Google SRE book, which describes a Paxos-replicated cron service that records every launch so a new leader neither skips nor double-fires a job.

**Uber Cadence / Temporal** goes further: instead of plain job scheduling, it implements *durable workflows* — long-running code that survives process restarts by replaying an event log. Job state is captured as a Workflow History, enabling exactly-once semantics natively. This is the gold standard for complex retry/compensation logic.

**Amazon EventBridge Scheduler** is a [serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md) scheduler for one-time and recurring schedules, millions of them per account. It offers flexible time windows that spread invocations out, built-in retries with a dead-letter queue, and at-least-once delivery to hundreds of AWS service targets.

---

## 11. 📝 Summary

A production-grade distributed job scheduler rests on four pillars:

1. **Durable schedule store** with efficient due-job discovery (time-bucketed look-ahead or timing wheel).
2. **Leader-elected scheduler** (ZooKeeper/etcd) that claims and enqueues jobs — preventing double-fire at the scheduling layer.
3. **Idempotent workers** with a unique execution key (job + scheduled_at + attempt) — preventing double-execution at the worker layer.
4. **Observability and retry pipeline** — execution history, DLQ, SLA alerting, and operator replay capability.

In a senior interview, nail the distinction: **at-least-once** (Kafka re-delivery) + **idempotency key** (DB unique constraint) = **effective exactly-once** from the business perspective. That combination is the core insight.

---

<!-- nav:start -->

⬅️ **Previous:** [20 · Ad Click Aggregator](../20-Ad-Click-Aggregator/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [22 · Google Search](../22-Google-Search/README.md)

<!-- nav:end -->
