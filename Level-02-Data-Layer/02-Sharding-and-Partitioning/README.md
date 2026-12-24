# Sharding and Partitioning

> **Sharding** (also called horizontal partitioning) is the technique of splitting a large dataset across multiple database nodes so that each node holds only a subset of the data, enabling the system to scale writes and storage beyond what a single machine can handle.

**Level:** 2 · **Topic:** 2 · **Prerequisites:** [Database Replication](../01-Database-Replication/README.md) · [Caching](../../Level-01-Building-Blocks/03-Caching/README.md)

---

## 🎯 The Problem

Your e-commerce platform has grown to 500 million users and 2 billion orders. Your single Postgres primary can't keep up:

- The database is 8 TB — it won't fit on any single affordable server.
- Write throughput has hit the ceiling at ~10 000 writes/second.
- Even with read replicas (Topic 01), they all have to replicate the full 8 TB dataset.

Replication copies the entire dataset to every node. That solves reads and availability — but it doesn't help when the dataset is too large or writes are too frequent. You need to **split** the data, not copy it.

---

## 🌍 Real-World Analogy

Imagine a phone book for a city of 10 million people. No single book can hold all the names legibly. The city splits it: one volume for A–F, another for G–M, another for N–Z. Each volume lives in a different library. When you want to look up "Johnson," you go straight to the G–M library — you never touch the other two. That's **range partitioning**.

Alternatively, the city assigns each person a number based on the last digit of their phone number and puts them in one of 10 buildings. This is **hash partitioning**.

---

## 🧠 Core Idea

Sharding has three moving parts:

1. **Partition key (shard key):** the field(s) used to decide which shard a row belongs to.
2. **Partitioning strategy:** the rule that maps a key to a shard.
3. **Routing layer:** the component that knows which shard holds which data and routes queries to the right place.

The goal: every query touches exactly one shard (or as few as possible).

---

## 📊 How It Works

### The Big Picture

```mermaid
flowchart TD
    App[Application] --> Router[Shard Router / Proxy]
    Router -->|user_id 0-33M| S1[(Shard 1<br/>DB Node 1)]
    Router -->|user_id 34M-66M| S2[(Shard 2<br/>DB Node 2)]
    Router -->|user_id 67M-100M| S3[(Shard 3<br/>DB Node 3)]

    style App fill:#e0e7ff,color:#000
    style Router fill:#fde68a,color:#000
    style S1 fill:#bbf7d0,color:#000
    style S2 fill:#bbf7d0,color:#000
    style S3 fill:#bbf7d0,color:#000
```

*Caption: A shard router (or application-level logic) maps each request to the correct DB node based on the shard key.*

---

### Strategy 1 — Range Partitioning

Divide the key space into contiguous ranges. Each shard owns a range.

| Shard | Key Range |
|-------|-----------|
| Shard 1 | user_id 1 → 33 333 333 |
| Shard 2 | user_id 33 333 334 → 66 666 666 |
| Shard 3 | user_id 66 666 667 → 100 000 000 |

**Advantage:** range queries are efficient — with the shards below, "find all orders from Jan 1–5" hits one shard.

**Problem:** **hotspots**. If your key is a timestamp, all new writes go to the shard for "now" while older shards sit idle.

```mermaid
flowchart LR
    Writes["Writes (all recent)"] -->|overwhelmed| S3[(Shard 3<br/>Jan 15–now 🔥)]
    S1[(Shard 1<br/>Jan 1–5 ❄️)]
    S2[(Shard 2<br/>Jan 6–14 ❄️)]

    style Writes fill:#fecaca,color:#000
    style S3 fill:#fecaca,color:#000
    style S1 fill:#e0e7ff,color:#000
    style S2 fill:#e0e7ff,color:#000
```

*Caption: Range partitioning by timestamp creates a "hot" shard for recent data while older shards are idle.*

---

### Strategy 2 — Hash Partitioning

Apply a hash function to the key; the result (mod N shards) determines the shard.

```
remainder = hash(user_id) % N    # 0 → Shard 1, 1 → Shard 2, ..., N-1 → Shard N
```

```mermaid
flowchart TD
    Key["user_id = 12345"] --> Hash["hash(12345) = 7890 % 3 = 0"]
    Hash --> S1[(Shard 1<br/>remainder 0)]
    Key2["user_id = 12346"] --> Hash2["hash(12346) = 5321 % 3 = 2"]
    Hash2 --> S3[(Shard 3<br/>remainder 2)]

    style Key fill:#e0e7ff,color:#000
    style Key2 fill:#e0e7ff,color:#000
    style Hash fill:#fde68a,color:#000
    style Hash2 fill:#fde68a,color:#000
    style S1 fill:#bbf7d0,color:#000
    style S3 fill:#bbf7d0,color:#000
```

*Caption: Hashing distributes writes evenly but makes range queries expensive (they'd hit all shards).*

**Advantage:** even distribution of writes — no hot shards, as long as no single key is very busy (see the celebrity problem in Pitfall 1).

**Problem:** range queries require hitting every shard ("scatter-gather"). Adding/removing shards requires rehashing most keys (see consistent hashing below).

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Which Shard Gets the Order?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-02-Data-Layer/02-Sharding-and-Partitioning/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Split by date.** The orders no longer fit on one machine, so three shards hold a part each. The shard key is the date: every shard owns a range of days.

1. **A new order.** Today is January 20. The router looks at the date and picks the shard that owns this day.
2. **The shop gets busy.** Every new order has today’s date, so all of them go to Shard 3. The other two have nothing to do.
3. **A question about old days.** This is the strength of ranges. Days that follow each other mostly lie on the same shard, so here only one shard has to answer.

*Would a fourth shard help against the hot spot?* It would only move it. Whichever shard owns today gets all new orders, however many shards there are. The number of machines is not the problem, the key is. A key that always grows, like a date, sends all new writes to one place.

**Split by hashed user ID.** A shop splits its orders over three machines, called shards. A hash turns the user ID into a number that looks random. Divided by 3, its remainder names the shard.

1. **An order by user 12345.** The hash of 12345 is 7890. Divided by 3 it leaves 0 (written 7890 % 3 = 0), and that means Shard 1.
2. **An order by user 12346.** The IDs are neighbours, but the orders end up on different shards. The hash mixes everything up.
3. **The shop gets busy.** Many different users order at the same time, and the hash spreads them evenly. No shard is overloaded.
4. **A question about old days.** The router asks every shard and puts the parts together. This is called scatter-gather.

*Why can the user ID still be a good key for a shop?* Most queries of a shop are about one user: my orders, my address. The router can hash that ID and ask a single shard. Choose the key by the question you ask most often, and accept that rarer questions cost more.

**One very popular user.** A social network, also split by hashed user ID. The posts of user 12345, a star, live on Shard 1. Now everybody reacts to them.

1. **One like.** The router hashes the user ID 12345, divides by 3 and gets the remainder 0. That is Shard 1.
2. **Likes for the star.** The same key has the same hash, so every like goes to Shard 1. Hashing spreads keys, but not a single busy key.
3. **The key gets a suffix.** The app adds a random ending to this one key. Now there are many keys, and their hashes spread over the shards.
4. **Reading costs more now.** The likes lie on all shards, so a reader has to ask all of them. The writes are spread out now, but every read costs more.

*Why not add a random ending to every key?* Then every read, also for quiet users, would have to collect its parts from many shards. That cost pays off only for the few keys that overload a shard. If a key is mostly read and not written, a cache in front of the shard is simpler.

</details>

<!-- flow:end -->

---

### Strategy 3 — Consistent Hashing

A more sophisticated variant of hash partitioning used in distributed caches and leaderless databases (Dynamo, Cassandra). Nodes and keys are placed on a virtual **ring**. Each key is assigned to the nearest node clockwise on the ring. When a node is added or removed, only the keys between it and its predecessor move — roughly `1/N` of total keys.

```mermaid
flowchart LR
    subgraph Ring["Hash Ring (0 → 2^32)"]
        direction TB
        A["0°<br/>Node A"] --> B["90°<br/>Node B"]
        B --> C["180°<br/>Node C"]
        C --> D["270°<br/>Node D"]
        D --> A
    end
    K1["Key 'user:42'<br/>hash=45°<br/>→ Node B"] -.-> B
    K2["Key 'user:99'<br/>hash=170°<br/>→ Node C"] -.-> C

    style A fill:#fde68a,color:#000
    style B fill:#fde68a,color:#000
    style C fill:#fde68a,color:#000
    style D fill:#fde68a,color:#000
    style K1 fill:#e0e7ff,color:#000
    style K2 fill:#e0e7ff,color:#000
```

*Caption: The arrows between the nodes show their order around the ring, not traffic. Keys map to the next node clockwise. Adding a node only migrates keys between it and its predecessor.*

See also: [Consistent Hashing](../08-Consistent-Hashing/README.md) for the full treatment (virtual nodes, replication, bounded loads), and [Caching](../../Level-01-Building-Blocks/03-Caching/README.md) for the caching context of this algorithm.

---

### Strategy 4 — Directory / Lookup Table

A separate service (directory) explicitly maps each key to its shard. Maximum flexibility — you can move individual users to different shards.

```
directory_service.lookup("user_id:42") → Shard 7
```

**Advantage:** no constraints on key distribution; easy rebalancing without rehashing.

**Problem:** the directory is a single point of failure and a potential bottleneck. Usually cached aggressively.

---

## 🔧 Types / Variations / Strategies

| Strategy | Distribution | Range Queries | Rebalancing Cost | Use When |
|----------|-------------|---------------|-----------------|----------|
| Range | Uneven (hotspot risk) | Cheap (1 shard) | Low | Time-series, ordered scans |
| Hash | Even | Expensive (all shards) | High (full rehash) | Random access, even load |
| Consistent Hash | Even | Expensive | Low (1/N keys move) | Distributed caches, DHTs |
| Directory | Manual | Depends on design | Very low | Need full control, infrequent rebalancing |

---

## 🏢 Real-World Examples

- **Instagram (PostgreSQL sharding):** sharded by `user_id` using a custom logical sharding layer on top of Postgres. several thousand logical shards (Postgres schemas) mapped onto a much smaller number of physical servers.
- **Cassandra (consistent hashing):** each row's partition key is hashed onto a ring. Every cluster node owns a token range. Adding a node bootstraps it by streaming just the affected token ranges (then `nodetool cleanup` on the old owners).
- **MongoDB (range + hash):** supports both range and hashed shard keys via the `mongos` router. The config server stores the chunk map (a form of directory service).
- **Discord (Cassandra):** stores billions of messages sharded by `(channel_id, bucket)` where `bucket = timestamp / 10_days`. The bucket prevents any single channel from creating unbounded partition growth.
- **Vitess (YouTube/GitHub):** a MySQL sharding middleware that handles routing, resharding, and query rewriting for horizontally scaled MySQL clusters.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Horizontal write scaling beyond one machine | Cross-shard queries (joins, aggregations) are slow or impossible |
| Dataset can exceed single-machine storage | Shard key choice is hard to change later |
| Failure of one shard affects only a subset of data | Uneven key distribution creates hotspots |
| Combine with replication for both scaling and HA | Transactions across shards require distributed transactions (expensive) |
| Lower index size per shard = faster queries | Operational complexity multiplied by shard count |

---

## ✅ When to Use / ❌ When NOT to Use

**Use sharding when:**
- Your dataset won't fit on a single node (storage ceiling).
- Write throughput has exceeded what a single primary can handle.
- You need true horizontal write scaling, not just read scaling.
- The access pattern is well-suited to a natural partition key (e.g., `user_id`, `tenant_id`).

**Don't shard when:**
- Your data fits comfortably on one server — sharding adds enormous complexity.
- Your access patterns require many cross-shard joins — you'll spend all your gains on scatter-gather.
- You haven't exhausted vertical scaling and caching yet — they're much simpler.
- You can't identify a good shard key — a bad key leads to hotspots that negate the benefits.

---

## ⚠️ Common Pitfalls

1. **Choosing the wrong shard key.** User activity is rarely uniform — some users (celebrities, viral content) generate orders of magnitude more reads/writes. A `user_id` shard for a social network means Justin Bieber's shard is 1000x hotter than average (the "celebrity problem"). Solutions: append a random suffix to the key or use a separate hot-user routing layer.

2. **Hot partition = single-shard bottleneck.** Even with hash sharding, if one key is queried millions of times per second, its shard becomes a bottleneck. This is different from uneven distribution — it's a single *key* that's hot. Cache these keys at the application layer.

3. **Cross-shard queries become scatter-gather.** `SELECT * FROM orders WHERE amount > 100` requires querying all shards and merging the results. Keep cross-shard queries rare or pre-compute aggregations.

4. **Resharding is painful.** Once live, changing the number of shards (or the shard key) requires moving data while the system is running. This is one of the most dangerous database operations. Plan your shard count with room to grow, or use consistent hashing / virtual shards that make rebalancing incremental.

5. **Foreign key constraints and joins across shards don't work.** SQL's referential integrity is per-database. Denormalize or move to an application-level integrity check.

---

## 🎤 Interview Tips

- Lead with: "Before I shard, I'd exhaust vertical scaling, caching, and read replicas — sharding is a last resort because it introduces enormous complexity."
- Name the **four strategies** and their trade-offs with a concrete example each.
- Always bring up the **hotspot problem** — interviewers want to know if you've thought about celebrity accounts / viral content.
- For system design questions involving user data (Twitter, Instagram), the natural shard key is usually `user_id` with hash partitioning + consistent hashing.
- Know that you can **combine replication + sharding**: each shard can itself be replicated for HA. This is how every production system operates.
- Reference DDIA Chapter 6 (Partitioning) — it covers range, hash, and secondary index partitioning comprehensively.

---

## 📝 TL;DR

- Sharding splits data across multiple nodes to scale storage and writes — unlike replication, which copies data to every node.
- **Partition key choice is the most critical decision** — it determines load distribution and query efficiency.
- **Range** = ordered, range-query friendly, hotspot risk. **Hash** = even distribution, range queries must ask every shard. **Consistent hashing** = easy rebalancing. **Directory** = most flexible.
- Cross-shard joins, transactions, and resharding are the painful costs.
- The "celebrity problem" (single hot key) is different from overall imbalance — solve it with caching or key salting.

---

## 🧪 Test Yourself

1. Instagram shards by `user_id`. Beyoncé has 200 million followers. When she posts a photo, what problem does this create, and how would you mitigate it?
2. You have `N=4` shards using `hash(user_id) % 4`. You add a 5th shard. What fraction of your data needs to move? How would consistent hashing improve this?
3. A query `SELECT SUM(revenue) FROM orders WHERE created_at > '2024-01-01'` runs on a system sharded by `user_id`. What happens? What's a better approach?
4. What is a "virtual node" (vnode) in consistent hashing and why does Cassandra use them?
5. You're designing a chat app. Messages need to be retrieved by `(conversation_id, timestamp)`. What's your shard key and why?

---

## 📚 Further Reading

- **DDIA Chapter 6** — Partitioning (covers range, hash, secondary index partitioning in depth).
- [Vitess Overview](https://vitess.io/docs/overview/) — see how YouTube shards MySQL.
- [Cassandra Data Partitioning](https://cassandra.apache.org/doc/latest/cassandra/architecture/dynamo.html)
- [Discord — How Discord Stores Billions of Messages](https://discord.com/blog/how-discord-stores-billions-of-messages)

---

<!-- nav:start -->

⬅️ **Previous:** [Database Replication](../01-Database-Replication/README.md) · 🏠 [Level 2 — The Data Layer](../README.md) · ➡️ **Next:** [Indexing](../03-Indexing/README.md)

🧩 **See it applied in:** [01 · URL Shortener](../../Bonus-Real-World-Architectures/01-URL-Shortener/README.md) · [06 · Twitter/X News Feed](../../Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md) · [10 · Typeahead / Autocomplete](../../Bonus-Real-World-Architectures/10-Typeahead-Autocomplete/README.md) · [18 · Distributed Cache](../../Bonus-Real-World-Architectures/18-Distributed-Cache/README.md) · [22 · Google Search](../../Bonus-Real-World-Architectures/22-Google-Search/README.md) · [23 · Distributed Counter & Analytics](../../Bonus-Real-World-Architectures/23-Distributed-Counter-Analytics/README.md) · [26 · Unique ID Generator](../../Bonus-Real-World-Architectures/26-Unique-ID-Generator/README.md) · [35 · Gaming Leaderboard](../../Bonus-Real-World-Architectures/35-Gaming-Leaderboard/README.md) · …and 12 more in the [designs index](../../Bonus-Real-World-Architectures/README.md)

<!-- nav:end -->
