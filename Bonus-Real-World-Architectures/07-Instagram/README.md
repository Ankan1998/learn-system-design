# Design Instagram

> A photo and video sharing social platform where users upload media, follow others, and consume algorithmically-ranked feeds and ephemeral Stories.

**Difficulty:** ⭐⭐⭐⭐ · **Builds on:** [Level 2 – Data Layer](../../Level-02-Data-Layer/README.md) · [Level 1 – Caching](../../Level-01-Building-Blocks/03-Caching/README.md) · [06 – News Feed / Twitter](../06-News-Feed-Twitter/README.md)

---

## 1. 🎯 Problem & Scope

Instagram started as a simple photo filter app. Today it handles billions of daily interactions across photos, Reels, Stories, and DMs. For a senior-level interview you're expected to cover:

- **Photo upload pipeline** – reliably ingest large files, process them into multiple resolutions, and serve via CDN globally.
- **Feed generation** – show each user a ranked, personalized feed of posts from people they follow (and beyond).
- **Stories** – 24-hour ephemeral content with distinct access patterns.
- **Social graph** – follower/following relationships at scale.
- **Engagement counters** – likes and comments, with the "hot celebrity post" problem.

Out of scope for one interview: Reels encoding, DMs, ads ranking, explore page ML, notification delivery.

---

## 2. 📋 Requirements

### Functional

1. Users can **upload photos** (and short videos); the system processes and stores them.
2. Users can **follow / unfollow** other users.
3. Users see a **home feed** of recent posts from people they follow, ranked by recency (or optionally ranked by engagement).
4. Users can **like and comment** on posts.
5. Users can post **Stories** that expire after 24 hours.
6. Any user can **view a profile** (grid of their posts).
7. Photos are served through a **CDN** with fast global latency.

### Non-Functional

| Property | Target |
|---|---|
| Availability | 99.99 % (≤ 52 min downtime/year) |
| Upload latency | Photo visible in feed within 5 seconds of upload |
| Feed read latency | p99 < 200 ms |
| Photo serve latency | p99 < 50 ms (from CDN edge) |
| Durability | 99.999999999 % (11 nines) – S3-class storage |
| Scale | 2 B MAU, 500 M DAU |
| Consistency | Eventual – a new post appearing seconds late is acceptable; likes/counters can lag |

---

## 3. 🧮 Capacity Estimation

### Users & Traffic

```
MAU  = 2,000,000,000
DAU  = 500,000,000        (25 % of MAU)

Photo uploads/day = 100,000,000
Uploads/sec (peak, 3× avg) = 100M / 86,400 × 3 ≈ 3,500 RPS

Feed reads/day ≈ DAU × 5 sessions × 2 pages = 5,000,000,000
Feed reads/sec (peak) ≈ 5B / 86,400 × 3 ≈ 174,000 RPS
```

### Storage

```
Average compressed photo size = 3 MB
Originals/day       = 100M × 3 MB     = 300 TB/day
Processed variants  × 3 (thumbnail 150px, medium 600px, HD 1080px)
                    = 100M × (0.05 + 0.5 + 1.5) MB = 205 TB/day
Total new storage/day ≈ 505 TB
10-year raw storage = 505 TB × 365 × 10 ≈ 1.8 EB
With replication (3×)                  ≈ 5.5 EB
```

### Bandwidth

```
Uploads:   3,500 RPS × 3 MB    = 10.5 GB/s  ingress
Reads:    174,000 RPS × 0.5 MB = 87 GB/s    egress  (mostly served from CDN PoPs)
CDN offload expected: ~98 %    → origin egress ≈ 1.7 GB/s
```

### Metadata Database

```
Posts/day = 100M  →  Posts/year = 36.5B
Row size (photo_id, user_id, caption, timestamps, location, ~20 cols) ≈ 1 KB
Posts table size/year ≈ 36.5 TB   (sharded across PostgreSQL clusters)
```

---

## 4. 🔌 API Design

All endpoints require [OAuth 2.0](../../Level-03-Communication/08-Authentication-and-Authorization/README.md) bearer token. Media is multipart/form-data; reads are JSON.

```
# Upload a photo
POST /v1/media/upload
Content-Type: multipart/form-data
Body: { file: <binary>, caption: string, location?: GeoPoint, tags?: string[] }
→ 202 Accepted  { upload_id: "u_abc123", status_url: "/v1/media/u_abc123/status" }

# Poll processing status (or receive webhook)
GET /v1/media/{upload_id}/status
→ 200 { state: "processing" | "ready" | "failed", variants: { thumb, medium, hd } }

# Get home feed (cursor-based pagination)
GET /v1/feed?limit=20&cursor=<opaque_token>
→ 200 { posts: [ PostObject ], next_cursor: "...", has_more: true }

# Like a post
POST /v1/posts/{post_id}/like
→ 204 No Content

# Unlike a post
DELETE /v1/posts/{post_id}/like
→ 204 No Content

# Add a comment
POST /v1/posts/{post_id}/comments
Body: { text: string, reply_to?: comment_id }
→ 201 { comment_id, created_at }

# Get comments (threaded, paginated)
GET /v1/posts/{post_id}/comments?limit=20&cursor=<token>

# Follow a user
POST /v1/users/{user_id}/follow
→ 204 No Content

# Get a user's profile grid
GET /v1/users/{user_id}/posts?limit=12&cursor=<token>

# Post a Story
POST /v1/stories
Content-Type: multipart/form-data
Body: { file: <binary>, duration_sec?: int, sticker_data?: JSON }
→ 201 { story_id, expires_at }

# Get Stories for users you follow
GET /v1/stories/feed
→ 200 { story_reels: [ { user_id, stories: [ StoryObject ] } ] }
```

---

## 5. 🗄️ Data Model

### Entity-Relationship Overview

```mermaid
erDiagram
    USER {
        bigint user_id PK
        varchar username
        varchar email
        varchar bio
        varchar profile_pic_url
        timestamp created_at
        boolean is_private
    }
    POST {
        bigint post_id PK
        bigint user_id FK
        text caption
        point location
        varchar[] hashtags
        timestamp created_at
        int like_count
        int comment_count
    }
    MEDIA_VARIANT {
        bigint variant_id PK
        bigint post_id FK
        varchar resolution
        varchar s3_key
        varchar cdn_url
        int width_px
        int height_px
    }
    FOLLOW {
        bigint follower_id FK
        bigint followee_id FK
        timestamp created_at
    }
    LIKE {
        bigint post_id FK
        bigint user_id FK
        timestamp created_at
    }
    COMMENT {
        bigint comment_id PK
        bigint post_id FK
        bigint user_id FK
        bigint parent_comment_id
        text body
        timestamp created_at
    }
    STORY {
        bigint story_id PK
        bigint user_id FK
        varchar s3_key
        varchar cdn_url
        timestamp created_at
        timestamp expires_at
        jsonb sticker_data
    }

    USER ||--o{ POST : "creates"
    POST ||--o{ MEDIA_VARIANT : "has"
    USER ||--o{ FOLLOW : "follows"
    USER ||--o{ LIKE : "gives"
    POST ||--o{ LIKE : "receives"
    POST ||--o{ COMMENT : "has"
    USER ||--o{ STORY : "posts"
```

*Caption: Notice that media files are not stored in rows — POST and STORY only hold S3 keys and CDN URLs, with each post owning several resolution variants.*

### Storage Technology Choices

| Data | Store | Why |
|---|---|---|
| User profiles, post metadata | **PostgreSQL** (sharded) | Rich queries, ACID, mature tooling; Instagram's real choice |
| Social graph (followers) | **PostgreSQL** or **Cassandra** | Graph is wide but reads are key-value (`followees of X`); Cassandra excels at wide-row fan-out |
| Feed cache | **Redis** sorted sets | O(log N) ranked push/pop; TTL eviction |
| Likes (hot counters) | **Redis** + async flush | In-memory increments handle celebrity bursts |
| Photo / video files | **Amazon S3** (or equivalent [object store](../../Level-02-Data-Layer/09-Object-Storage/README.md)) | Infinite scale, 11-nine durability, lifecycle policies |
| Stories | **Redis** (metadata + TTL) + S3 (media) | Automatic key expiry; no DB sweep needed |
| CDN | **CloudFront / Akamai** | Edge caching near users; >98 % cache hit ratio for photos |

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    classDef client fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef gateway fill:#e0f2fe,stroke:#7dd3fc,color:#000
    classDef service fill:#dcfce7,stroke:#86efac,color:#000
    classDef storage fill:#fef9c3,stroke:#fde047,color:#000
    classDef cache fill:#fce7f3,stroke:#f9a8d4,color:#000
    classDef cdn fill:#f3e8ff,stroke:#d8b4fe,color:#000
    classDef queue fill:#ffedd5,stroke:#fdba74,color:#000

    MOBILE["📱 Mobile / Web Client"]:::client

    CDN["🌐 CDN Edge<br/>(CloudFront / Akamai)"]:::cdn
    APIGW["API Gateway<br/>(Auth · Rate-limit · TLS)"]:::gateway

    UPLOAD["Upload Service<br/>(receives multipart)"]:::service
    IMG["Image Processing<br/>Worker (Lambda / ECS)<br/>resize · thumbnail · strip EXIF"]:::service
    FEED["Feed Service<br/>(fan-out on write)"]:::service
    SOCIAL["Social Graph<br/>Service"]:::service
    ENGAGE["Engagement Service<br/>(likes · comments)"]:::service
    STORY["Story Service<br/>(24 h TTL)"]:::service
    NOTIF["Notification<br/>Service"]:::service

    S3["☁️ S3 Object Store<br/>(originals + variants)"]:::storage
    PGMETA["PostgreSQL<br/>Post Metadata<br/>(sharded)"]:::storage
    PGUSER["PostgreSQL<br/>User / Profile DB"]:::storage
    PGGRAPH["PostgreSQL / Cassandra<br/>Social Graph"]:::storage
    PGCMT["PostgreSQL<br/>Comments DB"]:::storage

    REDIS["Redis Cluster<br/>(feed cache · hot counters)"]:::cache
    REDISSTORY["Redis<br/>(Story metadata · TTL)"]:::cache

    MQ["Message Queue<br/>(Kafka / SQS)<br/>upload events · fan-out jobs"]:::queue

    MOBILE -->|"HTTPS reads (feed, profile)"| CDN
    CDN -->|"cache miss"| APIGW
    MOBILE -->|"write requests (upload, like, follow)"| APIGW

    APIGW --> UPLOAD
    APIGW --> FEED
    APIGW --> SOCIAL
    APIGW --> ENGAGE
    APIGW --> STORY

    UPLOAD -->|"raw file"| S3
    UPLOAD -->|"upload_ready event"| MQ
    MQ -->|"trigger"| IMG
    IMG -->|"read original"| S3
    IMG -->|"write variants (thumb·med·hd)"| S3
    IMG -->|"variants ready event"| MQ
    MQ --> FEED

    FEED -->|"write post to"| PGMETA
    FEED -->|"fan-out post_id to followers"| REDIS
    FEED -->|"read follower list"| PGGRAPH

    SOCIAL -->|"write/read follow edges"| PGGRAPH

    ENGAGE -->|"like delta"| REDIS
    ENGAGE -->|"async flush"| PGMETA
    ENGAGE -->|"comment write"| PGCMT

    STORY -->|"media upload"| S3
    STORY -->|"metadata + TTL"| REDISSTORY

    FEED -->|"read cached feed"| REDIS
    CDN -->|"serve variants"| S3

    ENGAGE --> NOTIF
    SOCIAL --> NOTIF
```

*Caption: Notice that uploads are asynchronous — the raw file lands in S3, and only after processing emits a variants-ready event does the Feed Service fan the post out.*

**Walk-through: what happens when you post a photo**

1. **Client → Upload Service** — your app sends the photo as multipart/form-data over HTTPS. Upload Service writes the raw file to S3 and immediately returns `upload_id` (202 Accepted).
2. **Upload event → Kafka** — Upload Service publishes `{ upload_id, user_id, s3_key }` to a Kafka topic.
3. **Image Processing Worker** — consumes the event, reads the original from S3, strips all EXIF metadata (privacy), generates three variants (150 px thumbnail, 600 px medium, 1080 px HD), and writes them back to S3. Publishes a `variants_ready` event.
4. **Feed Service** — consumes `variants_ready`, writes post metadata row to PostgreSQL, reads the follower list from the social graph store, then fans out `post_id` to the Redis sorted-set feed of each follower (see Section 7).
5. **Followers open the app** — Feed Service reads their Redis sorted set, hydrates post details from PostgreSQL, returns enriched feed JSON. The API Gateway returns the response; photos are served from the CDN edge (not origin).

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: From Upload to Feed

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/07-Instagram/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Ana posts a photo.** Ana takes a photo of 3 MB and taps “Share”.

1. **The original is saved.** The upload service takes the photo and puts the original file into the storage.
2. **An early answer.** 202 means: accepted, but not finished. At the same time the event upload_ready goes into the queue. Ana can put her phone away.
3. **A worker takes the job.** A free image worker takes the event and loads the original. The event stays in the queue until the job is done.
4. **One photo becomes three.** First it removes hidden data such as the GPS position (EXIF). Then it makes three sizes: 150, 600 and 1080 pixels wide.
5. **The photo is ready.** The worker reports the job as done and puts a new event into the queue. Now the feed service can take over.

*Why does the upload service not resize the photo itself?* Resizing takes a second or two and much computing power, while receiving a file is easy work. At New Year three times as many photos can arrive. The queue then grows for a while and the workers catch up, but uploads are still accepted at once.

**Ben sees the photo.** Ana’s photo is ready in three sizes, and the event variants_ready is in the queue. Ben is one of her 300 followers.

1. **The post is written down.** The feed service takes the event and saves the post with its text, time and links to the photo.
2. **Who follows Ana?** The social graph returns all 300 followers. Ben is one of them.
3. **Into 300 feeds.** The ID of the post goes into the feed of each follower. The photo itself is not copied.
4. **Ben opens the app.** Ben’s feed is already there. The feed service gets the details of each post from the post DB and sends them. They contain links to the photos.
5. **The photo arrives.** The link leads to a CDN (content delivery network) server near Ben. If it has no copy yet, it gets one from S3 and keeps it.

*Why does the feed service wait for variants_ready, and not for upload_ready?* Otherwise Ben could see the post while the small sizes do not exist yet, and get a broken picture. The original is no replacement: it is big, and it still contains hidden data such as the place where Ana took it.

**A worker crashes.** Ana has posted a photo. The original is stored, and the event upload_ready waits in the queue. Two image workers are looking for work. Each photo needs three sizes: 150, 600 and 1080 pixels.

1. **Two of three are done.** Worker 1 takes the event and starts. The files with 150 and 600 pixels are already stored.
2. **Worker 1 crashes.** Now it crashes. The file with 1080 pixels does not exist, and nobody has reported the job as done.
3. **The job comes back.** No report has come in time, so the queue delivers the event again, now to worker 2. This worker does not know how far worker 1 got and starts from the beginning.
4. **All three sizes once more.** The names are made from the user, the post and the size. So worker 2 writes to the same names, and two files are replaced by equal ones.
5. **Now it is done.** Worker 2 confirms the job and reports that the photo is ready. Apart from a short delay, nobody noticed the crash.

*What would go wrong if every attempt used new, random file names?* Each crash would leave files behind that no post points to, and somebody would have to search for them. With fixed names a second attempt cleans up after the first. This is called idempotent: doing it twice has the same effect as doing it once.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Image Processing Pipeline

```mermaid
flowchart LR
    classDef step fill:#dcfce7,stroke:#86efac,color:#000
    classDef store fill:#fef9c3,stroke:#fde047,color:#000
    classDef queue fill:#ffedd5,stroke:#fdba74,color:#000

    RAW["S3: raw upload<br/>(original JPEG/HEIC)"]:::store
    WORKER["Processing Worker<br/>(ECS / Lambda)"]:::step
    EXIF["1 · Strip EXIF<br/>(GPS, device, author)"]:::step
    THUMB["2 · Resize → 150 px<br/>thumbnail (WebP)"]:::step
    MED["3 · Resize → 600 px<br/>medium (WebP)"]:::step
    HD["4 · Resize → 1080 px<br/>HD (WebP)"]:::step
    S3OUT["S3: variants bucket<br/>(CDN-origin)"]:::store
    INVAL["CDN invalidation<br/>(optional on update)"]:::step
    DB["PostgreSQL<br/>post.cdn_url[] updated"]:::store

    RAW --> WORKER
    WORKER --> EXIF
    EXIF --> THUMB & MED & HD
    THUMB --> S3OUT
    MED --> S3OUT
    HD --> S3OUT
    S3OUT -->|"CloudFront reads on first request"| INVAL
    S3OUT --> DB
```

*Caption: Notice that EXIF is stripped once up front, then the three resizes run in parallel before all variants land in the CDN-origin bucket.*

Key decisions:
- **WebP output** — ~30 % smaller than JPEG at the same quality; supported by all modern clients.
- **EXIF stripping** — mandatory for user privacy; done before any CDN distribution.
- **Parallel resizes** — thumbnail, medium, and HD are generated concurrently inside the worker (goroutine / thread pool), keeping per-photo processing under 2 seconds on average.
- **[Idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) workers** — if the worker crashes mid-flight, Kafka re-delivers the event. Writing variants to S3 with a deterministic key (`{user_id}/{post_id}/{resolution}.webp`) makes re-processing safe.
- **Lambda vs. ECS** — Lambda handles bursty traffic cheaply; ECS (containers) is preferred for large video frames where Lambda's 15-min timeout and 10 GB memory could be limiting.

### 7.2 Feed Generation – Fan-Out on Write (Push Model)

> This is a specialised extension of the pattern covered in [06 – News Feed / Twitter](../06-News-Feed-Twitter/README.md). Read that first.

Instagram uses a **hybrid push/pull** model:

| User type | Strategy |
|---|---|
| Regular user (< ~1 M followers) | **Fan-out on write** – post_id pushed to every follower's Redis feed list at upload time |
| Celebrity / mega-influencer (> 1 M followers) | **Pull on read** – feed reader fetches their latest posts at request time and merges with the cached feed |

**Redis data structure per user:**

```
Key: feed:{user_id}
Type: Sorted Set
Score: post_created_at (Unix epoch ms)  ← enables chronological ordering
Member: post_id

ZADD feed:42 1719820800000 post_789
ZREVRANGE feed:42 0 19  → latest 20 post_ids
```

Feed hydration then does a pipelined `MGET` against the post metadata cache (or PostgreSQL) for the 20 post_ids.

**Why not fan-out on read (pull only)?** At 500 M DAU each opening the app 5× per day, a pure pull model would overwhelm the social graph DB. Pre-computed feeds shift work to write time, amortizing the cost.

### 7.3 Like Counters – The Hot Post Problem

A celebrity post (Selena Gomez, ~400 M followers) can receive **millions of likes per minute**. Updating `post.like_count` in PostgreSQL on every like would cause write hot-spots and lock contention.

**Solution: Redis counter with async flush**

```
On like:
  INCR  like_count:{post_id}
  SADD  dirty_like_posts {post_id}     ← track which posts need flushing

Background job (every 5 s):
  SMEMBERS dirty_like_posts  → batch of post_ids
  For each post_id:
    count = GETDEL like_count:{post_id}
    UPDATE posts SET like_count = like_count + count WHERE post_id = ?
  SREM dirty_like_posts ...
```

This batches potentially thousands of individual updates into a handful of DB writes per flush cycle. The like count displayed to users is the durable total from PostgreSQL (cached) plus the delta still waiting in Redis (fast, approximate).

**Deduplication** — store `{post_id, user_id}` in a Redis set to prevent double-likes before the async DB write, with a unique `(post_id, user_id)` key in the database as the final guard. (Not a Bloom filter: a false positive would silently reject a genuine like.)

### 7.4 Stories – 24-Hour TTL Storage

Stories have fundamentally different access patterns from posts:
- **Short-lived** — must auto-expire after exactly 24 hours.
- **Sequential reads** — viewers consume all stories from a user in order.
- **Separate from the main feed** — shown as a separate horizontal tray.

**Design:**

```
Redis HASH key:  story:{story_id}
  Fields: user_id, s3_key, cdn_url, created_at, sticker_data
Redis TTL: EXPIREAT story:{story_id} {created_at + 86400}   ← automatic cleanup

Redis SORTED SET per user:  user_stories:{user_id}
  Score: created_at epoch
  Member: story_id
  TTL on the set: 25 hours (longer to handle late reads)

On TTL expiry: a keyspace notification triggers S3 object tagging → S3 lifecycle rule deletes media in 7 days (allows recovery window)
```

Media is still stored on S3 + CDN. The Redis TTL handles **metadata expiry** so expired stories are never returned to viewers. Periodic cleanup jobs reconcile any Redis-S3 gaps.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

### Upload Ingestion Spikes

**Problem:** Major events (concerts, New Year) can triple upload rates within minutes.

**Solution:** Upload Service is [stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md) and auto-scales horizontally behind a [load balancer](../../Level-01-Building-Blocks/02-Load-Balancing/README.md). S3's multipart upload API handles large files in parallel chunks. Kafka buffers the processing queue, decoupling ingestion from processing speed.

### Social Graph Reads During Feed Generation

**Problem:** Fan-out for a user with 500 K followers requires reading all 500 K follower IDs and writing 500 K Redis keys — within seconds to meet the 5-second SLA.

**Solution:**
- Store follower lists in Cassandra using `user_id` as partition key — a single partition scan fetches all followers.
- Fan-out is parallelized: multiple worker threads process sub-ranges of the follower list concurrently.
- For mega-influencers the fan-out is skipped entirely (pull model).

### PostgreSQL Sharding

Instagram sharded PostgreSQL by `user_id` early. Each shard holds all posts, comments, and profile data for a range of user IDs. Cross-shard queries (e.g., joining posts from two users) are resolved in the application layer, not the DB.

**Shard key choice:** `user_id` (not `post_id`) — because the most common query pattern is "all posts by user X" (profile page), which is then a single-shard scan.

### CDN Cache Invalidation

**Problem:** Users who update a profile photo or delete a post expect the change to be visible globally within seconds.

**Solution:**
- Photo updates use **new S3 keys** (immutable objects; no invalidation needed).
- Deletes send a targeted CloudFront invalidation for the specific path; costs are low because deletes are rare relative to reads.

### Redis Failure

**Problem:** If the feed Redis cluster goes down, all home-feed reads fail.

**Solution:**
- Redis Cluster with 3 replicas per shard; automatic failover via Redis Sentinel / Cluster promotion.
- **Fallback:** Feed Service falls back to a direct PostgreSQL pull (slower, but functional). [Circuit breaker](../../Level-05-Architecture-Patterns/06-Resilience-Patterns/README.md) pattern controls the fallback to avoid DB overload.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Choice Made | Alternative | Why this one |
|---|---|---|---|
| Feed model | Hybrid push/pull | Pure pull | Push eliminates per-read graph traversal for 99 % of users |
| Like counter | Redis + async flush | DB row per like | DB can't sustain 10 M writes/min on a single post |
| Media storage | S3 + CDN | Self-hosted NFS | S3 durability and CloudFront PoPs globally are hard to beat |
| Photo format | WebP | JPEG 2000, AVIF | WebP has near-universal browser/OS support as of 2023 |
| Story expiry | Redis TTL + keyspace events | Cron job scanning DB | Redis TTL is exact and avoids expensive full-table scans |
| Graph store | Cassandra wide rows | Neo4j | Cassandra's write throughput and partition-key model fits follow edges better than a graph DB at this scale |
| DB for metadata | PostgreSQL (sharded) | MySQL, DynamoDB | Instagram's existing stack; rich query support; sharding proved sufficient |

---

## 10. 🌐 How It's Actually Done

Instagram's engineering blog reveals several real decisions:

**A Django Monolith That Stayed a Monolith**
Instagram started as a Python/Django app talking to a single PostgreSQL instance, and its core web tier is still one very large Django codebase serving billions of users. Instead of splitting it into [microservices](../../Level-05-Architecture-Patterns/01-Monolith-vs-Microservices/README.md), they scaled the monolith: sharded PostgreSQL underneath it, moved the hottest paths into dedicated backends (feed, search, ML ranking), migrated to Python 3 without downtime, and built Cinder, their own performance-oriented fork of CPython.

**PostgreSQL Sharding (logical shards)**
Rather than migrating to a distributed DB, Instagram split data into thousands of logical shards (PostgreSQL schemas) mapped onto far fewer physical servers, with the application routing queries by `user_id`. This let them keep SQL semantics while distributing data. IDs are generated inside PostgreSQL (41-bit time, 13-bit logical shard ID, 10-bit sequence), per their 2012 "Sharding & IDs at Instagram" post.

**Cassandra for Feeds and Inboxes, TAO for the Graph**
Instagram adopted Cassandra early for write-heavy data such as activity feeds, direct-message inboxes, and fraud signals, and later built Rocksandra (Cassandra with a RocksDB storage engine) to cut the tail latency caused by JVM garbage collection. After moving into Facebook's data centers (2013–2014), its follow graph became a natural fit for TAO, Facebook's graph store. The wide-row layout in this design ("all follower IDs of user X in one partition") is the same idea in open-source form.

**Memcached and Redis**
Early Instagram used Memcached extensively for caching post data, and Redis for the main feed, activity feed, and sessions (per their 2011 "What Powers Instagram" post). Both are still used in the modern stack.

**Direct-to-Storage Uploads (Presigned URLs)**
The design above routes bytes through the Upload Service to keep the walk-through simple. Most production systems go one step further: the client asks for a presigned object-store URL and uploads straight to storage, so the Upload Service handles only the pre-auth step and the upload-complete callback. That takes ~10 GB/s of ingress off your application servers. (Instagram itself left AWS for Facebook's data centers in 2013–2014, so its media now lands in Facebook's own blob storage.)

**IGTV / Reels Media Pipeline**
Video uses a separate transcoding pipeline (similar to the image pipeline but with ffmpeg-based workers) producing HLS (`.m3u8`) playlists at multiple bitrates — adaptive streaming without a dedicated media server.

**Vacuum / EXIF Scrubbing**
Instagram strips EXIF metadata such as GPS coordinates from the photos it serves. Do this server-side even if the client already did — defense-in-depth against metadata leakage.

**Stories and TTLs**
Stories expire after 24 hours, which maps directly onto store-level TTLs: Cassandra supports them per write (`USING TTL`) or per table (`default_time_to_live`), and Redis supports them per key. Whichever store holds the metadata, expiry becomes a storage feature instead of a cleanup job.

---

## 11. 📝 Summary

| Layer | Key Insight |
|---|---|
| **Upload** | Upload Service (or a presigned URL) → S3; decoupled from processing via Kafka |
| **Processing** | Parallel resize workers; WebP output; EXIF stripped before CDN |
| **CDN** | 98 %+ cache hit rate; immutable URLs mean no invalidation |
| **Metadata** | Sharded PostgreSQL by `user_id`; no cross-shard JOINs |
| **Social Graph** | Cassandra wide rows; fast `follower_id` bulk reads |
| **Feed** | Hybrid push/pull; Redis sorted sets; celebrity posts pulled on read |
| **Likes** | Redis INCR + async batch flush to PostgreSQL; Redis-set deduplication |
| **Stories** | Redis TTL for metadata; S3 + CDN for media; Cassandra TTL column as alternative |
| **Failure** | Redis failover + PostgreSQL fallback; circuit breakers; Kafka replay |

**For the interview:** Lead with the upload pipeline and fan-out tradeoff. The hot-counter problem and the hybrid feed model are the two places interviewers dig deep — know the Redis patterns cold. Mention Instagram's real PostgreSQL sharding journey to show you've read primary sources.

**See also:**
- [06 – News Feed / Twitter](../06-News-Feed-Twitter/README.md) — fan-out architecture in full detail
- [08 – WhatsApp Chat](../08-WhatsApp-Chat/README.md) — real-time messaging and presence
- [Level 2 – Data Layer](../../Level-02-Data-Layer/README.md) — sharding, replication, and consistency foundations

---

<!-- nav:start -->

⬅️ **Previous:** [06 · Twitter/X News Feed](../06-News-Feed-Twitter/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [08 · WhatsApp](../08-WhatsApp-Chat/README.md)

<!-- nav:end -->
