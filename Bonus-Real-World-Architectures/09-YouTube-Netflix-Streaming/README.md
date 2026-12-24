# Design YouTube / Netflix

> A planet-scale video streaming platform that ingests, transcodes, stores, and delivers billions of hours of video to hundreds of millions of concurrent viewers worldwide.

**Difficulty:** ⭐⭐⭐ · **Builds on:**
[Level 2 – Database Replication](../../Level-02-Data-Layer/01-Database-Replication/README.md) ·
[Level 1 – Caching](../../Level-01-Building-Blocks/03-Caching/README.md) ·
[Level 1 – CDN](../../Level-01-Building-Blocks/06-CDN/README.md) ·
[Level 2 – Object Storage](../../Level-02-Data-Layer/09-Object-Storage/README.md) ·
[Level 7 – ML & Recommendations](../../Level-07-Big-Data-and-Specialized/05-Recommendation-and-ML-Systems/README.md) ·
[08 – WhatsApp Chat](../08-WhatsApp-Chat/README.md) ·
[10 – Typeahead Autocomplete](../10-Typeahead-Autocomplete/README.md)

---

## 1. 🎯 Problem & Scope

You're designing the backend for a platform like YouTube or Netflix. The two platforms share a core challenge — store vast libraries of video and stream them globally at low latency — but differ in upload model (user-generated vs. studio-licensed), content catalog size, and monetisation.

**In scope:**
- Video upload pipeline (chunked → raw storage → transcoding queue)
- Transcoding & packaging (multi-resolution, multi-codec, ABR segments)
- CDN strategy and Netflix Open Connect
- Adaptive Bitrate Streaming (HLS / DASH)
- Metadata storage (titles, thumbnails, view counts)
- Recommendation hook (see Level 7 link above)

**Out of scope:** auth, payments, ads, live streaming, comments at depth.

---

## 2. 📋 Requirements

### Functional
1. Users can upload videos (up to several GB) from any device.
2. Uploaded video is transcoded to multiple resolutions (240p → 4K) and codecs.
3. Users can stream video on any device; quality adapts automatically to bandwidth.
4. Search by title/tag; browse recommendations.
5. View counts visible on every video (eventual consistency OK).
6. Thumbnail auto-generated for every video.

### Non-Functional
| Property | Target |
|---|---|
| Availability | 99.99 % (< 1 h downtime / year) |
| Upload latency | Chunked upload starts within seconds; transcoding complete within minutes |
| Playback latency (time-to-first-frame) | < 2 s on broadband |
| Read/write ratio | ~10 000 : 1 (reads dominate massively) |
| Durability | 11 nines on stored video (S3-class) |
| Throughput | Netflix ≈ 37 % of North American downstream internet traffic at peak (2015) |

---

## 3. 🧮 Capacity Estimation

### Upload (YouTube numbers)
- **500 hours** of video uploaded every minute
- Average upload bitrate: ~1.3 Mbps (compressed uploads) → ~10 MB per minute of video
- 500 × 60 min × 10 MB/min = **300 GB of uploaded video per minute** = **5 GB/s ingest**

### Transcoding jobs
- Each minute of source video fans out into roughly 1 200 encoding tasks:
  7 resolutions × 6 codec/bitrate variants × 30 chunks of 2 s ≈ 1 260 tasks per minute of video
- 500 hours uploaded per minute = 30 000 minutes of video per minute = 500 minutes of video per second
- 500 × 1 200 tasks ≈ **~600 000 transcode tasks/second**

### Storage
- Raw video retained for 30 days (re-encode if codec improves): 300 GB/min × 60 × 24 × 30 ≈ **~13 PB raw/month**
- Processed segments (all variants): roughly 3× storage expansion after transcoding → **~40 PB processed/month** (cumulative library grows without bound; YouTube total is estimated at **1 exabyte+**)

### Streaming (Netflix numbers)
- **300 M+** paid subscribers; ~70 M concurrent streams at peak
- Average stream ≈ 5 Mbps → 70 M × 5 Mbps = **350 Tbps** downstream bandwidth
- CDN cache-hit ratio target: > 95 % (only 5 % of requests touch origin)

### Metadata
- 800 M videos × ~2 KB metadata per video = **~1.6 TB** — fits in a sharded relational or document DB
- View count events: 500 M views/day = ~6 000 events/second (write side)

---

## 4. 🔌 API Design

```
# Upload
POST /v1/uploads/initiate
  Body: { filename, size_bytes, duration_seconds, title, description, tags[] }
  → { upload_id, chunk_urls: [ presigned S3 PUT URLs ] }

PUT  {chunk_urls[chunk_index]}     # pre-signed URL, goes straight to S3
  Body: binary chunk (5–10 MB each)
  → 200 OK

POST /v1/uploads/{upload_id}/complete
  Body: { etags[] }         # S3 multipart finalisation
  → { video_id, status: "processing" }

# Playback
GET  /v1/videos/{video_id}/manifest
  Query: ?format=hls|dash&max_resolution=1080p
  → 302 redirect to CDN manifest URL (e.g. https://cdn.example.com/v/{id}/master.m3u8)

# Metadata
GET  /v1/videos/{video_id}
  → { video_id, title, description, uploader_id, duration_s,
      view_count_approx, thumbnail_url, publish_time, tags[] }

GET  /v1/search?q=cat+videos&page=1&limit=20
  → { items: [ VideoCard ], next_cursor }

GET  /v1/feed/recommendations?user_id=…&limit=20
  → { items: [ VideoCard ] }
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    USER {
        uuid user_id PK
        string username
        string email
        timestamp created_at
    }
    VIDEO {
        uuid video_id PK
        uuid uploader_id FK
        string title
        text description
        string[] tags
        int duration_seconds
        string raw_s3_key
        string thumbnail_url
        string status
        timestamp published_at
    }
    VIDEO_VARIANT {
        uuid variant_id PK
        uuid video_id FK
        string resolution
        string codec
        int bitrate_kbps
        string manifest_key
        string segment_prefix
    }
    VIEW_EVENT {
        uuid event_id PK
        uuid video_id FK
        uuid user_id FK
        timestamp viewed_at
        int watch_seconds
    }
    USER ||--o{ VIDEO : uploads
    VIDEO ||--o{ VIDEO_VARIANT : encodes_to
    VIDEO ||--o{ VIEW_EVENT : receives
```

*Caption: Each video fans out into many encoded variants and view events, while the raw upload is referenced only by its S3 key.*

### Storage Justification

| Store | What | Why |
|---|---|---|
| **Object Storage (S3 / GCS)** | Raw video, transcoded segments, thumbnails | Infinite scale, 11-nines durability, native CDN integration |
| **PostgreSQL (sharded by uploader_id)** | VIDEO, USER | ACID, rich queries, easy to shard |
| **Cassandra / DynamoDB** | VIDEO_VARIANT lookup by video_id | Wide-column, high read throughput, scales horizontally |
| **Redis** | View-count counters, hot manifest cache | Sub-millisecond reads; approximate counters with INCR |
| **Elasticsearch** | Full-text search on title/tags | Inverted index, faceting, typo-tolerance |
| **Kafka** | VIEW_EVENT stream, upload events | Durable, replayable event log for Lambda/Kappa analytics |

**Naming convention for segments:**
```
s3://video-segments/{video_id}/{resolution}_{codec}/{chunk_index:05d}.ts
# e.g. s3://video-segments/abc123/1080p_h264/00001.ts

Manifest:
s3://video-segments/{video_id}/master.m3u8       (HLS)
s3://video-segments/{video_id}/manifest.mpd      (DASH)
```

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Client["Client (Browser / Mobile / TV)"]
        UP["Upload Client"]
        PL["Video Player<br/>(ABR)"]
    end

    subgraph UploadPath["Upload Path"]
        AG["API Gateway<br/>+ Auth"]
        US["Upload Service"]
        RS["Raw Video Store<br/>(S3 raw-uploads/)"]
        MQ["Message Queue<br/>(Kafka: upload-events)"]
    end

    subgraph TranscodingPipeline["Transcoding Pipeline"]
        JM["Job Manager<br/>(splits into ~1 200 tasks<br/>per minute of video)"]
        WK1["Worker Pool<br/>H.264 chunks"]
        WK2["Worker Pool<br/>H.265 / HEVC chunks"]
        WK3["Worker Pool<br/>VP9 / AV1 chunks"]
        MX["Mux & Package<br/>(HLS + DASH manifests)"]
        PS["Processed Segment Store<br/>(S3 video-segments/)"]
    end

    subgraph MetadataServices["Metadata & Discovery"]
        VDB["Video DB<br/>(PostgreSQL)"]
        ES["Search Index<br/>(Elasticsearch)"]
        REC["Recommendation Service<br/>(see Level 7)"]
        TH["Thumbnail Service<br/>(FFmpeg frame extract)"]
    end

    subgraph ViewCounting["View Counting"]
        VCS["View Count Service"]
        KFK["Kafka: view-events"]
        SP["Stream Processor<br/>(Flink / Spark)"]
        RD["Redis Approx Counters"]
    end

    subgraph DeliveryPath["Delivery Path"]
        CDN["CDN Edge Network<br/>(CloudFront / Akamai /<br/>Netflix Open Connect)"]
        ORI["Origin Servers<br/>(manifest + segment fallback)"]
    end

    UP -->|"initiate / complete"| AG
    AG --> US
    UP -->|"PUT chunks (pre-signed URL)"| RS
    US -->|"emit upload-complete"| MQ
    MQ --> JM
    JM --> WK1 & WK2 & WK3
    RS -->|"raw chunks"| WK1 & WK2 & WK3
    WK1 & WK2 & WK3 -->|"encoded segments"| PS
    PS -->|"variant complete"| MX
    MX -->|"manifests"| PS
    MX -->|"notify ready"| VDB
    VDB --> ES
    MX --> TH
    TH -->|"thumbnail URL"| VDB

    PL -->|"GET master.m3u8 / .mpd"| CDN
    CDN -->|"cache miss"| ORI
    ORI --> PS
    CDN -->|"segment requests"| PL
    PL -->|"view event"| VCS
    VCS --> KFK
    KFK --> SP
    SP --> RD
    RD -->|"read approx count"| VDB

    PL -->|"search / recommendations"| AG
    AG --> ES & REC

    classDef client fill:#dbeafe,stroke:#93c5fd,color:#000
    classDef upload fill:#fef9c3,stroke:#fde047,color:#000
    classDef transcode fill:#dcfce7,stroke:#86efac,color:#000
    classDef meta fill:#ede9fe,stroke:#c4b5fd,color:#000
    classDef delivery fill:#fee2e2,stroke:#fca5a5,color:#000
    classDef counting fill:#ffedd5,stroke:#fdba74,color:#000

    class UP,PL client
    class AG,US,RS,MQ upload
    class JM,WK1,WK2,WK3,MX,PS transcode
    class VDB,ES,REC,TH meta
    class CDN,ORI delivery
    class VCS,KFK,SP,RD counting
```

*Caption: Notice that the raw chunks go straight to S3 and only an event passes through Kafka to start the parallel transcoding farm, while playback reads only from the CDN and falls back to origin on a miss.*

### Walk-Through

1. **Upload** — Client initiates a multipart upload. The Upload Service returns pre-signed S3 URLs; the client PUTs chunks directly to S3 (bypasses app servers). On completion, an `upload-complete` event lands on Kafka.

2. **Job fanout** — The Job Manager consumes the event, reads video metadata, and creates ~1 200 encoding tasks per minute of video, spread across GPU/CPU worker pools — one task per (chunk × codec × resolution) combination.

3. **Parallel transcoding** — Worker pools run FFmpeg in containers. Each worker pulls a raw chunk, encodes it to the target resolution/codec/bitrate, and writes the output segment to S3.

4. **Mux & Package** — After all chunks for a variant are done, the Mux service assembles DASH and HLS manifests and writes them to S3. It also triggers the Thumbnail Service (extracts a keyframe at t=10 s).

5. **Metadata update** — Video DB is updated with `status=published`, CDN URLs, and thumbnail URL. Elasticsearch is updated for search.

6. **Playback** — Player requests the master manifest from the CDN. The CDN serves it from edge cache (cache-hit) or fetches from origin (miss). Player parses the manifest, estimates bandwidth, selects the right variant playlist, and begins fetching segments.

7. **View counting** — Every 30-second heartbeat the player sends a view event. The View Count Service publishes to Kafka. Flink aggregates counts in a tumbling window and flushes to Redis. Redis counters are periodically written back to the Video DB.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: One Video in Many Small Pieces

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/09-YouTube-Netflix-Streaming/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**From upload to segments.** A creator uploads a video that is one minute long. Before anyone can watch it, it has to exist in many versions.

1. **Ask for upload links.** The creator’s browser announces the video. The upload service answers with signed links that are valid for this upload.
2. **The bytes take the short way.** The browser sends the video straight to the raw video store, part by part. The upload service never touches these bytes.
3. **Upload complete.** The browser reports that all parts are there. The upload service publishes an event, and Kafka, a durable event log, carries it to the job manager.
4. **One video, 1,260 tasks.** One minute makes 30 chunks of 2 seconds. Each is needed in 42 versions, which differ in resolution, codec (compression format) and bitrate.
5. **Encode everything at once.** Each worker reads one chunk, encodes it in one version and stores the result as a segment. No worker waits for another.
6. **The table of contents.** When all chunks of a version are done, the packager writes a manifest: a list of the segments in the right order. Now the video can be played.

*Why does cutting the video make the encoding so much faster?* A single worker would have to go through the video from start to end, once for every version. Chunks can be spread over hundreds of machines. This works because each chunk starts with a complete picture, so a worker can decode it without the chunk before it.

**A worker crashes.** Three workers encode neighbouring chunks of the same video. One of them will not finish.

1. **One chunk each.** The job manager hands out three tasks, one chunk for each worker.
2. **Worker 2 crashes.** In the middle of its work, Worker 2 stops. It cannot tell anybody.
3. **The others finish.** Worker 1 and Worker 3 do not notice anything. They store their segments and are free again.
4. **Five minutes of silence.** Busy workers send a sign of life, the heartbeat. After 5 minutes without one, the job manager gives up on Worker 2.
5. **Somebody else takes over.** Worker 1 gets chunk 17 and encodes it. The crash has cost 2 seconds of video, not the whole job.

*Worker 2 may have been only slow, and could still deliver chunk 17. Why does that do no harm?* Each segment has a fixed name, made from the video, the version and the chunk number. A second copy lands under the same name and replaces an equal one. Such a task is called idempotent: done twice, it leaves the same result as done once.

**The connection gets slow.** A viewer watches the video on a train. The player loads one short segment after another and keeps a small reserve, the buffer.

1. **Which versions are there?** The manifest lists the versions and what they need: 5 megabits per second (Mbps) for 1080p, 2.5 for 720p and 0.5 for 360p.
2. **Start with 1080p.** The rule: take the best version that needs less than 80% of the connection. 80% of 8 Mbps is 6.4 Mbps, so 1080p fits.
3. **The train enters a valley.** Only 4 Mbps get through now. A 1080p segment takes longer to load than to play, so the buffer shrinks.
4. **The player steps down.** 80% of 4 Mbps is 3.2 Mbps, so 720p fits. The picture is a little softer, but the video does not stop.
5. **Up again, with care.** The player first fills its buffer to more than 30 seconds and then returns to 1080p. If the connection drops again, it has a reserve.

*Why can the player change the quality in the middle of a video?* All versions are cut at the same points, and every segment starts with a complete picture. So a 720p segment fits exactly behind a 1080p one. The small pieces that made the encoding fast also make the playback flexible.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Transcoding Pipeline (the hardest part)

```mermaid
flowchart LR
    SRC["Source Video<br/>(raw, single file)"]
    SPL["Splitter<br/>(GOP-aligned chunks<br/>~2 s each)"]

    subgraph Encode["Parallel Encode Farm (~1 200 tasks per minute of video)"]
        direction TB
        E1["240p H.264<br/>300 kbps"]
        E2["360p H.264<br/>500 kbps"]
        E3["480p H.264<br/>1.2 Mbps"]
        E4["720p H.264 + H.265<br/>2.5 Mbps / 1.5 Mbps"]
        E5["1080p H.264 + H.265 + VP9<br/>5 Mbps / 3 Mbps / 2.8 Mbps"]
        E6["4K H.265 + AV1<br/>16 Mbps / 8 Mbps"]
    end

    MUX["Muxer<br/>(reassemble per variant)"]
    PKG["Packager<br/>(HLS .m3u8 + DASH .mpd)"]
    S3O["S3 Processed<br/>Segments"]

    SRC --> SPL
    SPL -->|"chunk 00001"| E1 & E2 & E3 & E4 & E5 & E6
    SPL -->|"chunk 00002"| E1 & E2 & E3 & E4 & E5 & E6
    SPL -->|"chunk N"| E1 & E2 & E3 & E4 & E5 & E6
    E1 & E2 & E3 & E4 & E5 & E6 --> MUX
    MUX --> PKG
    PKG --> S3O

    classDef src fill:#fef9c3,stroke:#fde047,color:#000
    classDef enc fill:#dcfce7,stroke:#86efac,color:#000
    classDef pkg fill:#ede9fe,stroke:#c4b5fd,color:#000
    classDef stor fill:#fee2e2,stroke:#fca5a5,color:#000
    class SRC,SPL src
    class E1,E2,E3,E4,E5,E6 enc
    class MUX,PKG pkg
    class S3O stor
```

*Caption: Every GOP-aligned chunk is encoded into every rung of the ladder in parallel, then reassembled per variant and packaged into HLS and DASH manifests.*

**Key insight:** Splitting on GOP (Group of Pictures) boundaries is critical — you cannot start decoding a chunk mid-GOP. The Splitter finds I-frames and cuts there, so each chunk is independently decodable. This enables true parallelism across thousands of encode workers.

Netflix uses **per-title encoding**: a slow-motion cooking show can be compressed far more than a high-motion action movie. Their encoder first runs a complexity analysis pass, then picks optimal bitrate ladders per title — saving ~20 % bandwidth for the same perceived quality.

---

### 7.2 Adaptive Bitrate Streaming (HLS / DASH)

**How the manifest looks (HLS):**
```
# master.m3u8
#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360,CODECS="avc1.64001E"
/v/abc123/360p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.64001F"
/v/abc123/720p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028"
/v/abc123/1080p.m3u8

# 720p.m3u8  (variant playlist)
#EXT-X-TARGETDURATION:2
#EXTINF:2.0,
/v/abc123/720p/00001.ts
#EXTINF:2.0,
/v/abc123/720p/00002.ts
...
```

**How the player picks quality:**
1. **Bandwidth estimation** — measure download speed of the last N segments (EWMA).
2. **Buffer health** — if buffer > 30 s, allow stepping up; if buffer < 5 s, step down immediately.
3. **Quality selection** — pick the highest variant whose bitrate < 80 % of estimated bandwidth (leave headroom).
4. **Segment prefetch** — request segments 2–3 ahead of playback head to smooth over transient drops.

The player never contacts the origin directly for segments — everything goes through the CDN edge. The manifest URL itself resolves to the nearest CDN PoP via anycast [DNS](../../Level-00-Foundations/05-DNS/README.md).

---

### 7.3 Netflix Open Connect (ISP-Level CDN)

Netflix places **Open Connect Appliances (OCAs)** — physical servers loaded with popular content — inside ISP data centres, sometimes just a single rack away from the subscriber's last-mile connection. This means:

- Popular titles are pre-positioned on ISP hardware **before** subscribers request them.
- Netflix's backbone carries only **cache-fill** traffic, not stream traffic.
- Result: Netflix's own WAN carries < 5 % of the bits actually watched; the rest never leaves the ISP's network.

OCA selection algorithm: Netflix's control plane (running in AWS) tells each player which OCA cluster to connect to based on geolocation, real-time capacity, and BGP routing intelligence.

---

### 7.4 Approximate View Count (Lambda Architecture)

Exact counting at 6 000 events/second with strong consistency is impractical and unnecessary. The industry solution:

```
View Event → Kafka topic
                 ↓
        ┌────────┴────────┐
        │                 │
   Speed Layer        Batch Layer
 (Flink, 10 s window) (Spark/Hadoop, hourly)
        │                 │
  Redis INCR          PostgreSQL
  (approx realtime)   (reconciled total)
        │                 │
        └────────┬────────┘
              Serve Layer
         (read Redis first;
          fall back to DB)
```

**Sampling:** For very high-traffic videos, count only 1-in-10 events and multiply. This reduces write load by 10× with negligible accuracy loss for counts in the millions.

**Why not exact?** At YouTube scale, a single viral video might receive 100 000 concurrent view events/second. An exact distributed counter requires distributed locking or a CAS loop — that's a bottleneck. Approximation with < 1 % error is fine for social proof; the advertiser billing system uses a separate, exact reconciliation pipeline.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Mitigation |
|---|---|
| **Upload ingest bandwidth** | Clients PUT directly to S3 via pre-signed URLs; app servers never touch bytes |
| **Transcoding queue backlog** | Auto-scale GPU worker pool on [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md); prioritise shorter videos |
| **Metadata DB hot rows** (viral video) | Redis cache in front; read replicas; cache view count separately |
| **CDN cold cache** (new video) | Warm CDN by pushing popular segments proactively to edges |
| **Search index lag** | Elasticsearch updated asynchronously via Kafka; eventual consistency acceptable |
| **Single-region failure** | Multi-region active-active; manifest URLs fail over via DNS health checks |
| **Transcoding worker crash** | [Idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) tasks — each chunk has a unique key; the Job Manager requeues it |
| **S3 eventual consistency** | Use strong-read consistency (S3 now offers this) or wait for replication before updating DB |

**Failure scenario — transcoding stuck:** If a worker crashes mid-job, the Job Manager's heartbeat timer fires after 5 minutes and requeues that chunk. Because each task writes to a unique S3 key, retries are safe and idempotent.

---

## 9. ⚖️ Trade-offs & Alternatives

### HLS vs. DASH
- **HLS** is Apple's standard; required for iOS and Safari. Uses `.m3u8` + `.ts` or `.fmp4` segments.
- **DASH** is codec-agnostic and open standard; preferred on Android and web.
- **In practice:** Encode once (fMP4 segments), serve both HLS and DASH manifests pointing to the same segments (CMAF — Common Media Application Format). This avoids storing segments twice.

### Codec ladder
| Codec | Compression | Device support | Encode cost |
|---|---|---|---|
| H.264 (AVC) | Baseline | Universal | Low |
| H.265 (HEVC) | ~40 % better than H.264 | Wide (not all Android) | Medium |
| VP9 | ~30 % better than H.264 | Chrome, Android | Medium |
| AV1 | ~50 % better than H.264 | Modern Chrome/Firefox/Android | Very high (10–20× slower) |

**Trade-off:** AV1 saves massive bandwidth (critical at Netflix's scale) but encode time is huge. Netflix started AV1 with its most-watched titles, where the upfront cost amortises over millions of streams, and has widened it across the catalog as encoders got faster and device support grew.

### Pull CDN vs. Push CDN
- **Pull CDN** (YouTube model): edge fetches from origin on first miss, then caches. Simple to operate; cold-start latency on new videos.
- **Push CDN** (Netflix Open Connect): content pre-loaded on ISP hardware. Zero cold-start; requires sophisticated pre-positioning logic.

### Storage cost vs. re-encode flexibility
- Keeping raw video forever allows re-transcoding when better codecs emerge (Netflix does this).
- YouTube reportedly discards some raw uploads to manage storage costs, relying on already-transcoded copies.

---

## 10. 🌐 How It's Actually Done

### YouTube
- Runs on Google's global infrastructure (GCP) with Colossus distributed file system for video storage.
- Uses **VP9** and **AV1** heavily (Google created VP9 and co-founded AOMedia, which developed AV1); early adopter of AV1 on YouTube mobile.
- Search powered by Google's proprietary indexing; recommendations via a two-tower neural retrieval model (candidate generation) + ranking model (see [Level 7](../../Level-07-Big-Data-and-Specialized/05-Recommendation-and-ML-Systems/README.md)).
- **Vitess** (MySQL sharding layer) used for metadata; Bigtable for event data.
- **500 hours of video per minute** is the canonical public stat (as of 2022).

### Netflix
- Migrated entirely to AWS (three active regions: us-east-1, us-west-2, eu-west-1).
- A single title becomes on the order of a thousand output files across resolutions, bitrates, codecs, audio tracks and subtitles; the work is split into chunks and encoded in parallel.
- Pioneered **per-title encoding** (2015) and **per-shot encoding** (2018) — encoding complexity varies shot by shot.
- **Open Connect** CDN: ~17 000 OCA servers inside 1 000+ ISPs globally; handles > 95 % of Netflix traffic.
- **Chaos Monkey / [Chaos Engineering](../../Level-06-Scale-and-Reliability/08-Testing-Distributed-Systems/README.md)** originated at Netflix — they routinely kill production instances to prove resilience.
- **37 % of North American downstream internet traffic** at peak (Sandvine report, 2015).
- Runs encoding on **Cosmos**, its media computing platform that combines [microservices](../../Level-05-Architecture-Patterns/01-Monolith-vs-Microservices/README.md), asynchronous workflows, and [serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md) functions (it replaced the older monolithic pipeline, Reloaded).
- Recommendation system is a multi-stage ML pipeline (candidate generation → ranking → diversity filters); outputs are cached per user; explained at [Level 7](../../Level-07-Big-Data-and-Specialized/05-Recommendation-and-ML-Systems/README.md).

---

## 11. 📝 Summary

| Layer | Key Design Choice | Why |
|---|---|---|
| Upload | Client → S3 direct (pre-signed URL) | App servers never bottleneck on bytes |
| Transcoding | ~1 200 parallel tasks per minute of video | Reduce wall-clock time from hours to minutes |
| Codec ladder | H.264 + H.265 + VP9 + AV1 | Balance compatibility vs. bandwidth savings |
| Segments | GOP-aligned 2 s chunks | Independent decodability + fine-grained ABR |
| Manifests | HLS + DASH over CMAF segments | One set of bytes, two protocol views |
| CDN | Pull CDN (YouTube) / Push OCA (Netflix) | Netflix's ISP co-location eliminates WAN cost |
| ABR player | EWMA bandwidth + buffer health heuristic | Smooth experience under network variability |
| Metadata | PostgreSQL (sharded) + Elasticsearch | Relational integrity + full-text search |
| View counts | Kafka → Flink (speed) + Spark (batch) + Redis | Approximate counting scales to billions/day |
| Thumbnails | FFmpeg keyframe at t=10 s, async post-transcode | No upload friction; always available at publish |

**The single most important insight:** video streaming is a **read-dominated, bandwidth-dominated problem**. Every major architectural decision — chunked uploads, parallel transcoding, CDN edge caching, ABR streaming, per-title encoding — exists to make the read path faster and cheaper, because reads outnumber writes by 10 000 : 1 and bandwidth is the dominant cost.

---

<!-- nav:start -->

⬅️ **Previous:** [08 · WhatsApp](../08-WhatsApp-Chat/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [10 · Typeahead / Autocomplete](../10-Typeahead-Autocomplete/README.md)

<!-- nav:end -->
