# Database Internals

> Databases use two fundamentally different storage engine designs — **B-Tree** (read-optimized) and **LSM-Tree** (write-optimized) — each making different trade-offs in how data is laid out on disk, how updates are applied, and how reads and writes are amplified.

**Level:** 2 · **Topic:** 4 · **Prerequisites:** [Indexing](../03-Indexing/README.md)

---

## 🎯 The Problem

You're choosing between Postgres and Cassandra for a new service. Both are databases. Both scale. But one inserts 50 000 rows/second with ease while the other struggles at 5 000. The other returns consistent sub-millisecond point lookups while its competitor needs to check multiple files on disk. Why? The difference is almost entirely in the **storage engine** — the component that decides how data gets written to and read from disk.

Understanding storage engines helps you:
- Choose the right database for your workload.
- Explain *why* Cassandra handles writes better than Postgres under high throughput.
- Understand replication logs (WAL) from the previous topic.
- Reason about compaction pauses, write amplification, and read amplification.

---

## 🌍 Real-World Analogy

**B-Tree:** A filing cabinet with labeled dividers. Every file has an exact slot. Finding a file is fast — go to the right drawer, right divider, done. But inserting a file in the middle of a packed drawer requires shuffling everything to make room (expensive random I/O).

**LSM-Tree:** A journalist's inbox. New notes go into an in-memory notebook (fast!). When the notebook is full, it's sealed and filed. Later, a background process merges old sealed notebooks into a single sorted archive. Finding a note might require checking the current notebook, then the recent archives, then the old archives.

---

## 🧠 Core Idea

The core tension in storage engines is between:

- **Random I/O** (B-Trees update data in-place on disk — expensive)
- **Sequential I/O** (LSM-Trees always append and merge — cheaper for magnetic disks and SSDs)

Modern SSDs blur this gap, but the sequential-append advantage of LSM-Trees still matters at very high write rates. Both designs pay with **write amplification** (the ratio of bytes written to disk vs bytes written by the application): B-Trees rewrite whole pages for small changes, LSM-Trees rewrite entries during compaction, but sequentially.

---

## 📊 How It Works

### Engine 1 — B-Tree (Used by Postgres, MySQL InnoDB, SQLite, SQL Server)

B-Trees store data in sorted, fixed-size pages. Updates happen **in-place** on the page that contains the key.

```mermaid
flowchart TD
    Write["Write: UPDATE users<br/>SET name='Bob'<br/>WHERE id=42"] --> WAL["1 · Write to WAL<br/>(Write-Ahead Log)<br/>Sequential append"]
    WAL --> Buffer["2 · Update in<br/>Buffer Pool<br/>(in memory)"]
    Buffer --> Dirty["3 · Page marked dirty"]
    Dirty --> Flush["4 · Background:<br/>flush dirty page<br/>to disk in-place"]

    Read["Read: SELECT * FROM users<br/>WHERE id=42"] --> BPCheck{"Buffer pool<br/>hit?"}
    BPCheck -->|Yes| Return["Return from memory"]
    BPCheck -->|No| Disk["Read page from disk<br/>into buffer pool"]
    Disk --> Return

    style Write fill:#e0e7ff,color:#000
    style WAL fill:#fde68a,color:#000
    style Buffer fill:#bbf7d0,color:#000
    style Flush fill:#fecaca,color:#000
    style Read fill:#e0e7ff,color:#000
    style Return fill:#bbf7d0,color:#000
```

*Caption: B-Tree writes first go to the WAL (sequential, safe), then update the in-memory buffer pool. Pages are flushed to their fixed disk locations asynchronously.*

**Write-Ahead Log (WAL):**
Before any page is modified in the buffer pool, the change is **first** written to the WAL — a sequential, append-only log file. If the server crashes before the dirty page is flushed to disk, the WAL is replayed on restart to bring the database back to a consistent state. "Write-ahead" means the log always leads the actual data file.

The WAL is also the mechanism behind replication (Topic 01): Postgres ships its WAL stream to followers, who replay it.

```mermaid
flowchart LR
    WAL["WAL File<br/>(append-only, sequential)"] -->|replay on crash| Recovery["Crash Recovery"]
    WAL -->|ship to follower| Replica["Replication<br/>(Follower replays WAL)"]

    style WAL fill:#fde68a,color:#000
    style Recovery fill:#fecaca,color:#000
    style Replica fill:#bbf7d0,color:#000
```

*Caption: The WAL serves dual duty — crash recovery and replication.*

**B-Tree read/write amplification:**
- **Write amplification:** a single row update may require reading an entire 8 KB page into the buffer pool, modifying a few bytes, and writing the full 8 KB page back. Also updates every index. Total amplification: 10–30x on write-heavy workloads.
- **Read amplification:** typically 1 read (the page containing the key). B-Trees are excellent for reads.

---

### Engine 2 — LSM-Tree (Log-Structured Merge Tree)

Used by: **Cassandra, RocksDB** (used by Facebook, TiKV, and formerly CockroachDB), **LevelDB, HBase, InfluxDB**.

LSM-Trees never update data in place. They always **append** new writes to a commit log (their WAL) and put them into an in-memory buffer, then flush sorted batches to disk, then periodically merge and compact files in the background.

```mermaid
flowchart TD
    Write["New Write<br/>(key=42, val='Bob')"] --> CL["Commit log (WAL)<br/>Sequential append<br/>on disk"]
    CL --> Mem["Memtable<br/>(in-memory sorted tree<br/>e.g., Red-Black Tree)<br/>~64 MB"]

    Mem -->|memtable full| Flush["Flush:<br/>Immutable Memtable<br/>→ SSTable on disk<br/>(Level 0)"]

    Flush --> L0["Level 0<br/>SSTables<br/>(recently flushed,<br/>may overlap)"]
    L0 -->|compaction| L1["Level 1<br/>SSTables<br/>(larger, non-overlapping,<br/>~10x bigger)"]
    L1 -->|compaction| L2["Level 2<br/>SSTables<br/>(~100x bigger)"]
    L2 --> LN["Level N<br/>(oldest data)"]

    Read["Read: key=42"] --> MemCheck["Check Memtable"]
    MemCheck -->|not found| L0Check["Check L0 SSTables<br/>(newest first)"]
    L0Check -->|not found| L1Check["Check L1...LN"]

    style Write fill:#e0e7ff,color:#000
    style CL fill:#fde68a,color:#000
    style Mem fill:#bbf7d0,color:#000
    style Flush fill:#fde68a,color:#000
    style L0 fill:#bfdbfe,color:#000
    style L1 fill:#bfdbfe,color:#000
    style L2 fill:#bfdbfe,color:#000
    style LN fill:#bfdbfe,color:#000
    style Read fill:#e0e7ff,color:#000
```

*Caption: Writes flow from the commit log and memtable → Level-0 SSTables → deeper levels via compaction. Reads must check multiple levels.*

**Key components:**

- **Memtable:** an in-memory sorted structure (usually a balanced BST or skip list). Every write goes here right after its commit log entry — it's fast because it's RAM.
- **SSTable (Sorted String Table):** immutable, sorted file on disk. Once written, never modified. New writes for the same key create a new SSTable entry; the old one is simply superseded by the newer version (deletes are written as "tombstones").
- **Compaction:** background process that merges SSTables, removes deleted entries (tombstones), and organizes data into levels. This is what makes future reads efficient.
- **[Bloom filter](../../Level-07-Big-Data-and-Specialized/06-Probabilistic-Data-Structures/README.md):** a probabilistic structure attached to each SSTable. A read checks the bloom filter first: if it says "key definitely not here," skip this SSTable. Reduces unnecessary disk reads dramatically.

```mermaid
flowchart LR
    Read["Read: key=42"] --> BF0["Bloom Filter<br/>Level 0 SSTable"]
    BF0 -->|"probably here"| ReadL0["Read L0 SSTable"]
    ReadL0 -->|not found| BF1["Bloom Filter<br/>Level 1 SSTable"]
    BF1 -->|"definitely not here"| Skip["Skip — no disk read"]
    BF1 -->|"probably here"| ReadL1["Read L1 SSTable"]
    ReadL1 --> Found["Key found!"]

    style Read fill:#e0e7ff,color:#000
    style Skip fill:#bbf7d0,color:#000
    style Found fill:#bbf7d0,color:#000
    style BF0 fill:#fde68a,color:#000
    style BF1 fill:#fde68a,color:#000
```

*Caption: Bloom filters prevent unnecessary disk reads for SSTables that don't contain the key.*

**LSM-Tree read/write amplification:**
- **Write amplification:** during compaction, data is rewritten multiple times across levels. Amplification is typically 10–30x, similar to B-Trees in practice, but writes are always sequential (better for SSDs and HDD throughput).
- **Read amplification:** a read may check the memtable + multiple levels of SSTables. Bloom filters reduce this significantly, but worst-case is O(levels). Point reads are slower than B-Trees; range scans are reasonably efficient within a level.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: How an LSM-Tree Writes and Reads

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-02-Data-Layer/04-Database-Internals/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Writing.** An LSM-Tree (log-structured merge tree) stores keys and values, such as 42 = Bob. In this small example its memory table, the memtable, has room for three entries.

1. **The first write.** Each write goes to the end of the commit log on disk, then into the memtable. After a crash the log can restore the memtable.
2. **Two more writes.** The memtable keeps its entries sorted by key. That is quick, because it all happens in memory.
3. **The memtable is full.** The sorted block goes to disk in one go, as File 1. That is faster than many small changes. This flush empties the memtable, and the log can start over.
4. **Key 42 gets a new value.** The new value goes the usual way, and File 1 stays as it is. There are two versions of 42 now, one in memory and one on disk.
5. **Key 17 is deleted.** Even a delete is a new entry. This marker is called a tombstone, and it hides the older value in File 1.

*Why is this design so fast at writing?* A write never has to look for the old value. It adds one line to a log and one entry in memory. The disk gets everything in order, one piece after the other, and not as many small changes in many places, as in a B-Tree.

**Reading.** One entry is in memory, and two files are on disk. File 2 is newer than File 1. Each file has a Bloom filter, a small test for which keys it may contain.

1. **Look for key 42.** A read starts with the newest data, and that is in the memtable. Key 42 is not there.
2. **On to the files.** File 2 is newer, so it comes first. The reader has its answer and never looks into File 1.
3. **Now key 8.** The memtable does not have it. The Bloom filter of File 2 says “definitely not here”, so the file is not even read.
4. **The oldest file has it.** The filter of File 1 says “probably here”. The reader reads the file and finds Tim.

*The filter only says “probably here”. Is it useful when it can be wrong?* Yes, because it is wrong in one direction only. A “no” is certain, so no key is ever missed. A wrong “probably” costs one read for nothing. With many files the filters save most of the useless reads.

**Merging.** Two files are on disk, and keys 17 and 42 are in both. “17 deleted” marks a key that was removed. In the background the files are merged into one. This is called compaction.

1. **Key 8 is in one file.** The merge goes through both files in the order of the keys. Key 8 exists only once, so it is copied.
2. **Key 17 is in both.** The marker is newer than Eve, so both are left out. The marker may go too, because no older file is left that could still hold key 17.
3. **Key 42 is in both.** Rob is newer than Bob, so only Rob is copied.
4. **One file instead of two.** The old files are deleted. A reader has only one file to check, and the outdated entries no longer take up space.

*What is the price of this tidying up?* The same entry is written again with every merge, often many times in its life. The merges also use the disk while users read and write. If they fall behind, the files pile up and reads become slow. If they work hard, users may feel it too.

</details>

<!-- flow:end -->

---

### Side-by-Side Comparison

```mermaid
flowchart LR
    subgraph BTree["B-Tree Engine<br/>(Postgres, MySQL InnoDB)"]
        direction TB
        BW["Write: update page in-place<br/>after WAL entry<br/>→ random I/O on flush"]
        BR["Read: traverse 3-4 levels<br/>→ 1 page read<br/>✅ Fast point reads"]
    end

    subgraph LSM["LSM-Tree Engine<br/>(Cassandra, RocksDB)"]
        direction TB
        LW["Write: append to commit log,<br/>insert into memtable<br/>→ sequential SSTable flush<br/>✅ Fast writes"]
        LR["Read: check memtable +<br/>multiple SSTable levels<br/>(bloom filter helps)<br/>⚠️ Slower than B-Tree"]
    end

    style BW fill:#bfdbfe,color:#000
    style BR fill:#bbf7d0,color:#000
    style LW fill:#bbf7d0,color:#000
    style LR fill:#fde68a,color:#000
```

*Caption: B-Trees excel at reads; LSM-Trees excel at writes. Choose based on your workload's read/write ratio.*

---

## 🔧 Types / Variations / Strategies

| Property | B-Tree | LSM-Tree |
|----------|--------|----------|
| **Write pattern** | Random I/O (in-place update) | Sequential I/O (append-only) |
| **Read performance** | Excellent — O(log n) to one page | Good — bloom filter + level check |
| **Write throughput** | Moderate | Very high |
| **Write amplification** | Medium (10–30x) | Medium–High (but sequential) |
| **Read amplification** | Low (1 disk access) | Medium (multi-level check) |
| **Space amplification** | Low (in-place overwrites) | Higher (stale entries until compaction) |
| **Compaction pauses** | None | Yes — background compaction uses I/O |
| **Crash recovery** | WAL replay | WAL (commit log) replay to rebuild the memtable |
| **Databases** | Postgres, MySQL, SQLite, SQL Server | Cassandra, RocksDB, HBase, LevelDB |

**Compaction strategies in LSM-Trees:**
- **Leveled compaction (LevelDB/RocksDB default):** data is organized into levels; each level is ~10x larger. Non-overlapping within a level. Better read performance, higher write amplification.
- **Size-tiered compaction (Cassandra default):** when enough same-size SSTables accumulate, merge them into one larger SSTable. Better write performance, worse read performance and space amplification.

---

## 🏢 Real-World Examples

- **Postgres (B-Tree + WAL):** used by Shopify, GitHub, Instagram. The WAL is shipped to standbys for replication (Topic 01). `pg_wal` directory grows rapidly under write load — monitor it.
- **RocksDB (LSM-Tree):** embedded storage engine used by Facebook's `MyRocks` (MySQL with RocksDB backend, uses 50% less storage than InnoDB), TiKV (TiDB's storage layer), and formerly CockroachDB (which replaced it with its RocksDB-inspired Pebble engine in 2020).
- **Cassandra (LSM-Tree, leveled or size-tiered compaction):** Netflix's global metadata store. Handles millions of writes/second by appending to the commit log, filling memtables and flushing SSTables. Compaction runs in the background — Netflix tunes compaction strategy per table.
- **LevelDB / RocksDB (Google/Facebook):** LevelDB was created at Google for Chrome's IndexedDB storage. Facebook forked it as RocksDB and optimized it heavily for SSD workloads.
- **SQLite (B-Tree):** the most widely deployed database in the world (every Android phone, iOS app, browser). Uses a B-Tree for both tables and indexes, with WAL mode for concurrency.

---

## ⚖️ Trade-offs

| Pro B-Tree | Con B-Tree |
|-----------|-----------|
| Excellent read performance | Slower writes due to random I/O |
| Predictable latency | Write amplification (every write updates the page + WAL) |
| Mature, well-understood | B-Tree pages can get fragmented ("bloat") over time |
| Simple point-in-time recovery via WAL | Autovacuum/VACUUM needed (Postgres) to reclaim dead tuples |

| Pro LSM-Tree | Con LSM-Tree |
|-------------|-------------|
| Very high write throughput | Compaction pauses can cause latency spikes |
| Sequential writes → SSDs love it | Higher read amplification (multi-level checks) |
| Efficient space usage after compaction | Higher space amplification before compaction |
| Natural fit for time-series, append-heavy workloads | Tombstones — deleted keys aren't immediately removed |

---

## ✅ When to Use / ❌ When NOT to Use

**Use B-Tree engines (Postgres, MySQL InnoDB) when:**
- Your workload is read-heavy or balanced (OLTP: banking, e-commerce, user management).
- You need strong ACID transactions (Topic 05).
- Low, predictable read latency is critical.
- Range queries and sorted scans are common.

**Use LSM-Tree engines (Cassandra, RocksDB) when:**
- Write throughput is the primary constraint (IoT sensors, logging, metrics, time-series).
- You can tolerate eventual consistency (Cassandra is eventually consistent by default).
- You're doing mostly point reads or time-range reads on a single partition key.
- You need to store very large datasets with a write load that would overwhelm a B-Tree with random I/O.

---

## ⚠️ Common Pitfalls

1. **Falling behind on compaction in Cassandra.** Compaction runs automatically, but if it cannot keep up with writes (too little disk I/O headroom, or the wrong strategy for the workload), SSTables pile up and every read has to check more files. Watch pending compactions and SSTables-per-read (`nodetool tablestats`, `nodetool tablehistograms`), and choose the strategy on purpose: size-tiered for write-heavy tables, leveled for read-heavy ones, time-window for time-series data with TTLs.

2. **Postgres WAL bloat.** Replication slots in Postgres hold WAL segments until the replica consumes them. If a replica falls behind (or is deleted but the slot isn't), WAL fills the disk and crashes the primary. Monitor `pg_replication_slots` and set `max_slot_wal_keep_size`.

3. **Cassandra tombstone storms.** In LSM-Trees, deletes are written as "tombstones" — a marker saying "this key was deleted." If tombstones accumulate faster than compaction removes them (heavy delete workloads), reads become very slow because they must scan all tombstones. Design Cassandra schemas to minimize deletes.

4. **Assuming RocksDB = Cassandra.** RocksDB is an embedded storage engine (like SQLite); Cassandra is a full distributed database that happens to use an LSM-Tree design. Know the distinction.

5. **Choosing by popularity, not workload.** Postgres is excellent but not ideal for 1M writes/second. Cassandra is excellent but painful for ACID transactions. Match the engine to the access pattern.

---

## 🎤 Interview Tips

- When asked "how does a database store data?", the answer is "it depends on the storage engine: B-Tree or LSM-Tree — let me walk you through both."
- Lead with the **WAL** for crash recovery — interviewers love durability questions.
- Know the terms: **memtable, SSTable, compaction, bloom filter, write amplification, read amplification**.
- DDIA Chapter 3 (Storage and Retrieval) is the canonical treatment. Read the first half (B-Trees) and second half (LSM-Trees + SSTables) and you'll be ahead of 95% of candidates.
- Connect storage engines to the bigger picture: LSM-Trees' immutable SSTables are why Cassandra can stream data so efficiently during bootstrap and repair — whole sorted files are easy to ship.

---

## 📝 TL;DR

- **B-Tree engines** (Postgres, MySQL): update in-place after WAL. Great reads, moderate writes. Predictable latency. The WAL is the crash recovery and replication mechanism.
- **LSM-Tree engines** (Cassandra, RocksDB): append to commit log + insert into memtable → flush to SSTables → compact. Great writes, slightly slower reads mitigated by bloom filters. Compaction pauses are a concern.
- Both write to a **WAL** first for crash durability.
- **Write amplification** (B-Tree: random I/O per update; LSM: compaction rewrites) and **read amplification** (LSM: multi-level checks) are the key costs to understand.
- Choose B-Tree for OLTP / read-heavy; LSM-Tree for high-write-throughput / time-series / analytics.

---

## 🧪 Test Yourself

1. What is the Write-Ahead Log and why does every database need one?
2. Cassandra is handling 500 000 writes/second with ease. What aspect of its storage engine design makes this possible?
3. A Cassandra table is experiencing very slow reads on partitions that have had many updates and deletes. What is likely happening and how do you fix it?
4. In an LSM-Tree, a DELETE doesn't actually remove the data immediately. How are deletes represented and when is the data actually removed?
5. Facebook switched their MySQL tables from InnoDB to RocksDB and reportedly used 50% less storage. Why would an LSM-Tree use less space than a B-Tree for the same data?

---

## 📚 Further Reading

- **DDIA Chapter 3** — Storage and Retrieval (the most important chapter in the book for this topic).
- [The History of RocksDB (Dhruba Borthakur, RocksDB blog)](http://rocksdb.blogspot.com/2013/11/the-history-of-rocksdb.html)
- [Cassandra Architecture — Storage Engine](https://cassandra.apache.org/doc/latest/cassandra/architecture/storage-engine.html)
- [PostgreSQL — WAL Internals](https://www.postgresql.org/docs/current/wal-internals.html)
- [LevelDB Implementation Notes](https://github.com/google/leveldb/blob/main/doc/impl.md)

---

<!-- nav:start -->

⬅️ **Previous:** [Indexing](../03-Indexing/README.md) · 🏠 [Level 2 — The Data Layer](../README.md) · ➡️ **Next:** [ACID and Transactions](../05-ACID-and-Transactions/README.md)

🧩 **See it applied in:** [27 · Distributed Key-Value Store](../../Bonus-Real-World-Architectures/27-Key-Value-Store/README.md)

<!-- nav:end -->
