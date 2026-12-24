# Scalability

> **Scalability** is a system's ability to handle more work — more users, more data, more requests — by adding resources, without rewriting everything from scratch.

**Level:** 1 · **Topic:** 1 · **Prerequisites:** [What is System Design](../../Level-00-Foundations/01-What-is-System-Design/README.md) · [Latency & Throughput](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md)

---

## 🎯 The Problem

Imagine you launch a side project. Day 1: 10 users, a $5/month VPS handles everything fine. Day 30: you get featured on Hacker News. 50,000 users hit your site simultaneously. The server's CPU is at 100%, RAM is exhausted, and every request times out. Your app is down.

You *could* just restart the server — but the traffic keeps coming. You need a plan to handle this gracefully **before** it happens, not after. That plan is scalability.

---

## 🌍 Real-World Analogy

Think of a restaurant kitchen. When 10 customers arrive, one chef manages fine. When 500 customers arrive for a wedding banquet, you have two options:

1. **Hire a super-chef** who cooks 50x faster (upgrade the existing chef)
2. **Hire 50 normal chefs** and divide the work between them

Option 1 is vertical scaling. Option 2 is horizontal scaling. As you'll see, option 2 almost always wins at scale — because even the world's best chef has limits.

---

## 🧠 Core Idea

### The Single-Server Era

Every system starts on a single server. The server handles:
- The web/app layer (your code)
- The database
- File storage
- Caching

This is fine early on. It's cheap, simple to manage, and easy to debug. But it has a ceiling.

### Vertical Scaling (Scale Up)

Add more power to the **same machine**: bigger CPU, more RAM, faster NVMe disk.

- A small VM might have 2 vCPUs and 4 GB RAM
- A large VM might have 96 vCPUs and 384 GB RAM (e.g., AWS `m6i.24xlarge`)
- Cost is roughly linear inside a cloud instance family (2× the size ≈ 2× the price) but turns **super-linear at the top end**: the very largest machines, specialty hardware, and per-core software licenses carry a premium
- There is a **hard ceiling**: no single machine has infinite resources
- Downtime required for most hardware upgrades

### Horizontal Scaling (Scale Out)

Add **more machines** of the same size and spread the load across them.

- Each machine is cheap (commodity hardware or small cloud instances)
- No single point of failure — if one goes down, others pick up the work
- Theoretically unlimited: just keep adding nodes
- Requires a **load balancer** in front and **stateless** application servers (more on both in later topics)

### The Scale Cube

A useful mental model from the book *The Art of Scalability*:

- **X-axis:** Clone the service horizontally (run N identical copies)
- **Y-axis:** Split by function (separate the user service, payment service, etc.)
- **Z-axis:** Split by data (shard users A–M to server 1, N–Z to server 2)

Most real systems use all three axes simultaneously.

```mermaid
flowchart TD
    APP["One application<br/>on one server"]
    APP -->|"X axis: clone it"| X["Identical copies behind a load balancer<br/>App · App · App"]
    APP -->|"Y axis: split by function"| Y["Separate services<br/>Users · Orders · Search"]
    APP -->|"Z axis: split by data"| Z["Same code, different slices of data<br/>Users A–M · Users N–Z"]

    style APP fill:#e5e7eb,color:#000
    style X fill:#dbeafe,color:#000
    style Y fill:#dcfce7,color:#000
    style Z fill:#fef9c3,color:#000
```

*Caption: The three ways to scale: run more identical copies (X), split into services by function (Y), or partition the data so each copy handles a slice of it (Z).*

---

## 📊 How It Works

### The Evolution Story: Single Server → Global Scale

```mermaid
flowchart TB
    subgraph Step1["Step 1 — Single Server (0–1K users)"]
        direction LR
        U1[Users] --> S1[Single Server<br/>App + DB + Cache]
    end

    subgraph Step2["Step 2 — Separate DB (1K–10K users)"]
        direction LR
        U2[Users] --> S2[App Server]
        S2 --> D2[(Database<br/>Separate Host)]
    end

    subgraph Step3["Step 3 — Add Cache + CDN (10K–100K users)"]
        direction LR
        U3[Users] --> CDN3[CDN<br/>Edge Cache]
        CDN3 --> S3[App Server]
        S3 --> C3[(Redis<br/>Cache)]
        S3 --> D3[(Database)]
    end

    subgraph Step4["Step 4 — Horizontal Scaling (100K–10M users)"]
        direction LR
        U4[Users] --> CDN4[CDN<br/>Edge Cache]
        CDN4 --> LB4[Load<br/>Balancer]
        LB4 --> A4a[App Server 1]
        LB4 --> A4b[App Server 2]
        LB4 --> A4c[App Server N]
        A4a & A4b & A4c --> C4[(Redis<br/>Cache)]
        A4a & A4b & A4c --> D4[(DB Cluster<br/>Read Replicas)]
    end

    Step1 --> Step2 --> Step3 --> Step4

    style Step1 fill:#f0f4ff,color:#000
    style Step2 fill:#e8f5e9,color:#000
    style Step3 fill:#fff8e1,color:#000
    style Step4 fill:#fce4ec,color:#000
```

*Caption: The four-step evolution every system goes through. You rarely start at Step 4 — you evolve there.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: From One Server to Many

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-01-Building-Blocks/01-Scalability/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**The first users.** A new app starts small. Its code and its database run on the same machine.

1. **One machine does it all.** Ten users are no problem. One machine is cheap, easy to manage, and fine for a start.
2. **The machine is full.** With 1,000 users the code and the database compete for the same processor and memory. Pages get slow.
3. **The database moves out.** The database gets a machine of its own. Now each part has a processor and memory for itself, and pages are fast again.

*Why not build a big system on the first day?* Every new part costs money and can fail in its own way. With ten users none of them would do anything useful. Measure first which part is full, and then help that part. The next one will show up by itself.

**Help for the database.** 10,000 users look at the same popular pages, and the database can hardly keep up. The team adds a cache first and a CDN (Content Delivery Network) after that. Both start empty.

1. **The first request.** The app looks into the cache first. Nothing is there yet, so it asks the database and puts the result into the cache.
2. **Everyone else.** The cache answers from memory. For this page the database gets no more queries until the stored copy expires.
3. **Images come from nearby.** All requests now go through the CDN. It has fetched each image once and keeps copies close to the users, so the app server only gets the rest.

*Why does a cache help here more than extra app servers?* The database is the busy part. More app servers would send it even more queries. A cache removes queries, because most users want the same few pages. If everyone asked for something different, it would help much less.

**Buy a bigger server.** The app now has 100,000 users. Its server has 2 vCPUs, which means two virtual processors, and that is no longer enough.

1. **Too much for one server.** The processor is at 100%. Many requests wait so long that they time out.
2. **Offline for the upgrade.** The team chooses a bigger machine. While the server moves, nobody can use the app.
3. **A machine 32 times as big.** With 64 vCPUs the app is fast again, and nobody had to change the code. This is vertical scaling.
4. **The big server crashes.** There is still only one app server. When it crashes, the whole app is down.

*When is a bigger machine still a good choice?* Early on, when time matters more than anything else, and for parts that hold data, such as a database. The code stays as it is, and one machine is easy to run. But at some point there is no bigger machine to buy.

**Add more servers.** 100,000 users are too many for one app server. The team does not buy a bigger one but runs three small copies. A cache and a CDN help here too, but they are not drawn.

1. **Three equal copies.** A load balancer stands in front and shares the requests out. Each copy gets a third. This is horizontal scaling.
2. **The data is shared.** The copies keep no user data themselves, not even who is logged in. They all look it up in one place, so any copy can answer any user.
3. **One copy crashes.** The load balancer notices the crash and sends everything to the other two. The app stays online, and nobody has to log in again.
4. **The database is full.** App 2 is back, and more copies join while the app keeps running. But all of them send their queries to the same database.
5. **Copies of the database.** Read replicas are copies of the database that answer reads. Every write still goes to the first one, the primary.

*Why is a database harder to copy than an app server?* These app servers keep no data, so a new copy can start work without copying anything first. Copies of a database must all have the same data, and every change has to reach each of them. That is why replicas help with reads and not with writes.

</details>

<!-- flow:end -->

---

### Vertical vs Horizontal: Side-by-Side

```mermaid
flowchart LR
    subgraph Vertical["Vertical Scaling (Scale Up)"]
        V1[Small Server<br/>2 vCPU / 8 GB] -->|Upgrade| V2[Large Server<br/>64 vCPU / 256 GB]
        style V1 fill:#ffe0b2,color:#000
        style V2 fill:#ff8a65,color:#000
    end

    subgraph Horizontal["Horizontal Scaling (Scale Out)"]
        H1[Server 1<br/>2 vCPU / 8 GB]
        H2[Server 2<br/>2 vCPU / 8 GB]
        H3[Server 3<br/>2 vCPU / 8 GB]
        LB[Load Balancer] --> H1 & H2 & H3
        style H1 fill:#c8e6c9,color:#000
        style H2 fill:#c8e6c9,color:#000
        style H3 fill:#c8e6c9,color:#000
        style LB fill:#b3e5fc,color:#000
    end
```

*Caption: Vertical scaling hits a ceiling; horizontal scaling is theoretically unbounded.*

---

## 🔧 Types / Variations / Strategies

### Vertical vs Horizontal Comparison

| Dimension | Vertical (Scale Up) | Horizontal (Scale Out) |
|-----------|--------------------|-----------------------|
| **Cost** | Roughly linear at first, super-linear for the biggest machines | Linear — each node is the same price |
| **Ceiling** | Hard ceiling (biggest available instance) | Theoretically unlimited |
| **Downtime** | Often requires restart | None — add nodes live |
| **Complexity** | Low — single machine, easy to debug | Higher — distributed systems, network issues |
| **Failure** | Single point of failure | Resilient — redundant nodes |
| **State** | Easy to keep state in memory | Requires externalized state (Redis, DB) |
| **Best for** | Databases, stateful systems | Stateless web/app servers |

### The Scale Cube

| Axis | Technique | Example |
|------|-----------|---------|
| **X — Clone** | Run N identical copies behind a load balancer | 10 identical web servers |
| **Y — Decompose** | Split by function/service | User service, Order service, Payment service |
| **Z — Partition** | Split by data subset ([sharding](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md)) | Users 0–999999 on DB1, 1000000+ on DB2 |

---

## 🏢 Real-World Examples

### Twitter (X)

In 2009, Twitter ran on a handful of Ruby on Rails servers. By 2013, they handled ~300K tweets/minute. The evolution:
- Started with **vertical scaling** (bigger servers) — hit limits quickly
- Moved to **horizontal scaling** for the web tier
- Introduced caching (Memcached, then Redis) to protect the DB
- Eventually split into microservices (**Y-axis** decomposition): tweet service, timeline service, search service

### Amazon

Amazon's retail site started as a monolith in the late 1990s. As they scaled:
- **X-axis:** Thousands of identical EC2 instances for web serving
- **Y-axis:** The famous 2002 "API mandate" — every team must expose functionality as a service (this became AWS)
- **Z-axis:** DynamoDB shards data automatically across hundreds of nodes

### YouTube

YouTube handles ~500 hours of video uploaded per minute. Key scalability choices:
- Static content (videos) served from CDN edge nodes worldwide
- Database tier uses both vertical scaling (large MySQL machines) and sharding (Z-axis)
- Separate clusters for upload, transcoding, and serving pipelines (Y-axis)

---

## ⚖️ Trade-offs

| | Pros | Cons |
|--|------|------|
| **Vertical Scaling** | Simple, no code changes, works for stateful services | Expensive, single point of failure, hard ceiling |
| **Horizontal Scaling** | Fault-tolerant, cost-linear, no ceiling | Requires stateless design, more operational complexity, harder to debug |
| **Y-axis (Microservices)** | Independent scaling per service, team autonomy | Distributed system complexity, network overhead, harder transactions |
| **Z-axis (Sharding)** | Scales data volume linearly | Harder queries, re-sharding is painful, hot shards are a problem |

---

## ✅ When to Use / ❌ When NOT to Use

**Scale Up (Vertical) — Use When:**
- Your service is stateful (a primary database, a caching layer)
- You're early-stage and simplicity matters
- You need to buy time cheaply before investing in horizontal architecture

**Scale Out (Horizontal) — Use When:**
- Traffic is variable or bursty (you need elastic capacity)
- You need high availability (no single point of failure)
- Your service is stateless or you've externalized state (see [Stateless vs Stateful](../07-Stateless-vs-Stateful/README.md))

**When NOT to Scale Horizontally Yet:**
- Your bottleneck is the database and you haven't tuned indexes first
- You haven't profiled — don't scale what isn't slow
- Your app isn't stateless — horizontal scaling won't help if every request must hit the same in-memory session store

---

## ⚠️ Common Pitfalls

1. **Premature scaling:** Scaling before you have a bottleneck wastes money and adds complexity. Measure first.
2. **Forgetting the database:** You can horizontally scale app servers, but the DB is often the next bottleneck. Plan for [read replicas](../../Level-02-Data-Layer/01-Database-Replication/README.md) and caching early.
3. **Stateful app servers:** If your servers hold session state in memory, you can't add more without users getting logged out. Fix this first (see [Stateless vs Stateful](../07-Stateless-vs-Stateful/README.md)).
4. **Ignoring operational complexity:** 100 servers are 100x harder to deploy, monitor, and debug than one. Invest in [observability](../../Level-06-Scale-and-Reliability/01-Observability/README.md) and automation.
5. **Hot spots / uneven load:** Horizontal scaling only works if traffic distributes evenly. A poor sharding key or a lack of load balancing creates one overloaded node and many idle ones.

---

## 🎤 Interview Tips

- **State the evolution story:** "I'd start with a single server, then separate the DB, then add caching, then scale out the app tier..." — interviewers love to see you reason step by step.
- **Always mention the bottleneck:** Scalability isn't one thing. Say "the app tier bottleneck vs the DB bottleneck" and address them separately.
- **Know the scale cube:** Mentioning X/Y/Z axes signals you think in systems, not just "add more servers."
- **Horizontal wins for stateless, vertical wins for stateful (initially)** — a clean one-liner that shows depth.
- **Real numbers matter:** "A single `m5.xlarge` handles ~2K–5K req/s for a typical web app" sounds much better than vague statements.

---

## 📝 TL;DR

- **Vertical scaling** = bigger machine. Simple but hits a hard ceiling and is a single point of failure.
- **Horizontal scaling** = more machines. Fault-tolerant, cost-linear, theoretically unlimited — but requires stateless services and a load balancer.
- **The scale cube** provides three axes: clone (X), decompose by function (Y), partition by data (Z).
- Every production system evolves: single server → separate DB → caching → horizontal app tier → sharded DB.
- Don't scale prematurely — measure your bottleneck first.

---

## 🧪 Test Yourself

1. A startup's API is slow. You double the server's RAM and it's fast again — for two weeks. What is this approach called, and what's the long-term problem?
2. You have 5 identical app servers behind a load balancer. Users complain they get logged out randomly. What's the likely cause and how do you fix it?
3. Describe how the Scale Cube's three axes apply to a system like Uber.
4. Why does horizontal scaling often fail to help a database bottleneck directly? What do you use instead?
5. What is the difference between Y-axis and Z-axis scaling? Give a concrete example of each.

---

## 📚 Further Reading

- [The Art of Scalability](https://akfpartners.com/books/the-art-of-scalability) — AKF Partners, where the Scale Cube originated
- [AWS Well-Architected Framework — Reliability Pillar](https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html)
- [High Scalability Blog](http://highscalability.com/) — real-world architecture teardowns

---

<!-- nav:start -->

⬅️ **Previous:** [Level 1 — Building Blocks (overview)](../README.md) · ➡️ **Next:** [Load Balancing](../02-Load-Balancing/README.md)

🧩 **See it applied in:** [10 · Typeahead / Autocomplete](../../Bonus-Real-World-Architectures/10-Typeahead-Autocomplete/README.md)

<!-- nav:end -->
