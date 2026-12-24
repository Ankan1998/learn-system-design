# Design Twitter/X News Feed

> Design the system that generates and serves a personalized, real-time news feed for 300 M daily active users — the core "home timeline" product of Twitter/X.

**Difficulty:** ⭐⭐⭐⭐ · **Builds on:**
[Caching](../../Level-01-Building-Blocks/03-Caching/README.md) ·
[Databases SQL vs NoSQL](../../Level-01-Building-Blocks/04-Databases-SQL-vs-NoSQL/README.md) ·
[Sharding and Partitioning](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md) ·
[Message Queues](../../Level-03-Communication/04-Message-Queues/README.md) ·
[Pub-Sub](../../Level-03-Communication/05-Pub-Sub/README.md) ·
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md)

**See also:** [Instagram](../07-Instagram/README.md) · [URL Shortener](../01-URL-Shortener/README.md)

---

## 1. 🎯 Problem & Scope

When you open Twitter/X you instantly see a feed of tweets from people you follow — plus ads, trending content, and recommended accounts. Under the hood that means:

- You follow people; they post tweets; you see those tweets (eventually) in your feed.
- The feed must be **fast** (sub-200 ms) and **fresh** (new tweets appear within seconds).
- The system must handle the most lopsided fan-out possible: a celebrity with 100 M followers posts once, and the platform must propagate that single event to 100 M inboxes.

**In scope:** home timeline read, tweet write / fan-out, follower graph, timeline cache, ranking signals.  
**Out of scope:** search, notifications, DMs, ads auction, video transcoding.

---

## 2. 📋 Requirements

### Functional

1. A user can post a tweet (text ≤ 280 chars, optional media).
2. A user can follow / unfollow another user.
3. A user can load their **home timeline** — an ordered list of tweets from accounts they follow.
4. New tweets appear in followers' timelines within **≤ 5 seconds** (eventual consistency is fine).
5. The timeline supports infinite scroll (pagination via cursor).

### Non-Functional

| Property | Target |
|---|---|
| Availability | 99.99 % (≤ 53 min downtime/year) |
| Read latency ([P99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md)) | < 200 ms end-to-end |
| Write latency (P99) | < 500 ms to acknowledge tweet |
| Fan-out propagation | < 5 s for normal users |
| Durability | Zero tweet loss after ack |
| Consistency | Eventual — feed lag acceptable |

---

## 3. 🧮 Capacity Estimation

### Traffic

```
DAU                   = 300 M
Tweets per day        = 500 M   (~5,800 tweets/s avg)
Peak write multiplier = 3×       → ~17,000 tweets/s peak
Reads per DAU         = ~50 feed refreshes/day
Total read QPS avg    = 300 M × 50 / 86,400 ≈ 175,000 reads/s
Peak read QPS         = 175,000 × 3 ≈ 500,000 reads/s
Read : Write ratio    ≈ 30 : 1 by requests (each read returns ~20 tweets, so ≈ 600 : 1 by tweets)
```

The read skew is the dominant design signal — **optimize aggressively for reads**.

### Storage

```
Tweet metadata (text + indices):
  500 M tweets/day × 500 bytes ≈ 250 GB/day → ~90 TB/year

Media (photos, GIFs, video):
  ~30 % of tweets carry media, avg 200 KB each
  500 M × 0.30 × 200 KB ≈ 30 TB/day (stored in object storage / CDN)

User profiles:
  500 M users × 1 KB ≈ 500 GB (fits in one big DB shard)

Social graph (follower edges):
  500 M users × avg 200 follows = 100 B edges
  each edge ~16 bytes → ~1.6 TB (graph DB or adjacency table)

Timeline cache (Redis):
  300 M active timelines × 800 tweets × avg 100 bytes ≈ 24 TB
  (in practice only hot timelines are cached — realistic hot set ~2–4 TB)
```

### Bandwidth

```
Read:  500,000 req/s × 5 KB avg payload ≈ 2.5 GB/s egress
Write: 17,000 tweets/s × 500 B ≈ 8.5 MB/s ingest (tiny vs reads)
Media: CDN-served, not counted in app-tier bandwidth
```

---

## 4. 🔌 API Design

### Post a Tweet

```
POST /v2/tweets
Authorization: Bearer <token>

{
  "text": "Hello world! #SystemDesign",
  "media_ids": ["1234567890123456789"],   // optional, pre-uploaded
  "reply_to_tweet_id": null               // optional
}

→ 201 Created
{
  "data": {
    "id": "1802345678901234567",
    "text": "Hello world! #SystemDesign",
    "created_at": "2026-06-24T10:00:00Z",
    "author_id": "9876543210"
  }
}
```

### Get Home Timeline

```
GET /v2/timelines/home?max_results=20&pagination_token=<cursor>
Authorization: Bearer <token>

→ 200 OK
{
  "data": [
    { "id": "...", "text": "...", "author_id": "...", "created_at": "..." },
    ...
  ],
  "meta": {
    "newest_id": "1802345678901234567",
    "oldest_id": "1802000000000000001",
    "next_token": "abc123cursor"
  }
}
```

Pagination is **cursor-based** (not offset) — the cursor encodes a tweet ID or timestamp so reads remain stable as new tweets arrive.

### Follow a User

```
POST /v2/users/:id/following
{ "target_user_id": "9876543210" }
→ 200 OK  { "data": { "following": true } }
```

---

## 5. 🗄️ Data Model

### Core Tables / Collections

**tweets** (MySQL / Vitess, sharded by `tweet_id`)

| Column | Type | Notes |
|---|---|---|
| tweet_id | BIGINT (Snowflake) | PK, time-sortable |
| author_id | BIGINT | FK → users |
| text | VARCHAR(280) | |
| media_ids | JSON | array of blob IDs |
| reply_to_id | BIGINT | nullable |
| created_at | TIMESTAMP | indexed |
| like_count | INT | denormalized counter |
| retweet_count | INT | denormalized counter |

**users** (MySQL, sharded by `user_id`)

| Column | Type |
|---|---|
| user_id | BIGINT |
| username | VARCHAR(50) |
| follower_count | INT |
| following_count | INT |
| is_celebrity | BOOLEAN |

**follower_graph** (graph DB or adjacency table sharded by `follower_id`)

| Column | Type | Notes |
|---|---|---|
| follower_id | BIGINT | who follows |
| followee_id | BIGINT | who is followed |
| created_at | TIMESTAMP | |

Index: `(followee_id)` for fan-out lookups, `(follower_id)` for "who do I follow".

**timeline_cache** (Redis Sorted Set, key = `timeline:{user_id}`)

```
ZADD timeline:42  <tweet_id_score>  <tweet_id>
ZRANGE timeline:42  0  799  REV    # latest 800 tweets
```

Score = tweet_id (Snowflake IDs embed creation timestamp, so sorting by ID ≈ sorting by time).

### Storage Justification

| Data | Store | Why |
|---|---|---|
| Tweet metadata | MySQL + Vitess | Relational, shard by tweet_id |
| Media blobs | S3 / GCS + CDN | Cheap, high-throughput, globally cacheable |
| Follower graph | MySQL adjacency table (or FlockDB / Nebula) | Twitter originally used FlockDB; modern choice is Nebula Graph or adjacency table with composite index |
| Timeline cache | Redis Cluster (sorted set) | O(log N) insert/read, TTL eviction |
| Trending / analytics | Apache Flink + ClickHouse | Real-time aggregation |

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    Client(["👤 Client<br/>(mobile / web)"])

    subgraph Edge["Edge Layer"]
        CDN["CDN<br/>(media &amp; static)"]
        GW["API Gateway<br/>(auth, rate-limit)"]
    end

    subgraph WritePath["Write Path"]
        TweetSvc["Tweet Service"]
        FanoutSvc["Fanout Service"]
        MQ["Message Queue<br/>(Kafka)"]
        GraphSvc["Follower Graph<br/>Service"]
    end

    subgraph ReadPath["Read Path"]
        FeedSvc["Feed Service<br/>(timeline read)"]
        RankSvc["Ranking Service<br/>(ML scorer)"]
        CelebSvc["Celebrity Tweets<br/>Service"]
    end

    subgraph Storage["Persistent Storage"]
        TweetDB[("Tweet DB<br/>MySQL/Vitess")]
        UserDB[("User DB<br/>MySQL")]
        GraphDB[("Graph DB<br/>Adjacency / Nebula")]
        MediaStore[("Object Store<br/>S3")]
    end

    subgraph Cache["Cache Layer"]
        TimelineCache[("Timeline Cache<br/>Redis Cluster<br/>sorted set")]
        TweetCache[("Tweet Cache<br/>Redis / Memcached")]
        UserCache[("User Cache<br/>Redis")]
    end

    Client -->|HTTPS| CDN
    Client -->|API calls| GW

    GW -->|POST /tweets| TweetSvc
    GW -->|GET /timelines/home| FeedSvc

    TweetSvc -->|persist tweet| TweetDB
    TweetSvc -->|publish tweet_created event| MQ

    MQ --> FanoutSvc
    FanoutSvc -->|get followers| GraphSvc
    GraphSvc --> GraphDB
    FanoutSvc -->|ZADD to each follower's timeline| TimelineCache

    FeedSvc -->|ZRANGE from cache| TimelineCache
    FeedSvc -->|latest tweets of followed celebrities| CelebSvc
    CelebSvc --> TweetDB
    FeedSvc -->|cache miss: fetch tweets| TweetDB
    FeedSvc --> TweetCache
    FeedSvc --> RankSvc
    RankSvc -->|re-rank results| FeedSvc

    TweetSvc -->|store media| MediaStore
    CDN -->|origin pull| MediaStore
    TweetDB -->|replica reads| TweetCache

    classDef edge fill:#dbeafe,stroke:#3b82f6,color:#000
    classDef write fill:#dcfce7,stroke:#16a34a,color:#000
    classDef read fill:#fef9c3,stroke:#ca8a04,color:#000
    classDef store fill:#f3e8ff,stroke:#9333ea,color:#000
    classDef cache fill:#ffe4e6,stroke:#e11d48,color:#000

    class CDN,GW edge
    class TweetSvc,FanoutSvc,MQ,GraphSvc write
    class FeedSvc,RankSvc,CelebSvc read
    class TweetDB,UserDB,GraphDB,MediaStore store
    class TimelineCache,TweetCache,UserCache cache
```

*Caption: Notice that the write path ends by pushing tweet IDs into the Redis timeline cache, so the read path can serve feeds from cache without touching the follower graph.*

### Numbered Walk-Through

1. **Tweet write** — Client hits the API Gateway, which authenticates and routes to the **Tweet Service**. The tweet is validated, given a Snowflake ID, and persisted to **Tweet DB** (MySQL, sharded by tweet_id). A `tweet_created` event is published to **Kafka**.

2. **Fan-out** — The **Fanout Service** consumes the Kafka event. It calls the **Follower Graph Service** to get the poster's follower list. For each follower, it writes the new tweet_id into that user's **Timeline Cache** (Redis sorted set, score = tweet_id).

3. **Celebrity shortcut** — If the poster is a *celebrity* (follower count > threshold, e.g. 1 M), fan-out is skipped or rate-limited. Instead, the Feed Service fetches celebrity tweets from the **Celebrity Tweets Service** at read time (fan-out-on-read for that subset).

4. **Timeline read** — Client requests `GET /timelines/home`. The **Feed Service** reads the top N tweet_ids from the user's Redis sorted set and merges in the latest tweet_ids of the celebrities the user follows (step 3). It batch-fetches tweet payloads from **Tweet Cache** (Memcached / Redis). Cache misses fall through to Tweet DB. The result set is handed to the **Ranking Service**.

5. **Ranking** — Chronological order is the default; optionally the Ranking Service re-scores tweets using engagement signals, recency, and model output, then returns the final ordered list to the client.

6. **Media** — Images and video are stored in S3 and served via CDN. The tweet payload carries signed CDN URLs, not raw S3 links.

---

## 7. 🔬 Deep Dives

### 7.1 Fan-Out: Three Strategies Compared

This is the core design decision and the most common interview deep-dive.

```mermaid
flowchart LR
    subgraph Write["Fan-out-on-Write (Push)"]
        direction TB
        W1["Tweet posted"] --> W2["Fanout Service"]
        W2 --> W3["Write tweet_id<br/>into 10,000 timelines<br/>synchronously"]
        W3 --> W4["Read: O(1) cache hit"]
    end

    subgraph Read["Fan-out-on-Read (Pull)"]
        direction TB
        R1["Tweet posted"] --> R2["Write to<br/>tweet DB only"]
        R2 --> R3["Read: join followees<br/>+ fetch N feeds<br/>on every request"]
        R3 --> R4["Expensive at<br/>read time"]
    end

    subgraph Hybrid["Hybrid (Twitter's actual approach)"]
        direction TB
        H1["Tweet posted"] --> H2{"Celebrity?<br/>>1M followers"}
        H2 -->|No| H3["Push to follower<br/>timelines in cache"]
        H2 -->|Yes| H4["Skip push;<br/>flag as celebrity"]
        H3 --> H5["Read: cache hit<br/>+ merge celebrity<br/>tweets at read time"]
        H4 --> H5
    end

    classDef push fill:#dcfce7,stroke:#16a34a,color:#000
    classDef pull fill:#fef9c3,stroke:#ca8a04,color:#000
    classDef hybrid fill:#dbeafe,stroke:#3b82f6,color:#000

    class W1,W2,W3,W4 push
    class R1,R2,R3,R4 pull
    class H1,H2,H3,H4,H5 hybrid
```

*Caption: Compare where the cost lands — push pays at write time, pull pays on every read, and the hybrid pushes for normal users while merging celebrity tweets at read time.*

| Strategy | Write Cost | Read Cost | Best For |
|---|---|---|---|
| Fan-out-on-write (push) | High — O(followers) per tweet | O(1) cache lookup | Normal users (low follower count) |
| Fan-out-on-read (pull) | O(1) — just write tweet | O(following) per read | Celebrity / power users |
| Hybrid | Low-medium | Near O(1) + small merge | Production at scale |

**The Beyoncé problem:** picture a mega-celebrity with ~300 M followers. A single tweet triggers 300 M Redis writes at ~10 µs each = 3,000 seconds of single-threaded work. The hybrid approach skips the push for celebrities. When you load your timeline, the Feed Service fetches your cached feed (regular follows) and *then* appends the latest N tweets from celebrity accounts you follow, merging the two lists by timestamp.

**Implementation detail:** Twitter marks users as "heavy hitter" once their follower count crosses a configurable threshold. The Fanout Service checks a [Bloom filter](../../Level-07-Big-Data-and-Specialized/06-Probabilistic-Data-Structures/README.md) / user metadata before deciding to push.

---

### 7.2 Timeline Cache Design (Redis Sorted Set)

```
Key:    timeline:{user_id}
Type:   Sorted Set
Score:  tweet_id   (Snowflake IDs are monotonically increasing by time)
Member: tweet_id

Operations:
  ZADD timeline:42  1802345678901234567  "1802345678901234567"   # fan-out write
  ZRANGE timeline:42  0  799  REV                                 # read latest 800
  ZREMRANGEBYRANK timeline:42  0  -801                            # trim to 800 cap
  TTL: 7 days (evict inactive users)
```

- Cap each timeline at **800 entries** — studies show users rarely scroll past 800 tweets.
- If a user has been inactive > 7 days, their timeline is evicted. On next login, the Feed Service **cold-starts** the timeline: fetches followees from the graph, pulls recent tweets from Tweet DB, and pre-populates Redis.
- Redis Cluster shards keys by hash slot (CRC16 of `timeline:{user_id}` mod 16,384). A user's timeline always lives on one shard (no cross-shard sorted set operations needed).

*The hybrid read path in action: pre-computed entries from fan-out on write, merged at read time with the celebrity tweets that were never fanned out.*

```mermaid
sequenceDiagram
    participant C as Client
    participant F as Feed service
    participant R as Redis timeline cache
    participant CEL as Celebrity tweets service
    participant T as Tweet cache and DB
    participant RK as Ranking service

    C->>F: GET /home_timeline
    F->>R: ZRANGE timeline:42 0 799 REV
    R-->>F: 800 tweet ids, pre-computed by fan-out on write
    F->>CEL: latest tweets of the celebrities user 42 follows
    CEL-->>F: 50 tweet ids, fan-out on read
    Note over F: merge both lists by tweet id, newest first
    F->>T: hydrate the top 500 ids into tweet objects
    T-->>F: tweets with author, media, counts
    F->>RK: score candidates for the For You mode
    RK-->>F: top 20 ranked
    F-->>C: page 1 of the timeline, about 45 ms server-side
```

*Caption: Two sources, one merge. Regular users' tweets were pushed into the cache when posted; celebrity tweets are pulled at read time so that one tweet from a 100M-follower account doesn't trigger 100M cache writes.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: How a Tweet Reaches Its Followers

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/06-News-Feed-Twitter/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**200 followers.** Ana has 200 followers, and one of them is Ben. She posts a tweet. Follow it until it is in Ben’s timeline.

1. **The tweet is saved.** The tweet service saves the tweet and confirms it. Ana is done. Everything else happens in the background.
2. **The news goes to a queue.** The tweet service puts an event into Kafka. The fanout service picks it up as soon as it can.
3. **Who follows Ana?** The follower graph knows all 200 followers. Ben is one of them.
4. **200 small writes.** The ID goes into all 200 timelines, also into Ben’s. When Ben opens the app, his list is already there.

*Why is all this work done now, before anybody asks for it?* People read far more often than they post, about 30 times as often in this design. One tweet causes 200 small writes once. After that, the prepared list is a single quick read from memory, each time a follower opens the app.

**100 million followers.** This time a star posts a tweet. She has 100 million followers, and Ben is one of them.

1. **The same beginning.** The tweet is saved and confirmed, and the fanout service picks up the event. Up to here nothing is different.
2. **Who follows the star?** The answer is 100 million. Each of them has a timeline of their own.
3. **A quick calculation.** One write takes about 10 microseconds. One after another, 100 million writes take 1,000 seconds. New tweets should appear within 5 seconds.
4. **No push for this tweet.** Writing into every timeline is called push, and here it is skipped. The tweet stays in the tweet DB, and readers get it when they open the app.

*Would more workers not solve the problem?* They would make this one tweet faster. But every tweet of every star would still cause 100 million writes. The cache would have to take them all at once, next to the tweets of everybody else. Skipping the push removes the work and does not only spread it.

**Ben opens the app.** Ben follows Ana, who has 200 followers, and a star with 100 million. Ana’s tweet 7 was written into his timeline (a push). The star’s tweet 8 was not.

1. **Read the prepared list.** The feed service reads Ben’s timeline from the cache. One quick read brings 800 IDs, among them Ana’s tweet 7.
2. **Ask for the stars.** The feed service asks for the latest tweets of the few stars Ben follows. Tweet 8 is among them.
3. **Two lists become one.** The IDs grow with time. So sorting both lists by ID puts the tweets in order of time, newest first.
4. **From IDs to tweets.** So far there are only IDs. Now the feed service gets text, author and pictures for the newest 500.
5. **The best 20 go to Ben.** In the “For You” mode the ranking service scores them and picks 20. All of this takes about 45 milliseconds on the servers.

*If fetching works for stars, why not fetch everything and never push?* Ben follows a few stars, but perhaps 200 normal accounts. Without the push, each look at the app would have to collect tweets from all of them, up to 500,000 times per second for all users. Push is cheap for small accounts, fetching is cheap for big ones.

</details>

<!-- flow:end -->

---

### 7.3 Follower Graph at Scale

Twitter's original solution was **FlockDB**, a MySQL-based [graph database](../../Level-07-Big-Data-and-Specialized/08-Specialized-Databases/README.md) optimized for adjacency list lookups. Modern choices:

- **Nebula Graph / JanusGraph** — native distributed graph, handles billion-edge graphs.
- **MySQL adjacency table + sharding** — simpler ops, Twitter's original approach.

Key query patterns:

```sql
-- Who follows user X? (fan-out list)
SELECT follower_id FROM followers WHERE followee_id = X LIMIT 50000;

-- Who does user Y follow? (build timeline on cold-start)
SELECT followee_id FROM followers WHERE follower_id = Y LIMIT 5000;
```

Both queries must be fast. Use **two sharding strategies in parallel** (or a graph DB):
- Shard 1: keyed by `followee_id` → fast fan-out reads.
- Shard 2: keyed by `follower_id` → fast "who do I follow" reads.

This is a **dual-write** pattern: every follow action writes to both shards. Eventual consistency between the two is acceptable.

---

### 7.4 Feed Ranking

Twitter ships two modes:

1. **Chronological ("Latest")** — sort by tweet_id descending. Trivial; served directly from cache.
2. **Algorithmic ("For You")** — ML model scores each candidate tweet. Signals include:
    - Author relationship strength (how often you interact)
    - Engagement velocity (likes/RT rate in first N minutes)
    - Recency decay
    - Content embeddings (topic affinity)

The Ranking Service sits **between** the Feed Service and the client. It's [stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md), horizontally scalable, and operates on a candidate set (top 500 from cache) to produce a final ranked list (top 20 to return).

Latency budget: cache read ~5 ms + ranking inference ~30 ms + hydration ~10 ms = ~45 ms server-side, well within 200 ms SLA.

```mermaid
flowchart LR
    SRC1["In-network candidates<br/>800 from the timeline cache"]
    SRC2["Celebrity candidates<br/>fan-out on read"]
    SRC3["Out-of-network candidates<br/>topics and embeddings"]
    FEAT["Feature extraction<br/>author affinity, engagement velocity,<br/>recency decay, topic embedding"]
    MODEL["ML scorer<br/>probability of like, reply, dwell<br/>about 30 ms for 500 candidates"]
    FILT["Filters<br/>blocked authors, already seen,<br/>diversity: not 5 in a row from one author"]
    OUT["Top 20 returned<br/>next page served from the same ranked list"]

    SRC1 --> FEAT
    SRC2 --> FEAT
    SRC3 --> FEAT
    FEAT --> MODEL --> FILT --> OUT

    style SRC1 fill:#dbeafe,color:#000
    style SRC2 fill:#dbeafe,color:#000
    style SRC3 fill:#dbeafe,color:#000
    style FEAT fill:#fef9c3,color:#000
    style MODEL fill:#fde68a,color:#000
    style FILT fill:#fef9c3,color:#000
    style OUT fill:#bbf7d0,color:#000
```

*Caption: Ranking is a funnel — cheap candidate generation from caches, then an expensive model on a few hundred items, then filters. The model never sees the whole corpus; that's what keeps it inside the latency budget.*

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

### Hot Spots

| Bottleneck | Symptom | Mitigation |
|---|---|---|
| Celebrity tweet | 300 M Redis writes in seconds | Hybrid fan-out; skip push for heavy-hitters |
| Redis timeline shard | One shard holds all timelines for user_id range | [Consistent hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md); autoscaling shard count |
| Kafka consumer lag | Fan-out queue backs up during viral events | Increase consumer parallelism; partition by author_id |
| Graph DB read spike | Everyone follows the same celebrity | Cache follower lists (TTL 60 s) in Memcached |
| Tweet DB write surge | Live event + everyone live-tweeting | Vitess sharding; async write buffer via Kafka |

### Failure Modes

**Redis node failure** — Redis Cluster replicates each slot to N replicas. On primary failure, replica is elected primary within seconds. Timeline writes during this window are lost; the feed shows slightly stale content — acceptable (eventual consistency).

**Fanout Service crash mid-fan-out** — Kafka offset is not committed until fan-out completes. On restart, the service replays the same tweet event. Fan-out writes must be **[idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)** (`ZADD` in Redis is idempotent — re-adding a member with the same score is a no-op).

**Feed Service cache miss storm (cold start)** — If Redis restarts, every user's first request misses. Use **load-shedding + staggered warm-up**: return partial results from Tweet DB and populate cache asynchronously; never let a cold start stampede kill the DB.

**Graph DB unavailable** — Return a degraded timeline (only tweets from a subset of followees stored in local fan-out queue) rather than an error. Graceful degradation is better than 503.

### Scaling Numbers

```
Fanout workers:  500 M tweets/day × avg 200 followers = 100 B Redis writes/day
                 → 100 B / 86,400 ≈ 1.2 M ZADD/s
                 → At 50,000 ZADD/s per Redis node → ~24 Redis primaries needed

Read traffic:    500,000 timeline reads/s
                 At 10,000 ZRANGE/s per Redis node → ~50 Redis read replicas
```

---

## 9. ⚖️ Trade-offs & Alternatives

### Fan-out-on-Write vs Fan-out-on-Read

You already analyzed this in §7.1. The key insight for an interview: **pure push doesn't work at celebrity scale; pure pull doesn't work at read scale**. Always land on the hybrid.

### SQL vs NoSQL for Tweet Storage

Twitter historically stored tweets in sharded **MySQL** (via its in-house Gizzard framework) despite massive scale — Vitess provides similar horizontal sharding while preserving SQL semantics, transactions, and a proven ops model. NoSQL (Cassandra, DynamoDB) would also work and is used by some competitors; the trade-off is eventual consistency on counters vs easier ops.

### Chronological vs Algorithmic Feed

Chronological is simpler, faster, and users trust it more. Algorithmic keeps users in the app longer (per Twitter's own A/B tests). Twitter/X ships both and lets users toggle. Designing for both means your system stores raw chronological order in cache and applies ranking as a stateless layer on top — no re-architecture needed.

### Tweet ID Strategy: Snowflake vs UUIDv7

Twitter invented **Snowflake** IDs: 64-bit integers composed of timestamp (41 bits), datacenter ID (5 bits), worker ID (5 bits), sequence (12 bits). This gives ~4,000 IDs/ms per worker, is globally unique without coordination, and sorts chronologically. UUIDv7 solves the same problem with a UUID format — interchangeable for this design.

### Caching TTL vs Storage Cost

Keeping 800 tweets × 300 M users × 100 bytes = 24 TB in Redis is expensive. In practice:
- Only **hot timelines** are kept in full: users active in the last few hours, about 30 M at any moment → ~2.4 TB instead of 24 TB.
- Inactive users' timelines are re-hydrated on demand.

---

## 10. 🌐 How It's Actually Done

### Twitter's Timeline Architecture (2012 onward)

Twitter described its fan-out system in the "Timelines at Scale" talk (Raffi Krikorian, QCon):

- **Timeline Service** — keeps every active user's home timeline in RAM across a Redis cluster. Each timeline is a list capped at about 800 tweet IDs, replicated on three machines.
- **Fanout Service** — takes each new tweet off a queue, looks up the author's followers in the social graph service, and inserts the tweet ID into every follower's timeline. A tweet from an account with millions of followers could take seconds to fan out, which is what motivated the hybrid approach in §7.1.
- **FlockDB** — custom MySQL-backed graph DB for follower/following lists; later phased toward internal services.
- **Manhattan** — Twitter's own distributed key-value store (with pluggable storage engines) used for tweets, direct messages, and user data; replaced much of its MySQL and Cassandra usage.
- **Snowflake** — open-sourced in 2010, now the standard for distributed ID generation.

### 2023 Rewrite (X / "Twitter 2.0")

After the 2022 acquisition, Twitter/X restructured engineering significantly:

- Consolidated its data center footprint (the Sacramento site was shut down at the end of 2022) and cut cloud spending.
- Open-sourced the **recommendation algorithm** in 2023 — the codebase reveals the "heavy ranker" ML model, and candidate sourcing split between in-network (RealGraph) and out-of-network sources (SimClusters, GraphJet).

### Key Lessons from Production

1. **Pre-compute is king** — Twitter found that any computation done at read time adds hundreds of ms; fan-out-on-write is worth the write amplification for 99 % of users.
2. **Graceful degradation beats hard dependencies** — the feed service returns stale or partial data rather than erroring; users tolerate a slightly old tweet far more than an empty feed.
3. **Idempotency everywhere** — retries in distributed fan-out are safe only because Redis ZADD and DB upserts are idempotent; design for at-least-once delivery.
4. **Observability over perfection** — Twitter ships per-tweet fan-out latency histograms, cache hit rates, and Kafka consumer lag as first-class metrics; alerting on lag before users feel it.

---

## 11. 📝 Summary

| Decision | Choice | Why |
|---|---|---|
| Fan-out strategy | **Hybrid** — push for normal users, pull-merge for celebrities | Balances write amplification vs read latency |
| Timeline storage | **Redis Sorted Set** (score = tweet_id) | O(log N) insert, O(log N + M) range read, fits in RAM |
| Tweet persistence | **MySQL + Vitess** sharded by tweet_id | Proven ops, SQL semantics, horizontal scale |
| Follower graph | **Adjacency table** (dual-shard) or graph DB | Fast fan-out lookup AND fast "who do I follow" |
| ID generation | **Snowflake** (64-bit, time-ordered) | No coordination, globally unique, sort-by-time free |
| Feed ranking | **Chronological first, ML re-rank optional** | Cheap default; ranking is a stateless add-on |
| Media | **S3 + CDN** | Offloads massive bandwidth; globally cached |
| Consistency | **Eventual** (timeline lag ≤ 5 s) | Necessary for the heavy read:write skew at this scale |

### The Three Things to Remember in an Interview

1. **Heavy read:write skew (~30:1 by requests)** → optimize for reads, pre-compute feeds, use cache as the primary read path.
2. **Celebrity / hot-key problem** → never push to 100 M timelines synchronously; use the hybrid approach with a follower-count threshold.
3. **Redis sorted set per user** → the timeline cache is the product; the Tweet DB is the source of truth but should rarely be hit at read time.

If you can whiteboard the hybrid fan-out flow, explain the Beyoncé edge case, and size the Redis cluster, you have a complete senior-level answer.

---

<!-- nav:start -->

⬅️ **Previous:** [05 · Web Crawler](../05-Web-Crawler/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [07 · Instagram](../07-Instagram/README.md)

<!-- nav:end -->
