# Batch Processing

> **Batch processing** is the technique of collecting a large, bounded dataset and running a computation over all of it at once — trading immediacy for throughput and simplicity.

---

**Level:** 7 · **Topic:** 1 of 9 · **Prerequisites:** [Level 4 — Distributed Systems](../../Level-04-Distributed-Systems/README.md) · [Level 2 — Data Layer](../../Level-02-Data-Layer/README.md)

---

## 🎯 The Problem

You have 10 years of e-commerce transactions — 50 TB on disk. You need to compute:
- Revenue by product category per month
- Customer lifetime value for every user
- Fraud patterns across billions of events

Running this on a single machine would take weeks. You need to split the work across hundreds of machines, coordinate them reliably, and stitch the results together — without losing data if a node crashes mid-computation.

---

## 🌍 Real-World Analogy

Imagine a giant library needs to count every word across 1 million books. One person would take a lifetime. Instead you:

1. **Split** the books among 1,000 workers (one box each)
2. Each worker **counts words in their box** and hands back a list: `{"the": 3042, "cat": 17, ...}`
3. A **coordinator** collects all lists and **sums the counts** per word: `{"the": 9,400,000, ...}`

That's MapReduce. The library doesn't care that workers are slow or that one drops their box — you just reassign the box.

---

## 🧠 Core Idea

Batch processing has three characteristics:

| Characteristic | Description |
|---------------|-------------|
| **Bounded** | The dataset has a known beginning and end |
| **High throughput** | Optimize for total data volume, not per-record latency |
| **Offline** | Results arrive minutes to hours later — that's acceptable |

The breakthrough insight of **MapReduce** (Google, 2004): if you constrain programs to two functions — `map` and `reduce` — the framework can automatically parallelize, distribute, and fault-tolerate the computation.

---

## 📊 How It Works

### MapReduce: Word Count Example

The classic "hello world" of distributed computing counts word frequencies in a massive text corpus.

```mermaid
flowchart TD
    INPUT["📄 Input Files<br/>(split across HDFS blocks)"]

    subgraph MAP["Map Phase (runs on every node holding data)"]
        M1["Mapper 1<br/>'the cat sat'<br/>→ (the,1),(cat,1),(sat,1)"]
        M2["Mapper 2<br/>'the cat ate'<br/>→ (the,1),(cat,1),(ate,1)"]
        M3["Mapper 3<br/>'the dog sat'<br/>→ (the,1),(dog,1),(sat,1)"]
    end

    subgraph SHUFFLE["Shuffle & Sort Phase (framework handles this)"]
        S1["(ate, [1])"]
        S2["(cat, [1,1])"]
        S3["(dog, [1])"]
        S4["(sat, [1,1])"]
        S5["(the, [1,1,1])"]
    end

    subgraph REDUCE["Reduce Phase (aggregates per key)"]
        R1["Reducer A<br/>ate → 1"]
        R2["Reducer B<br/>cat → 2, dog → 1"]
        R3["Reducer C<br/>sat → 2, the → 3"]
    end

    OUTPUT["📊 Output<br/>ate:1, cat:2, dog:1, sat:2, the:3"]

    INPUT --> M1 & M2 & M3
    M1 --> S2 & S4 & S5
    M2 --> S1 & S2 & S5
    M3 --> S3 & S4 & S5
    S1 --> R1
    S2 & S3 --> R2
    S4 & S5 --> R3
    R1 & R2 & R3 --> OUTPUT

    style INPUT fill:#dce8fb,color:#000
    style MAP fill:#fef3dc,color:#000
    style SHUFFLE fill:#fce8f3,color:#000
    style REDUCE fill:#e8f8f0,color:#000
    style OUTPUT fill:#e8f4e8,color:#000
```

**Caption:** Each mapper emits `(key, value)` pairs. The framework groups all values by key (shuffle). Each reducer processes the value lists of the keys it is responsible for. No mapper needs to talk to another — pure parallelism.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Counting Words with Many Machines

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-07-Big-Data-and-Specialized/01-Batch-Processing/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Three lines of text.** How often does each word occur? Three machines, called mappers, have one line of text each. Three more, called reducers, will do the adding.

1. **Map: words become pairs.** Each mapper turns its line into pairs: the word and a 1. They work at the same time and do not need each other.
2. **Shuffle: Mapper 1 sends.** The pairs leave Mapper 1. The pair for “cat” goes to Reducer B, the pairs for “sat” and “the” go to Reducer C.
3. **Shuffle: Mapper 2 sends.** Every word has one fixed reducer, so “cat” goes to Reducer B again. The new word “ate” belongs to Reducer A.
4. **Shuffle: Mapper 3 sends.** The last three pairs arrive. Every word now has its complete list in one place.
5. **Reduce: add up and write.** Each reducer adds up its lists and writes the totals. Nine pairs have become five numbers.

*Which part gets expensive when the text has billions of words?* The shuffle. Mappers can read data that lies on their own disk, but the pairs have to cross the network to the right reducer. This is why engineers try to shrink the data before it is shuffled, and to avoid a second shuffle.

**A mapper dies.** Three mappers turn three lines of text into pairs, and three reducers will count the words. In the middle of the job one machine crashes.

1. **One line for each mapper.** Each mapper reads its own line. The input files stay where they are and do not change.
2. **Mapper 2 crashes.** The machine stops before it has delivered a single pair. The other two continue.
3. **Two mappers deliver.** Six of nine pairs have arrived at the reducers. The three pairs of line 2 are still missing.
4. **Only line 2 runs again.** The framework gives line 2 to a mapper that is free. The work of the others stays valid.
5. **The missing pairs arrive.** Now the lists are complete. The totals will be the same as without the crash.

*Why can any machine repeat the work of Mapper 2 without asking the others?* A mapper only reads its piece of the input and produces pairs. The same piece always gives the same pairs, and the input is stored on several machines. With hundreds of machines, a crash during a long job is normal, so this matters.

**One very common word.** Mappers turn a text of 120 words into pairs, one per word. Three reducers add up the pairs, all equally fast. But 90 of the words are “the”.

1. **The pairs are not spread evenly.** All pairs of one word go to one reducer. Reducer C is responsible for “the”, so it gets 100 of the 120 pairs.
2. **Everyone waits for one.** Reducers A and B finish early and have nothing to do. The job is not done before Reducer C is.
3. **Next run: split the word.** The job runs again. Mappers now write the-1, the-2 or the-3 at random. These count as three different words, so they can go to three reducers.
4. **Join the parts.** Each reducer knows only a part of “the”. A short second step adds the three parts: 30 + 30 + 30 = 90.

*Would ten more reducers have helped in the first run?* Hardly. All pairs with the same word must meet at one reducer, so “the” would still land on a single machine. This is called data skew. Splitting the busy word (salting) helps, and its price is the extra step that joins the parts.

</details>

<!-- flow:end -->

### HDFS: Where the Data Lives

Hadoop Distributed File System stores each file split into **128 MB blocks**, replicated 3× across DataNodes. The NameNode tracks the block map. MapReduce jobs run on the same nodes that hold the data — **data locality** means no network transfer for reads.

```mermaid
flowchart LR
    CLIENT["Client"] -->|"create a 384 MB file:<br/>where do the blocks go?"| NN["NameNode<br/>(metadata only)"]
    NN -->|"block locations"| CLIENT
    CLIENT -->|"block 1<br/>(128 MB)"| DN1["DataNode 1"]
    CLIENT -->|"block 2<br/>(128 MB)"| DN2["DataNode 2"]
    CLIENT -->|"block 3<br/>(128 MB)"| DN3["DataNode 3"]
    DN1 -->|"copies of<br/>blocks 1 and 3"| DN2
    DN2 -->|"copies of<br/>blocks 1 and 2"| DN3
    DN3 -->|"copies of<br/>blocks 2 and 3"| DN1

    style NN fill:#fef3dc,color:#000
    style DN1 fill:#dce8fb,color:#000
    style DN2 fill:#dce8fb,color:#000
    style DN3 fill:#dce8fb,color:#000
```

**Caption:** The NameNode is a single coordinator (with HA standby). DataNodes hold actual bytes and pass each block on, so block 1 travels from DataNode 1 to 2 to 3. Replication factor of 3 tolerates 2 simultaneous disk failures.

### Apache Spark: MapReduce, Reimagined

Hadoop MapReduce writes intermediate results to disk after every map and reduce step. For iterative algorithms (machine learning, graph processing), this means dozens of disk reads/writes per iteration — painfully slow.

Spark's answer: keep data **in memory** as **Resilient Distributed Datasets (RDDs)** — immutable, partitioned collections that can be recomputed from lineage if a node fails.

```mermaid
flowchart LR
    subgraph SPARK_JOB["Spark Job (Logical Plan → Physical DAG)"]
        READ["Read CSV<br/>(lazy)"] --> FILTER["filter(age > 18)<br/>(lazy)"] --> MAP2["map(calcRevenue)<br/>(lazy)"] --> GROUP["groupBy(country)<br/>(lazy)"] --> AGG["sum(revenue)<br/>(lazy)"] --> WRITE["write(result)<br/>(ACTION — triggers execution)"]
    end

    subgraph PHYSICAL["Physical Execution (DAG Scheduler)"]
        STAGE1["Stage 1<br/>read + filter + map<br/>(pipelined, in-memory)"]
        SHUFFLE2["Shuffle<br/>(only disk write)"]
        STAGE2["Stage 2<br/>groupBy + sum"]
    end

    SPARK_JOB --> PHYSICAL

    style SPARK_JOB fill:#fef3dc,color:#000
    style PHYSICAL fill:#e8f8f0,color:#000
    style SHUFFLE2 fill:#fce8f3,color:#000
```

**Caption:** Spark builds a DAG of transformations lazily and runs it only when an action, such as writing or collecting the result, asks for it. Only one shuffle (disk write) occurs — between stage 1 and stage 2. Everything else is pipelined in RAM. This is why Spark is 10–100× faster than Hadoop MR for iterative workloads.

---

## 🔧 Types / Variations / Strategies

### ETL vs ELT

| Approach | Transform Where? | Best For |
|----------|-----------------|----------|
| **ETL** (Extract-Transform-Load) | In a separate processing engine before loading | Legacy DWs, strict data contracts |
| **ELT** (Extract-Load-Transform) | Inside the data warehouse after loading | Cloud DWs (BigQuery, Snowflake) with cheap compute |

### Batch Frameworks Comparison

| Framework | Storage | Execution Model | Language | Sweet Spot |
|-----------|---------|-----------------|----------|------------|
| Hadoop MapReduce | HDFS | Disk-based MR | Java | Very large, infrequent jobs |
| Apache Spark | Memory/HDFS/S3 | DAG, in-memory | Scala/Python/Java/R | Iterative ML, fast analytics |
| Apache Hive | HDFS/S3 (columnar) | SQL → MR/Tez | SQL | Ad-hoc analytics by SQL users |
| dbt | DW (BigQuery etc.) | ELT via SQL | SQL + Jinja | Analytics engineering |
| Apache Beam | Pluggable (GCP/AWS) | Unified batch+stream | Python/Java | Portability across runners |

### Partitioning Strategies for Batch Jobs

| Strategy | How | Use When |
|----------|-----|----------|
| **By date** | `output/year=2024/month=01/day=15/` | Time-series; prune old partitions easily |
| **By key range** | Split records A–M and N–Z | Uniform key distribution |
| **Hash partitioning** | `hash(key) % N` → shard N | Even distribution, no hotspots |

---

## 🏢 Real-World Examples

### Google — The Origin Story
Google published the MapReduce paper in 2004 describing how they rebuilt their web index. The indexing pipeline processed **20+ TB** of web crawl data as a sequence of MapReduce jobs, and a benchmark job scanned 1 TB across ~1,800 machines in about 150 seconds. The paper spawned Hadoop and the entire big data ecosystem.

### Spotify — Daily Recommendation Pipeline
Spotify runs massive nightly Spark jobs to compute the "Discover Weekly" playlist for 600M+ users. The job ingests hundreds of TB of listening history, computes collaborative filtering signals, and writes personalized playlist seeds — ready before Monday morning. Total runtime: a few hours on thousands of Spark executors.

### Netflix — Spark for Data Science
Netflix processes ~700 billion events per day. Their data science teams use Spark (on Netflix's own S3-backed data platform) to train recommendation models, compute A/B test results, and generate content performance dashboards. Jobs that took many hours on Hadoop MapReduce typically finish several times faster on Spark, because intermediate data stays in memory instead of being written to disk between stages.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Simple mental model (bounded input → bounded output) | High latency — results arrive hours later, not seconds |
| Extremely high throughput — optimized for data volume | Not suitable for real-time decisions |
| Fault tolerance via re-execution of failed tasks | Resource-intensive; clusters are expensive to run 24/7 |
| Cheap storage (S3, HDFS) as the source of truth | Operational complexity: cluster tuning, shuffle spills |
| Easy to reason about and test offline | Stale data; what you see is always "as of last run" |

---

## ✅ When to Use / ❌ When NOT to Use

**Use batch processing when:**
- You need to process an entire historical dataset (backfills, model retraining)
- Results can be hours stale — nightly reports, dashboards, weekly recommendations
- Throughput matters more than latency
- The dataset is bounded and well-defined
- You're doing complex aggregations that don't need real-time answers

**Do NOT use batch processing when:**
- You need sub-second or sub-minute results (use [stream processing](../02-Stream-Processing/README.md))
- The dataset is unbounded / continuously arriving
- You need to react immediately to an event (fraud detection, alerting)
- The computation is trivially small — batch overhead isn't worth it

---

## ⚠️ Common Pitfalls

1. **Data skew.** One reducer key has 10× more data than others → that one reducer becomes the bottleneck. Fix: salting, custom partitioners.
2. **Shuffle spills to disk.** If intermediate shuffle data exceeds executor memory, Spark spills to disk, killing performance. Fix: increase `spark.executor.memory`, increase the number of shuffle partitions (smaller partitions).
3. **Small files problem.** HDFS/S3 performs poorly with millions of tiny files. Each file = one HDFS block entry, one Spark task. Fix: compact files before processing; use Parquet with large row groups.
4. **Ignoring late data.** Batch jobs with daily partitions silently drop events that arrive after the partition close time. Fix: define a late data window and re-run or merge.
5. **Reprocessing without [idempotency](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md).** If a job fails mid-write, partial output can corrupt the partition. Fix: write to a temp location, then atomic rename.

---

## 🎤 Interview Tips

- **"Walk me through MapReduce."** Use the word-count example. Emphasize: map emits (key, value) pairs → framework shuffles/sorts by key → reduce aggregates. Mention data locality.
- **"Why is Spark faster than Hadoop MR?"** Key answer: in-memory RDDs avoid disk I/O between stages; DAG execution pipelines multiple transformations.
- **"When would you NOT use Spark?"** When you need real-time results (stream processing), when the dataset fits in a single machine's memory (just use pandas/DuckDB), or when you need SQL-first ELT (use dbt + BigQuery).
- **"What is a shuffle and why is it expensive?"** A shuffle is when all mappers must send their output across the network to reducers, sorted by key. It involves disk I/O + network transfer — the single biggest bottleneck in distributed batch jobs.
- **Real numbers to cite:** Spark processes at ~50–100 MB/s per core; a 1,000-executor Spark job can sustain ~50 GB/s throughput; Hadoop MR might need 3–5× more time for the same job.

---

## 📝 TL;DR

- **Batch processing** handles large, bounded datasets — throughput over latency.
- **MapReduce:** map (key, value pairs) → shuffle (group by key) → reduce (aggregate). Runs on HDFS with data locality.
- **Apache Spark** is MapReduce's faster successor: in-memory DAG execution, 10–100× faster for iterative workloads.
- **ETL** transforms before loading; **ELT** loads first and transforms inside the warehouse — ELT dominates in cloud architectures.
- Use batch for nightly reports, model training, historical backfills. Use [stream processing](../02-Stream-Processing/README.md) when you need real-time results.

---

## 🧪 Test Yourself

1. In MapReduce word count, what does the **shuffle phase** actually do and why is it necessary?
2. A Spark job processing 10 TB of log data takes 6 hours. You're told it's CPU-bound, not shuffle-bound. What's your first optimization?
3. You have 50 million tiny 1 KB files in S3. Your Spark job takes 3 hours just to start. What's the problem and fix?
4. Your batch ETL job runs every night at 2 AM. Events from 11:58 PM sometimes arrive at 2:05 AM (after the job starts). How do you handle late data?
5. Why does Spark's lazy evaluation model help performance? What triggers actual computation?
6. Describe the difference between ETL and ELT. When would you choose each?

---

## 📚 Further Reading

- [MapReduce: Simplified Data Processing on Large Clusters](https://research.google/pubs/pub62/) — Original Google paper (2004)
- [Apache Spark Documentation](https://spark.apache.org/docs/latest/) — RDDs, DataFrames, DAG scheduler
- [The Google File System](https://research.google/pubs/pub51/) — Foundation for HDFS
- [Designing Data-Intensive Applications](https://dataintensive.net/) — Chapter 10 (Batch Processing) by Martin Kleppmann
- Related: [03 — Data Warehouses & Lakes](../03-Data-Warehouses-and-Lakes/README.md) — where batch output lands

---

<!-- nav:start -->

⬅️ **Previous:** [Level 7 — Big Data & Specialized Systems (overview)](../README.md) · ➡️ **Next:** [Stream Processing](../02-Stream-Processing/README.md)

🧩 **See it applied in:** [22 · Google Search](../../Bonus-Real-World-Architectures/22-Google-Search/README.md) · [37 · Distributed File System (GFS / HDFS)](../../Bonus-Real-World-Architectures/37-Distributed-File-System/README.md)

<!-- nav:end -->
