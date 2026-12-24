# Connection Pooling

> A **connection pool** is a cache of pre-established database connections that applications reuse across requests, eliminating the per-request overhead of opening a new connection each time.

**Level:** 2 · **Topic:** 6 · **Prerequisites:** [ACID and Transactions](../05-ACID-and-Transactions/README.md)

---

## 🎯 The Problem

Your API server handles 10 000 HTTP requests per second. Each request executes one SQL query. Naively, each request opens a database connection, runs the query, and closes the connection.

Opening a Postgres connection costs:
- **TCP handshake:** ~1ms round-trip
- **TLS negotiation (if enabled):** ~3–5ms
- **Postgres authentication** (password hash, pg_hba.conf check): ~2–5ms
- **Process fork on Postgres side:** Postgres spawns one OS process per connection (~5–10 MB RAM each)

Total overhead: **~5–10ms per connection open**, plus the Postgres server consuming ~10 MB RAM per connection. At 10 000 requests/second you'd be opening and closing 10 000 connections every second, so the database spends more effort on handshakes and process startup than on queries. Each request also holds its connection for the setup time plus the query time: at ~20 ms per request that is ~200 connections open at once (2 GB of RAM), and any slowdown multiplies it. Postgres's default `max_connections = 100` means your app will be refused connections almost immediately.

Connection pooling solves this by reusing connections across many requests.

---

## 🌍 Real-World Analogy

Think of a taxi company. Without pooling: every customer calls for a new taxi, which is manufactured from scratch, driven to them, used once, then destroyed. Obviously insane.

With a taxi fleet (connection pool): a fixed number of taxis exist. Customers queue for the next available taxi, use it briefly, then return it to the fleet for the next customer. Manufacturing overhead happens once at fleet creation.

The pool is the fleet. Each "taxi" is a database connection. Customers are your application's requests.

---

## 🧠 Core Idea

1. At application startup, open **N connections** to the database. These stay open between requests.
2. When a request needs the database, it **borrows** a connection from the pool.
3. The request uses the connection to run its queries.
4. When done, the request **returns** the connection to the pool (does not close it).
5. The next request immediately gets a ready-to-use connection — zero handshake overhead.

The pool manages the lifecycle: creating new connections up to `max_pool_size`, validating idle connections periodically (e.g., `SELECT 1`), and destroying connections that have exceeded a max lifetime.

---

## 📊 How It Works

### The Pool Architecture

```mermaid
flowchart TD
    subgraph App["Application Servers (multiple instances)"]
        R1[Request 1]
        R2[Request 2]
        R3[Request 3]
        R4["Request 4<br/>(waiting)"]
    end

    subgraph Pool["Connection Pool — PgBouncer / HikariCP"]
        direction LR
        C1["Conn 1<br/>in use 🔄"]
        C2["Conn 2<br/>in use 🔄"]
        C3["Conn 3<br/>in use 🔄"]
        C4["Conn 4<br/>in use 🔄<br/>(another request)"]
        Q["Wait queue<br/>(R4 queued)"]
    end

    DB[(PostgreSQL<br/>max_connections=20)]

    R1 -->|borrows| C2
    R2 -->|borrows| C3
    R3 -->|borrows| C1
    R4 -->|blocked| Q

    C1 <-->|persistent| DB
    C2 <-->|persistent| DB
    C3 <-->|persistent| DB
    C4 <-->|persistent| DB

    style R4 fill:#fecaca,color:#000
    style Q fill:#fde68a,color:#000
    style C1 fill:#bfdbfe,color:#000
    style C2 fill:#bfdbfe,color:#000
    style C3 fill:#bfdbfe,color:#000
    style C4 fill:#bfdbfe,color:#000
    style DB fill:#fde68a,color:#000
```

*Caption: The pool holds a small number of persistent DB connections. Many app requests share them. Request 4 waits because all connections are busy.*

---

### Pool Sizing Math

Getting pool size right is critical. Too small: requests wait (latency spikes). Too large: you overwhelm the database.

A widely-used rule of thumb from the HikariCP documentation:

```
pool_size = (core_count * 2) + effective_spindle_count
```

For a database server with 8 CPU cores and SSDs (spindle_count ≈ 1):
```
pool_size = (8 * 2) + 1 = 17 connections
```

Why so small? Databases are I/O bound, not CPU bound, during query execution. More connections than the CPU can handle simultaneously just create context-switching overhead. Empirical data from HikariCP shows that a Postgres server with 8 cores handles throughput optimally with ~17–20 connections, even under thousands of concurrent app requests.

For a 3-node app cluster, each node would have:
```
per_node_pool_size = total_pool / node_count = 17 / 3 ≈ 6 connections per node
```

**Total connections that hit Postgres:**
```
total = app_node_count × per_node_pool_size = 3 × 6 = 18
```

This stays comfortably under Postgres's default `max_connections = 100`.

```mermaid
flowchart LR
    subgraph AppCluster["App Cluster (3 nodes × pool_size=6)"]
        A1["App Node 1<br/>6 connections"]
        A2["App Node 2<br/>6 connections"]
        A3["App Node 3<br/>6 connections"]
    end

    DB[(Postgres<br/>total=18 connections<br/>max=100)]

    A1 --> DB
    A2 --> DB
    A3 --> DB

    style DB fill:#fde68a,color:#000
    style A1 fill:#bbf7d0,color:#000
    style A2 fill:#bbf7d0,color:#000
    style A3 fill:#bbf7d0,color:#000
```

*Caption: 3 app nodes × 6 connections each = 18 total Postgres connections. Plenty of headroom below max_connections=100.*

---

### What Happens When the Pool Is Exhausted

When all connections are busy and a new request arrives, it waits in a queue. Pool libraries have a `connection_timeout` (HikariCP default: 30 seconds). If no connection becomes available within this timeout, the request receives an exception: `HikariPool connection is not available, request timed out after 30000ms`.

This cascades:
1. Requests pile up in the queue.
2. Each waiting request consumes a thread (in thread-per-request servers).
3. Thread pool exhausted → HTTP 503s.
4. Service is effectively down despite the database being healthy.

```mermaid
flowchart TD
    A["Pool exhausted<br/>(all 20 connections in use)"] --> B["New requests queue<br/>(default 30s timeout)"]
    B --> C["Thread pool fills<br/>(threads blocked waiting)"]
    C --> D["HTTP 503 / timeout<br/>for users"]
    D --> E["Monitoring alert:<br/>connection pool saturation"]

    style A fill:#fecaca,color:#000
    style D fill:#fecaca,color:#000
    style E fill:#fde68a,color:#000
```

*Caption: Pool exhaustion cascades into application-level outage even when the database itself is healthy.*

**Fixes:**
- Reduce pool contention: optimize slow queries so connections are held for less time.
- Increase pool size (carefully — don't exceed DB capacity).
- Add a connection proxy like PgBouncer to multiplex further.
- Use async query patterns so threads aren't blocked waiting for pool slots.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: A Few Connections for Many Requests

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-02-Data-Layer/06-Connection-Pooling/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Without a pool.** Every request opens its own connection to Postgres, runs one query and closes the connection again.

1. **Open a connection.** One request needs data. Connecting, encryption and login take about 5 to 10 ms, and no query has run yet.
2. **One query, then goodbye.** The query runs, and the app closes the connection. The next request has to start all over again.
3. **10,000 requests per second.** 100 connections are open and Postgres takes no more. All other requests get an error instead of their data.

*Why not raise the limit to 10,000 connections?* Postgres starts one process of the operating system for each connection, and each one takes up to about 10 MB of memory. 10,000 of them could need 100 GB, and the processor would spend much of its time switching between them instead of running queries.

**With a pool.** A connection pool sits between the requests and Postgres and looks after the connections. Watch what happens to connection 1.

1. **Four connections at startup.** When the app starts, the pool opens four connections. The slow part is over before the first request arrives.
2. **Request 1 gets one.** The pool hands connection 1 to Request 1. Its mark is hollow now, because it is taken.
3. **It runs its query.** The query travels over connection 1, which is open already. No handshake and no login this time.
4. **Request 1 is done.** Request 1 has only borrowed the connection and gives it back. It stays open and is free for the next one.
5. **Request 2 takes it over.** Request 2 gets the same connection at once. The counter still says 4, because nothing new had to be opened.

*How can a few connections serve so many requests?* A request needs its connection only while the database works for it, often a few milliseconds. Then the next request can have it. If a query takes 5 ms, a single connection can serve up to 200 requests per second.

**All connections are busy.** The pool may open at most four connections, and four requests have borrowed all of them. Then Request 5 arrives.

1. **Request 5 arrives.** The pool does not open a fifth connection. Request 5 joins the wait queue, because a borrowed connection usually comes back within milliseconds.
2. **A connection comes back.** Request 1 is done, and Request 5 takes over its connection. A short wait like this does no harm.
3. **The queries get slow.** Now the queries take much longer. Connections come back late, new requests keep arriving, and the queue grows.
4. **30 seconds are over.** Waiting requests give up after 30 seconds, the default of the pool HikariCP. Each one has blocked a thread, a worker of the app. No thread is left, so the app answers with error 503.

*The queue is long. Why is a much bigger pool usually not the answer?* The database can work on only a few queries at once. The usual rule gives a server with 8 cores about 17 connections. More of them compete for the same processor and disks, and every query gets slower. It helps more to make the slow queries fast, so that connections come back sooner.

</details>

<!-- flow:end -->

---

## 🔧 Types / Variations / Strategies

### Pooling Modes (PgBouncer)

PgBouncer is a lightweight Postgres-specific connection pooler that sits between your app and Postgres. It supports three pooling modes:

| Mode | Connection Held Until… | Session Features | Use When |
|------|------------------------|-----------------|----------|
| **Session pooling** | Client disconnects | All (prepared stmts, SET vars) | Default; safest |
| **Transaction pooling** | Transaction COMMIT/ROLLBACK | Limited (no SET/prepared stmts per session) | High concurrency; most popular |
| **Statement pooling** | Each statement | Very limited | Rarely used; only single-statement workloads |

**Transaction pooling** is the sweet spot: a PgBouncer pool of 20 Postgres connections can serve thousands of app clients because each Postgres connection is only held for the duration of one transaction (~1–10ms).

### Popular Pooling Libraries

| Tool | Language / Layer | Pooling Type | Notes |
|------|-----------------|--------------|-------|
| **PgBouncer** | External proxy (any language) | Session / Transaction / Statement | The Postgres standard; Heroku, Supabase use it |
| **HikariCP** | Java (JDBC) | Connection pool | "Zero overhead" pool; Spring Boot default |
| **pgpool-II** | External proxy | Connection + load balancing | Also handles read/write splitting |
| **SQLAlchemy Pool** | Python | Connection pool | Built into SQLAlchemy; configurable |
| **node-postgres (pg)** | Node.js | Connection pool | `pg.Pool` class; async-friendly |
| **prisma** | Node.js/TypeScript | Connection pool | Built-in pool; Prisma Accelerate for [serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md) |

---

## 🏢 Real-World Examples

- **Heroku Postgres:** offers server-side PgBouncer ("Connection Pooling") on its production plans. The entry-level plans cap you at roughly 20 connections — not enough for a busy app without a pooler.
- **Supabase:** uses PgBouncer in transaction mode between app connections and Postgres. Allows thousands of simultaneous Supabase clients while holding only ~20 Postgres connections.
- **HikariCP's "About Pool Sizing" guide:** documents an Oracle performance demo in which shrinking a pool from 2,048 connections to 96 cut response times by roughly 50× under the same load — the evidence behind the `core_count * 2 + 1` starting formula.
- **Shopify (ProxySQL for MySQL):** Shopify runs ProxySQL in front of MySQL, which handles connection pooling plus read/write splitting (routing reads to replicas automatically).
- **PlanetScale / Neon:** serverless database platforms handle connection pooling internally so that each serverless function invocation doesn't need its own persistent connection.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Eliminates per-request connection overhead (~5–10ms) | Pool adds a software layer — one more thing to configure and monitor |
| Reduces RAM usage on DB server dramatically | Pool exhaustion can cascade into total service outage |
| Enables many app instances to share few DB connections | Transaction pooling mode limits session features (SET, LISTEN, prepared stmts) |
| Smoother traffic absorption — pool queues bursts | Pool size misconfiguration causes either starvation or DB overload |
| Validates idle connections, catches stale conn problems | Debugging is harder — "which connection am I on?" is opaque |

---

## ✅ When to Use / ❌ When NOT to Use

**Use connection pooling when:**
- You have any persistent app server (traditional servers, containers, long-lived processes).
- Request rate is high enough that per-connection overhead matters (> ~100 req/sec).
- Multiple app instances all need to share a limited DB connection budget.
- You're using Postgres (especially — it's process-per-connection model demands pooling).

**Connection pooling is harder when:**
- **Serverless functions (AWS Lambda, Vercel Edge Functions):** each invocation might be a fresh process with no persistent state. The pool can't live between invocations. Solutions: external pooler (PgBouncer, PlanetScale, Neon, Supabase), or managed connection proxies like AWS RDS Proxy.
- **Long-lived transactions:** if your app holds a transaction open for seconds (waiting on user input), it occupies a pool slot the entire time. Never hold transactions across user interactions.

---

## ⚠️ Common Pitfalls

1. **Setting pool size too large.** More connections ≠ more throughput. Beyond the optimal size, you add OS scheduler overhead and Postgres process memory. The `(core_count * 2) + 1` formula exists for a reason — trust it before tuning.

2. **Not monitoring pool wait time.** The most important metric is not pool size — it's `pool_wait_time` (how long requests wait for a connection). If this is consistently > 0, your pool is undersized or your queries are too slow.

3. **Serverless + connection pools = connection exhaustion.** Lambda functions each spin up their own pool. 500 concurrent Lambda invocations × 10 connections each = 5 000 connections to Postgres. Use RDS Proxy or PlanetScale, which are designed for this.

4. **Not handling `connection_timeout` exceptions.** When the pool is exhausted, your code gets an exception. Most ORMs/libraries retry, but application code should also handle this gracefully — return HTTP 503 rather than 500, and alert.

5. **Ignoring idle connection validation.** A connection that has been idle for 10 minutes may have been dropped by a firewall. The pool must validate idle connections with a `testQuery` or keepalive before handing them to requests, or you'll get unexpected `connection closed` errors.

---

## 🎤 Interview Tips

- Open with: "Without pooling, each request incurs 5–10ms of connection overhead and Postgres allocates ~10 MB RAM per connection. At scale this kills you."
- Know the **three PgBouncer modes** and why transaction mode is the most popular despite its limitations.
- Mention the **`(core_count * 2) + 1` formula** — it signals you know empirical pool sizing, not just theory.
- Address the **serverless problem** proactively — it's a common follow-up. "Lambda functions can't share a pool across invocations; you need an external pooler like RDS Proxy."
- Connect pool exhaustion to the cascade failure pattern: pool full → threads blocked → thread pool full → 503s.

---

## 📝 TL;DR

- Opening a DB connection costs 5–10ms and significant RAM (Postgres: ~10 MB/connection). Connection pools eliminate this by reusing connections.
- Pool holds N persistent connections. Requests borrow and return them. No re-authentication, no TCP handshake.
- Optimal pool size is small: `(core_count * 2) + 1`. More connections beyond this hurts performance.
- Pool exhaustion cascades: all connections busy → threads blocked → service outage. Monitor pool wait time.
- Serverless functions can't use traditional in-process pools — use RDS Proxy, PgBouncer, or managed databases (Supabase, Neon) that handle pooling externally.

---

## 🧪 Test Yourself

1. Your Postgres server has 4 CPU cores. What's the ideal pool size according to the standard formula? If you have 5 app nodes, how many connections does each get?
2. PgBouncer in transaction pooling mode is running. A developer writes code that does `SET search_path TO myschema` inside a transaction, then relies on that setting persisting for a subsequent query. What goes wrong and why?
3. An AWS Lambda function queries RDS Postgres. After deploying a change, you see Postgres rejecting connections with "FATAL: remaining connection slots are reserved." What is happening and how do you fix it?
4. Your API latency p99 suddenly spikes from 50ms to 3000ms. CPU and memory on both app and DB servers look normal. `pool_wait_time` jumps from 0ms to 2800ms. What happened and what's your first debugging step?
5. Why can't you simply set `max_connections = 10000` on Postgres to avoid pool exhaustion entirely?

---

## 📚 Further Reading

- [HikariCP — About Pool Sizing](https://github.com/brettwooldridge/HikariCP/wiki/About-Pool-Sizing) — the definitive pool sizing guide with benchmarks.
- [PgBouncer Documentation](https://www.pgbouncer.org/usage.html)
- [AWS RDS Proxy](https://aws.amazon.com/rds/proxy/) — managed connection pooler for serverless.
- [Supabase — Connection Pooling](https://supabase.com/docs/guides/database/connection-pooling)

---

<!-- nav:start -->

⬅️ **Previous:** [ACID and Transactions](../05-ACID-and-Transactions/README.md) · 🏠 [Level 2 — The Data Layer](../README.md) · ➡️ **Next:** [Data Modeling](../07-Data-Modeling/README.md)

🧩 **See it applied in:** [11 · Uber Ride-Sharing](../../Bonus-Real-World-Architectures/11-Uber-Ride-Sharing/README.md) · [12 · Food Delivery (DoorDash / Swiggy)](../../Bonus-Real-World-Architectures/12-Food-Delivery/README.md) · [16 · Ticketmaster](../../Bonus-Real-World-Architectures/16-Ticketmaster/README.md) · [31 · E-Commerce Platform (Amazon)](../../Bonus-Real-World-Architectures/31-E-Commerce-Platform/README.md)

<!-- nav:end -->
