# Design URL Shortener

> Given a long URL, produce a short alias (e.g. `https://tny.io/aB3kZ9`) that redirects to the original — reliably, at global scale, in milliseconds.

**Difficulty:** ⭐⭐ · **Builds on:**
[Caching](../../Level-01-Building-Blocks/03-Caching/README.md) ·
[CDN](../../Level-01-Building-Blocks/06-CDN/README.md) ·
[Databases](../../Level-01-Building-Blocks/04-Databases-SQL-vs-NoSQL/README.md) ·
[Sharding](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md) ·
[Replication](../../Level-02-Data-Layer/01-Database-Replication/README.md) ·
[Distributed Systems](../../Level-04-Distributed-Systems/README.md) ·
[CAP Theorem](../../Level-04-Distributed-Systems/01-CAP-Theorem/README.md) ·
[Scale & Reliability](../../Level-06-Scale-and-Reliability/README.md)

---

## 1. 🎯 Problem & Scope

You're building the backend for a service like TinyURL or Bitly. Users paste a long URL and get back a short 6–8 character alias. Anyone who visits that alias gets transparently redirected to the original. The core loop is simple — the engineering challenge is making it work at 100 B+ URLs and billions of daily redirects without a hiccup.

**In scope:**
- Shorten a URL (with optional custom alias and TTL)
- Redirect short URL → original URL
- Per-link click analytics (async)
- URL expiration / TTL

**Out of scope (for this case study):**
- User authentication / accounts (treat it as anonymous for now)
- Link-in-bio pages, QR codes, A/B destination testing
- Fraud / phishing detection pipeline

---

## 2. 📋 Requirements

### Functional

1. `POST /shorten` — accept a long URL and return a unique short key (6–8 chars).
2. `GET /{shortKey}` — redirect to the original URL.
3. Custom aliases — let the caller specify a preferred key (e.g. `my-sale`).
4. Expiration — optional TTL; expired links return 410 Gone.
5. Analytics — track click count, referrer, geo, timestamp (eventually consistent is fine).

### Non-Functional

| Property | Target |
|---|---|
| Availability | 99.99 % uptime (≤ 52 min downtime/yr) |
| Redirect latency | [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) < 50 ms globally |
| Durability | Zero URL loss once written |
| Write latency | p99 < 200 ms |
| Read:write ratio | ~100 : 1 (reads dominate) |
| Short key uniqueness | Guaranteed — no collision in the face of 100 B records |
| Security | Short keys must not be guessable/enumerable |

---

## 3. 🧮 Capacity Estimation

Let's size a mid-sized production service, not a toy.

### Traffic

```
Write (shorten) QPS:
  100 M new URLs / day
  = 100,000,000 / 86,400 s
  ≈ 1,160 writes/s  →  round to ~1,200 writes/s

Read (redirect) QPS:
  Read:Write ratio = 100:1
  = 1,200 × 100
  = 120,000 reads/s  →  ~120 K reads/s peak
```

### Storage

```
Per URL record (rough):
  short_key   :   8 bytes
  long_url    : 512 bytes (avg; max 2 KB)
  user_id     :   8 bytes
  created_at  :   8 bytes
  expires_at  :   8 bytes
  ─────────────────────────
  total       : ~544 bytes  →  round to 600 bytes

URLs stored per year:
  100 M writes/day × 365 days = 36.5 B URLs

Storage per year:
  36.5 B × 600 bytes = 21.9 TB/yr  →  ~22 TB/yr
  With 3× replication: 66 TB/yr of raw disk
```

### Bandwidth

```
Write bandwidth:
  1,200 writes/s × 600 bytes = ~720 KB/s  (negligible)

Read bandwidth (redirect response is tiny — just a Location header):
  120,000 reads/s × 200 bytes (response headers) = ~24 MB/s egress
```

### Cache sizing

```
80/20 rule: 20% of URLs get 80% of traffic.
  Active URL set ≈ 20% of daily writes
  = 20% × 100 M = 20 M URLs/day cached

  20 M × 600 bytes = 12 GB of hot data
  → A single Redis cluster with 32 GB RAM covers the hot set comfortably.
```

**Ballpark summary:** ~1.2 K writes/s, ~120 K reads/s, ~22 TB new storage/year, ~12 GB working set in cache.

---

## 4. 🔌 API Design

### POST /shorten

**Request**
```http
POST /shorten
Content-Type: application/json

{
  "long_url": "https://www.example.com/very/long/path?q=something&ref=newsletter",
  "custom_alias": "summer-sale",   // optional
  "ttl_seconds": 2592000           // optional — 30 days
}
```

**Response 201 Created**
```json
{
  "short_url": "https://tny.io/summer-sale",
  "short_key": "summer-sale",
  "long_url": "https://www.example.com/very/long/path?q=something&ref=newsletter",
  "expires_at": "2026-07-24T00:00:00Z"
}
```

**Errors:** 400 Invalid URL · 409 Alias taken · 422 Alias violates policy (reserved word, too long)

---

### GET /{shortKey}

**Request**
```http
GET /aB3kZ9 HTTP/1.1
Host: tny.io
```

**Response 302 Found**
```http
HTTP/1.1 302 Found
Location: https://www.example.com/very/long/path?q=something&ref=newsletter
Cache-Control: no-store
```

*See Deep Dive §7.2 for the 301 vs 302 decision.*

**Errors:** 404 Not found · 410 Gone (expired)

---

### GET /analytics/{shortKey}

```json
{
  "short_key": "aB3kZ9",
  "total_clicks": 183429,
  "unique_visitors": 94210,
  "top_countries": ["US", "IN", "GB"],
  "clicks_last_24h": 4201
}
```

---

## 5. 🗄️ Data Model

### URLs table (primary store)

| Column | Type | Notes |
|---|---|---|
| `short_key` | `VARCHAR(16)` PK | The generated or custom alias |
| `long_url` | `TEXT` | Up to 2 KB |
| `user_id` | `BIGINT` | NULL for anonymous |
| `created_at` | `TIMESTAMP` | UTC |
| `expires_at` | `TIMESTAMP` | NULL = never |
| `is_active` | `BOOLEAN` | Soft-delete / manual disable |

**Index:** `short_key` is the primary key — all reads are point lookups, no range scans needed.

### Click events table (analytics, write-heavy)

| Column | Type | Notes |
|---|---|---|
| `event_id` | `UUID` | |
| `short_key` | `VARCHAR(16)` | FK |
| `clicked_at` | `TIMESTAMP` | |
| `referrer` | `TEXT` | |
| `country` | `CHAR(2)` | Geo-resolved |
| `user_agent` | `TEXT` | |

### Pre-generated keys table (Key Generation Service)

| Column | Type | Notes |
|---|---|---|
| `key` | `VARCHAR(8)` PK | |
| `is_used` | `BOOLEAN` | |

---

### Storage choice & justification

**URLs → Cassandra (or DynamoDB)**

The access pattern is 100% point lookups by `short_key`. You never need joins, transactions across rows, or complex queries. Cassandra gives you:
- Linear write scalability via [consistent hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md) (see [Sharding](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md))
- Tunable consistency — you can write at `QUORUM` for durability and read at `LOCAL_ONE` for speed
- Multi-region replication built-in

A relational DB (Postgres, MySQL) works fine at smaller scale but becomes a sharding headache above ~1 TB. If your team runs Postgres already, use it with a hash-sharded extension (Citus) and revisit at 10× scale.

**Click events → Apache Kafka → ClickHouse (or BigQuery)**

Click events are write-heavy (120 K events/s) and queried with aggregations (GROUP BY country, day). Stream them through Kafka so the redirect path is never blocked by analytics writes, then land them in a columnar OLAP store for cheap GROUP BY performance. See [Event-Driven Architecture](../../Level-05-Architecture-Patterns/02-Event-Driven-Architecture/README.md).

**Cache → Redis**

12 GB working set, sub-millisecond reads, TTL support built-in, cluster mode for horizontal scale. See [Caching](../../Level-01-Building-Blocks/03-Caching/README.md).

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    User(["👤 User / Browser"])
    CDN["☁️ CDN Edge<br/>(CloudFront / Fastly)"]
    LB["⚖️ Load Balancer<br/>(Layer 7)"]

    subgraph APP["Application Layer (stateless, auto-scaled)"]
        API1["API Server 1"]
        API2["API Server 2"]
        APIn["API Server N"]
    end

    KGS["🔑 Key Generation<br/>Service (KGS)"]
    Redis["⚡ Redis Cluster<br/>(Hot URL cache)"]
    Cassandra["🗄️ Cassandra Cluster<br/>(URL store)"]
    Kafka["📨 Kafka<br/>(Click event bus)"]
    Analytics["📊 ClickHouse<br/>(Analytics store)"]
    Worker["⚙️ Analytics<br/>Consumer Workers"]

    User -->|"GET /aB3kZ9"| CDN
    CDN -->|"Cache HIT<br/>(301 only)"| User
    CDN -->|"Cache MISS"| LB
    LB --> API1 & API2 & APIn
    API1 -->|"Cache lookup"| Redis
    Redis -->|"Cache HIT → return URL"| API1
    API1 -->|"Cache MISS → read"| Cassandra
    Cassandra -->|"Return long_url"| API1
    API1 -->|"Write-back to cache"| Redis
    API1 -->|"302 redirect"| User

    User -->|"POST /shorten"| LB
    API1 -->|"Fetch pre-built key"| KGS
    KGS -->|"Return unused key"| API1
    API1 -->|"Write URL record"| Cassandra
    API1 -->|"Warm cache"| Redis

    API1 -->|"Async: publish click event"| Kafka
    Kafka --> Worker
    Worker -->|"Batch insert"| Analytics

    classDef cache fill:#fef9c3,stroke:#ca8a04,color:#000
    classDef db fill:#dbeafe,stroke:#2563eb,color:#000
    classDef infra fill:#f0fdf4,stroke:#16a34a,color:#000
    classDef stream fill:#fce7f3,stroke:#db2777,color:#000
    classDef app fill:#f5f3ff,stroke:#7c3aed,color:#000
    classDef user fill:#fff7ed,stroke:#ea580c,color:#000

    class Redis cache
    class Cassandra,Analytics db
    class CDN,LB,KGS infra
    class Kafka,Worker stream
    class API1,API2,APIn app
    class User user
```

*Caption: Notice the three separate paths — redirects served from Redis before Cassandra (a CDN hit happens only with 301), shortens drawing keys from KGS, and click events flowing asynchronously through Kafka to ClickHouse.*

### Request Flow Walk-through

**Redirect (read path — the hot path):**
1. Browser hits `GET tny.io/aB3kZ9`. CDN edge checks its cache.
2. **CDN HIT** (for 301 redirects) — browser is redirected immediately, zero origin traffic. Otherwise, CDN forwards to the [Load Balancer](../../Level-01-Building-Blocks/02-Load-Balancing/README.md).
3. Load balancer routes to any [stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md) API server (L7, round-robin or least-connections).
4. API server checks **Redis** for `aB3kZ9`.
5. **Redis HIT** — returns the long URL, server emits a 302 redirect response. Also publishes a click event to Kafka asynchronously (fire-and-forget).
6. **Redis MISS** — API server queries Cassandra by primary key. Sub-millisecond on a local replica. Writes result back to Redis (cache-aside), then responds and publishes the click event.

**Shorten (write path):**
1. Client POSTs `{ long_url, custom_alias?, ttl? }` to any API server.
2. If no custom alias: API server calls KGS to fetch a pre-generated, guaranteed-unique key.
3. If custom alias: validate format, check uniqueness directly in Cassandra (lightweight transaction / CAS).
4. Write the URL row to Cassandra at QUORUM consistency.
5. Warm the Redis cache immediately (optional — avoids a cold read on the first redirect).
6. Return the short URL to the caller.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: What Happens on a Click

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/01-URL-Shortener/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Nobody clicked it lately.** A visitor clicks tny.io/aB3kZ9. It is an old link, so Redis has no copy any more. The load balancer in front of the API servers is not drawn.

1. **Somebody clicks.** The CDN has no copy of this redirect. It passes the request on to an API server.
2. **Look in Redis first.** The API server looks in Redis, a fast cache in memory. The link is not there.
3. **Find the long URL.** Cassandra knows every link. The API server gets the long URL and leaves a copy in Redis.
4. **Send the browser on.** 302 means: for now, go to this other address. The browser opens the long URL.
5. **Count the click.** The API server also sends a click event to Kafka. The visitor does not wait for that.

*Why does the API server leave a copy in Redis?* A few links get most of the clicks. About 12 GB of memory hold the popular ones, so most clicks are answered without Cassandra. A copy costs almost nothing, even if nobody ever clicks this link again.

**Another visitor clicks.** The short link tny.io/aB3kZ9 was clicked a moment ago, so Redis has a copy of it. Redirects are sent with status 302 and “no-store”, which means: do not keep this.

1. **All the way again.** The CDN was not allowed to keep the answer. So the click travels to an API server again.
2. **Redis has it.** Redis returns the long URL from memory. Cassandra is not asked. This way it is spared most of the 120,000 clicks per second.
3. **Redirect and count.** The visitor is sent on, and a second click event goes to Kafka.

*With a 302 every click reaches your servers. What is good about that?* You can count each click, and you stay in control. If the owner changes the target, the service also replaces the copy in Redis, and the next click goes to the new page. The price is that your servers must be able to carry every single click.

**301 instead of 302.** The short link service now answers with status 301 and allows browsers and the CDN to keep the answer for a long time. Redis and Cassandra are not drawn.

1. **The first click.** The first click travels to the API server, which sends a click event to Kafka.
2. **Moved for good.** 301 means: moved for good. The answer travels through the CDN to the browser, and both keep a copy.
3. **The same person clicks again.** The browser opens the long URL at once, from its own cache. Nobody else notices this click.
4. **Someone else clicks.** For Browser B the CDN has the answer. Three real clicks, and only one of them was counted.

*When is 301 the better choice, and what does it cost?* It is right when speed counts more than statistics and the target stays the same. If the target changes later, browsers with the old answer keep going to the old page. Bitly takes a middle way: a 301 that may be kept for only 90 seconds.

**The statistics fail.** Every redirect also produces a click event. Workers collect the events from Kafka and write them into ClickHouse, the database for the statistics. The CDN and the link stores are not drawn.

1. **A click is answered.** The visitor gets the redirect right away. The click event goes to Kafka.
2. **Workers do the counting.** Workers fetch new events and write them into ClickHouse in batches. The click shows up in the statistics.
3. **ClickHouse is down.** The redirect works as before. The new event waits in Kafka, because the workers cannot write now.
4. **Catching up.** ClickHouse is back. The workers continue where they stopped, and the numbers are right again.

*What if the API server wrote each click into ClickHouse itself?* Then each visitor would wait for the statistics, about 5 to 20 ms per click. If ClickHouse were slow or down, the redirects would suffer too. With Kafka in between, only the numbers on the dashboard are late for a while.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Short-Key Generation — the Hardest Part

Generating a globally unique, short, non-guessable key is the central problem. Three strategies:

#### Option A — Hash + truncate

```
MD5(long_url) → 128-bit hash
Take first 41 bits → base62 encode → 7-char key
```

Simple, but collisions are guaranteed at scale (birthday paradox). You'd need a retry loop: hash, check DB, if taken hash with a salt and retry. Under heavy write load this creates unpredictable latency spikes and DB read pressure on the write path.

#### Option B — Auto-increment counter + base62 encode

```
Global counter:  1, 2, 3, … N
base62(N)     : "1", "2", … "aB3kZ9" (7 chars handles 3.5 T values)
```

Zero collisions. But a single-node counter is a write bottleneck and SPOF. You can use a distributed counter (Zookeeper, etcd) or range pre-allocation (each API server claims a range of 10,000 IDs), but this adds operational complexity and the keys are sequential — enumerable by an attacker.

#### Option C — Key Generation Service (KGS) ✅ Recommended

```mermaid
flowchart LR
    KGS_DB[("🗄️ KGS Key Pool<br/>(used / unused)")]
    KGS["🔑 KGS<br/>(1 or 2 nodes)"]
    Mem["📦 In-memory buffer<br/>(10 K keys per node)"]
    API["API Servers"]

    KGS -->|"Bulk mark used +<br/>load into memory"| Mem
    KGS_DB -->|"Pre-generated keys<br/>(offline batch job)"| KGS_DB
    KGS -->|"SELECT unused keys<br/>UPDATE is_used=true"| KGS_DB
    API -->|"getKey() RPC"| KGS
    KGS -->|"Return key from buffer"| API

    classDef kgs fill:#fef9c3,stroke:#ca8a04,color:#000
    classDef db fill:#dbeafe,stroke:#2563eb,color:#000
    classDef api fill:#f5f3ff,stroke:#7c3aed,color:#000

    class KGS,Mem kgs
    class KGS_DB db
    class API api
```

*Caption: Notice that API servers only pop keys from the KGS in-memory buffer; the key-pool database is touched only when KGS claims a new batch.*

A background job keeps a few days' worth of unused keys ahead of demand in a dedicated DB table: random 7-char base62 strings drawn from the ~3.5 T possible, de-duplicated against keys already issued. (Generating all 3.5 T up front would cost tens of terabytes for no benefit.) KGS loads batches of 10 K keys into memory, marking them used in the DB atomically (CAS / two-phase). API servers request a key via a cheap RPC — it's just a memory pop, no DB touch on the hot write path.

**Failure handling:**
- KGS holds keys in RAM: a crash loses at most one in-memory batch (10 K keys) — acceptable.
- Run 2 KGS nodes in active-active, each with non-overlapping key ranges claimed from DB.
- Key pool exhaustion: a Prometheus alert fires when unused key count < 10 M; the batch job runs nightly to refill.

**Why not UUID?** UUIDs are 128 bits — the resulting URL would be 22 base62 chars. That defeats the purpose.

---

### 7.2 301 vs 302 Redirects — Caching Implications

```mermaid
flowchart LR
    B1["Browser A<br/>(first visit)"]
    B2["Browser A<br/>(second visit)"]
    Origin["Origin Server"]

    B1 -->|"GET /aB3kZ9"| Origin
    Origin -->|"301 Moved Permanently<br/>Location: long_url"| B1
    B2 -.->|"Browser cache HIT —<br/>never hits server again"| B2

    B3["Browser B<br/>(first visit)"]
    B4["Browser B<br/>(second visit)"]
    Origin2["Origin Server"]

    B3 -->|"GET /aB3kZ9"| Origin2
    Origin2 -->|"302 Found<br/>Location: long_url"| B3
    B4 -->|"GET /aB3kZ9 (again)"| Origin2
    Origin2 -->|"302 Found"| B4

    style B2 fill:#f0fdf4,stroke:#16a34a,color:#000
    style B4 fill:#fef2f2,stroke:#dc2626,color:#000
```

*Caption: Compare the two browsers — after a 301 the repeat visit never reaches the server, while every 302 repeat visit hits origin again.*

| | 301 Permanent | 302 Temporary |
|---|---|---|
| Browser caches | Yes — client skips server forever | No — every click hits origin |
| CDN caches | Yes (with Cache-Control) | No (by default) |
| Click analytics | Undercounts (browser-side redirect) | Accurate every time |
| Server load | Very low after warm-up | Full QPS hits origin |
| URL update possible? | No (browser ignores new destination) | Yes (replace the Redis copy too) |

**The right answer depends on your use case:**
- If you need accurate analytics → use **302**. The load is manageable with stateless API servers + Redis.
- If you want maximum performance and don't care about analytics → use **301** with a long `Cache-Control: max-age`.
- Bitly uses **301** for standard links but with a short, private cache lifetime (`Cache-Control: private, max-age=90`) so repeat clicks still reach its servers for analytics.
- If you care about both: serve **302** initially, collect analytics via an async beacon or edge function, then optionally upgrade to 301 after the first N clicks.

---

### 7.3 Collision & Consistency — Custom Aliases

Custom aliases race: two users posting `summer-sale` simultaneously must not both succeed. Cassandra's **Lightweight Transaction (LWT)** solves this:

```sql
INSERT INTO urls (short_key, long_url, created_at)
VALUES ('summer-sale', 'https://...', now())
IF NOT EXISTS;
```

This is a Paxos-backed CAS — only one writer wins. The loser gets a 409 Conflict response. An LWT costs about four round trips between replicas (Paxos prepare, read, propose, commit) instead of one, so expect several times the latency of a regular write — acceptable for the rare custom-alias write path.

For generated keys, there are no collisions by construction (KGS guarantees uniqueness), so you skip the LWT overhead entirely.

---

### 7.4 URL Expiration & Cleanup

Expiration has two parts:

**Serving expired links:** API servers check `expires_at` on every cache-miss DB read and return 410 Gone if expired. Redis TTL is set to match `expires_at` so cached entries auto-evict. No scan needed on the read path.

**Storage reclamation:** Cassandra cannot run `DELETE … WHERE expires_at < now()` (it has no way to find those rows without scanning the whole table), so use its native TTL instead: write each expiring row with `USING TTL <seconds>` and Cassandra removes it on its own. Expired cells become tombstones that ordinary compaction purges after `gc_grace_seconds` (10 days by default); for TTL-heavy tables, Time Window Compaction drops whole expired SSTables cheaply.

Reclaimed `short_key` values can be returned to the KGS key pool (mark `is_used = false`) if you want to reuse 7-char space, or simply left retired (3.5 T keys is ~95 years at 36.5 B new URLs/yr).

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Concern | Bottleneck | Solution |
|---|---|---|
| Hot keys | A viral short URL hammers one Redis node | Redis cluster consistent hashing distributes; with 301 redirects the CDN also caches them at the edge, and most traffic never reaches Redis |
| Write throughput | Cassandra nodes at capacity | Add nodes — Cassandra scales linearly. Or batch writes with a write buffer queue. |
| KGS single point of failure | KGS crashes, writes stall | Active-active KGS pair with non-overlapping key ranges; client retries with exponential backoff |
| Analytics write spike | Kafka consumer lag grows | Add Kafka partitions + more consumer workers; ClickHouse handles batched inserts well |
| Cache stampede on popular new URL | First redirect floods DB | Probabilistic early expiration (PER) or a "lock and load" pattern — first miss acquires a [distributed lock](../../Level-04-Distributed-Systems/08-Distributed-Locking/README.md), fetches DB, warms cache; others spin briefly |
| Region failure | Single-region Cassandra goes down | Multi-region Cassandra replication (NetworkTopologyStrategy, RF=3 per region); LB fails over to healthy region. See [Multi-Region](../../Level-06-Scale-and-Reliability/06-Multi-Region-and-Geo-Distribution/README.md) |
| DB overload during cold start | Cache is empty after deploy | Pre-warm cache from a recent DB snapshot on startup; or accept briefly elevated DB load post-deploy with [circuit breaker](../../Level-05-Architecture-Patterns/06-Resilience-Patterns/README.md) protecting the DB |

---

## 9. ⚖️ Trade-offs & Alternatives

### Hashing vs KGS

| | Hash + truncate | KGS |
|---|---|---|
| Complexity | Low | Medium (extra service) |
| Collision risk | Yes (birthday paradox at scale) | Zero by construction |
| Write path DB reads | Yes (collision check) | No |
| Statefulness | Stateless | Stateful (key pool) |
| Verdict | OK for prototypes | Production choice |

### SQL vs NoSQL for URL store

| | PostgreSQL | Cassandra |
|---|---|---|
| Schema flexibility | High (FK, constraints) | Low (denormalized) |
| Point-lookup perf | Excellent with index | Excellent (primary key) |
| Horizontal scale | Hard (sharding needed) | Native |
| Ops complexity | Lower (familiar) | Higher |
| Sweet spot | < 500 GB, single region | Multi-TB, multi-region |

### 301 vs 302 (see Deep Dive 7.2)

For most analytics-first products, **302 + CDN edge analytics** is the sweet spot — an edge function answers the redirect and counts the click, so you get accurate counts without hammering origin.

### Synchronous vs Asynchronous Analytics

Writing click events synchronously on the redirect path adds ~5–20 ms and risks redirect failures if the analytics DB is slow. Async Kafka decouples concerns cleanly: redirects stay fast and the analytics pipeline can lag by seconds without user impact. The trade-off is eventual consistency in dashboards — typically fine.

---

## 10. 🌐 How It's Actually Done

**Bitly** is built as many small services connected by asynchronous messaging — it created and open-sourced the NSQ message queue to carry click events between them. The redirect path does the bare minimum; analytics, spam checks, and everything else happen off the queue. That is the same split this design makes between the redirect and the analytics pipeline.

**TinyURL** (2002) is the original. Its early links were handed out roughly in sequence, which made them short but guessable — the reason this design issues unpredictable keys instead.

**Twitter's t.co** wraps every link posted to the platform. Its main purposes are safety (each click passes through Twitter, so a link later found to be malicious can be blocked for everyone) and measurement. It is also why any URL counts as a fixed 23 characters toward the length of a post.

**Relevant engineering posts:**
- High Scalability — "Bitly: Lessons Learned Building a Distributed System that Handles 6 Billion Clicks a Month" (2014)
- AWS Compute Blog — "Building a serverless URL shortener app without AWS Lambda" (2020; API Gateway + DynamoDB)

**The [serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md) alternative:** API Gateway → Lambda → DynamoDB handles the MVP in an afternoon. DynamoDB's on-demand pricing and auto-scaling make it appealing for unpredictable traffic. The catch: cold starts add 50–200 ms on the redirect path and Lambda has a 15-min max execution limit (irrelevant here but illustrates serverless constraints).

---

## 11. 📝 Summary

### 30-second recap

A URL shortener is deceptively simple on the surface but forces you to make careful decisions at every layer:

- **Key generation:** Don't use hashing (collisions). Use a Key Generation Service that pre-generates base62 keys offline and hands them out atomically — zero collisions, zero DB round-trips on the write hot path.
- **Read path:** 302 redirect + Redis cache. The working set is only ~12 GB. Cache hit rates above 95% are realistic, dropping Cassandra load to a tiny fraction of total QPS. With 301, the browser and the CDN answer repeat clicks, at the price of accurate analytics.
- **Analytics:** Async via Kafka so the redirect is never blocked. A columnar store (ClickHouse) makes GROUP BY aggregations fast and cheap.
- **Expiration:** Redis TTL handles cache auto-eviction; Cassandra's native TTL reclaims DB storage.
- **Custom aliases:** Cassandra Lightweight Transactions (CAS) prevent race conditions using Paxos, at roughly four times the round trips of a normal write — only needed on the rare custom-alias write path.

### What made this one hard

The challenge isn't any single component — it's the **read:write skew** (100:1) forcing you to build an aggressive, multi-layer caching strategy, combined with the **uniqueness requirement** at 100 B+ scale where simple hashing breaks down. Add the nuance of 301 vs 302 (performance vs analytics accuracy), the global low-latency requirement driving multi-region replication, and the thundering-herd problem on viral links — and you have a case study that touches nearly every distributed systems concept in the curriculum.

---

<!-- nav:start -->

⬅️ **Previous:** [All designs (overview)](../README.md) · ➡️ **Next:** [02 · Pastebin](../02-Pastebin/README.md)

<!-- nav:end -->
