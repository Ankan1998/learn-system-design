# Design Google Drive / Dropbox

> A distributed file storage and synchronization service that lets users store, sync, and share files across devices and collaborators — reliably at petabyte scale.

**Difficulty:** ⭐⭐⭐⭐ · **Builds on:** [Object Storage](../../Level-02-Data-Layer/09-Object-Storage/README.md), [CDN](../../Level-01-Building-Blocks/06-CDN/README.md), [Consistent Hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md)

---

## 1. 🎯 Problem & Scope

You are designing a cloud file storage and sync service — think Google Drive or Dropbox. Users can upload any file from any device, and that file should appear on all their other devices within seconds. They can also share files with others, collaboratively edit documents, and never lose data even if a device is lost or destroyed.

**In scope:**
- File upload, download, delete, rename, move
- Multi-device sync (desktop, mobile, web)
- File sharing with granular permissions (view / comment / edit)
- Version history and file restore
- Conflict detection and resolution
- Deduplication (don't store the same bytes twice)

**Out of scope:**
- Real-time collaborative editing (Google Docs mode — that's a separate [CRDT](../../Level-04-Distributed-Systems/09-CRDTs-and-Conflict-Resolution/README.md)/OT problem)
- Video streaming with adaptive bitrate
- Full-text search inside documents

---

## 2. 📋 Requirements

### Functional

1. **Upload** files of any size (up to ~5 TB per file) from web, desktop, or mobile clients.
2. **Download** files on any authenticated device.
3. **Sync** — changes made on one device propagate to all other connected devices automatically.
4. **Share** — generate a shareable link or invite a specific user with view/edit permissions.
5. **Version history** — retain the last N versions of every file; restore any previous version.
6. **Conflict resolution** — when two devices modify the same file offline, surface a conflict copy rather than silently overwriting.
7. **Folder organization** — nested directories, move/rename without re-uploading content.

### Non-Functional

| Requirement | Target |
|---|---|
| Availability | 99.99% (< 53 min downtime/year) |
| Durability | 99.999999999% (11 nines) — no data loss |
| Upload latency | First byte acknowledged < 200 ms; large file via chunked background upload |
| Sync latency | Change visible on other devices within 5 seconds (P95) |
| Consistency | Eventual consistency for sync; strong consistency for metadata (who owns what) |
| Scale | 1 billion users; 2 billion files uploaded per day |
| Security | Encryption at rest (AES-256) and in transit (TLS 1.3); per-file access control |

---

## 3. 🧮 Capacity Estimation

### Users & Files

- **1 billion** registered users; **200 million** daily active users (DAU)
- Average storage per user: **15 GB** (free tier)
- **Total storage:** 1B × 15 GB = **15 exabytes (EB)**

### Daily Upload Traffic

- Each DAU uploads ~10 files/day, average size 1 MB
- **Daily uploads:** 200M × 10 × 1 MB = **2,000 TB/day** ≈ **23 GB/s** raw ingress

With **block-level dedup** across all users (identical chunks are stored once):
- Dedup ratio conservatively ~2×, so actual new bytes written ≈ **11.5 GB/s**

### Metadata

- Each file record: ~500 bytes (name, path, owner, size, checksum, timestamps, version pointer)
- 2B new files/day → **1 TB/day** of new metadata rows
- Total metadata at 10 years: ~3.6 PB — far too big for one machine, but workable for a relational store sharded by user or namespace across a few thousand nodes

### Bandwidth

- Downloads assume 3× read:write ratio on raw bytes (dedup doesn't shrink downloads) → **~69 GB/s** egress
- CDN offloads ~80% of downloads → **origin egress: ~14 GB/s**

### Block Store Sizing

- Chunk size: **4–8 MB** (we'll use 8 MB for large files, 1 MB for small files)
- A 100 GB file splits into ~12,500 chunks
- SHA-256 fingerprint per chunk: 32 bytes → negligible overhead

---

## 4. 🔌 API Design

All endpoints require `Authorization: Bearer <token>` ([OAuth 2.0](../../Level-03-Communication/08-Authentication-and-Authorization/README.md)).

### Upload a Chunk (resumable, content-addressable)

```
POST /v1/upload/initiate
Body: { "file_name": "report.pdf", "total_size": 524288000, "chunk_count": 63, "chunk_hashes": ["sha256:...", ...] }
Response: { "upload_id": "ulid_xxx", "chunk_urls": { "17": "https://blocks.example.com/...signed...", ... } }   # new chunks only
```

```
PUT {chunk_urls[index]}          # presigned URL, goes straight to the Block Store
Body: <raw bytes, 8 MB>
Headers: Content-SHA256: <hex>
Response: 200 OK  |  409 Conflict (checksum mismatch)
```

```
POST /v1/upload/{upload_id}/complete
Body: { "part_checksums": ["sha256:...", ...] }
Response: { "file_id": "fid_yyy", "version_id": "vid_001" }
```

### Download

```
GET /v1/files/{file_id}/content?version_id=vid_001
Response: 302 redirect to CDN-signed URL (expires in 15 min)
```

### Share

```
POST /v1/files/{file_id}/permissions
Body: { "type": "user", "email": "bob@example.com", "role": "viewer" }
Response: { "permission_id": "perm_zzz" }
```

```
POST /v1/files/{file_id}/share-link
Body: { "role": "viewer", "expires_at": "2026-12-31T00:00:00Z" }
Response: { "url": "https://drive.example.com/s/TOKEN" }
```

### List Changes (sync protocol)

```
GET /v1/changes?cursor=<opaque_cursor>&timeout=30
Response: {
  "changes": [{ "file_id": "fid_yyy", "type": "modified", "version_id": "vid_002", "delta_url": "..." }],
  "next_cursor": "cursor_abc",
  "has_more": false
}
```

The `timeout` parameter enables **long-polling**: the server holds the connection for up to 30 seconds and returns immediately when a change arrives.

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    USER {
        uuid user_id PK
        string email
        string display_name
        bigint quota_bytes
        bigint used_bytes
        timestamp created_at
    }

    FILE {
        uuid file_id PK
        uuid owner_id FK
        uuid parent_folder_id FK
        string name
        bigint size_bytes
        string mime_type
        string current_version_id FK
        bool is_folder
        bool is_deleted
        timestamp created_at
        timestamp updated_at
    }

    FILE_VERSION {
        uuid version_id PK
        uuid file_id FK
        int version_number
        bigint size_bytes
        string root_block_id FK
        timestamp created_at
        string created_by FK
    }

    BLOCK {
        string block_id PK
        string sha256_hash
        bigint size_bytes
        string storage_key
        int ref_count
    }

    FILE_BLOCK_MAP {
        uuid version_id FK
        int sequence_index
        string block_id FK
    }

    PERMISSION {
        uuid permission_id PK
        uuid file_id FK
        uuid grantee_id FK
        string role
        bool is_link_share
        string link_token
        timestamp expires_at
    }

    SYNC_CURSOR {
        uuid user_id FK
        uuid device_id FK
        string cursor_value
        timestamp last_seen
    }

    USER ||--o{ FILE : owns
    FILE ||--o{ FILE_VERSION : has
    FILE_VERSION ||--o{ FILE_BLOCK_MAP : references
    FILE_BLOCK_MAP }o--|| BLOCK : points_to
    FILE ||--o{ PERMISSION : has
    USER ||--o{ SYNC_CURSOR : tracks
```

*Caption: A file version is just an ordered list of block references, so identical blocks are shared across versions and users via ref counts.*

### Storage Justification

| Layer | Technology | Why |
|---|---|---|
| **Metadata DB** | PostgreSQL (sharded by `user_id`) | ACID transactions for permission checks, version pointers, quota tracking. Strong consistency required. |
| **Block Store** | Object storage (S3-compatible, or Dropbox's Magic Pocket / Google's Colossus) | Designed for massive binary blobs. Content-addressed by SHA-256 so dedup is trivial. Cheap at scale. |
| **Change Log / Event Stream** | Kafka | Durable, ordered log of every file mutation. Drives sync fanout to devices. |
| **Sync Cursor Cache** | Redis | Millisecond-latency cursor lookups for long-poll connections. |
| **CDN** | Cloudfront / Fastly | Cache static/large downloads near users; reduce origin load by 80%+. |

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Clients
        C1["💻 Desktop Client<br/>(file watcher)"]
        C2["📱 Mobile App"]
        C3["🌐 Web Browser"]
    end

    subgraph Edge
        LB["Load Balancer<br/>(Anycast + L7)"]
        CDN["CDN Edge<br/>(Fastly / CloudFront)"]
    end

    subgraph API_Layer["API Layer"]
        UL["Upload Service<br/>(upload sessions)"]
        DL["Download Service<br/>(presigned URLs)"]
        META["Metadata Service<br/>(REST + GraphQL)"]
        SYNC["Sync / Long-Poll<br/>Service"]
        AUTH["Auth Service<br/>(OAuth 2.0 / JWT)"]
    end

    subgraph Storage["Storage Layer"]
        METADB[("Metadata DB<br/>PostgreSQL — sharded")]
        BLOCKSTORE[("Block Store<br/>Object Storage<br/>S3 / Magic Pocket")]
        DEDUP["Dedup Index<br/>(SHA-256 → block_id)"]
        VERSIONS["Version Store<br/>(linked block lists)"]
    end

    subgraph Async["Async Processing"]
        KAFKA["Kafka<br/>Change Event Bus"]
        FANOUT["Sync Fanout Worker<br/>(push to device cursors)"]
        THUMB["Thumbnail &<br/>Preview Generator"]
        VIRUS["Virus Scanner"]
        GC["Block GC<br/>(ref-count → 0)"]
    end

    subgraph Cache["Cache Tier"]
        REDIS["Redis Cluster<br/>(cursors + hot metadata)"]
    end

    C1 & C2 & C3 -->|"TLS"| LB
    LB --> UL & DL & META & SYNC & AUTH
    C1 & C2 & C3 -->|"downloads"| CDN
    CDN -->|"cache miss"| BLOCKSTORE

    UL -->|"1 · check dedup"| DEDUP
    C1 & C2 & C3 -->|"2 · PUT new chunks (presigned URL)"| BLOCKSTORE
    UL -->|"3 · update metadata"| METADB
    UL -->|"4 · emit FileCreated/Modified"| KAFKA

    META --> METADB
    META --> REDIS

    DL -->|"query metadata"| METADB
    DL -->|"generate presigned URL"| BLOCKSTORE

    SYNC -->|"read/write cursors"| REDIS
    SYNC -->|"subscribe"| KAFKA

    KAFKA --> FANOUT
    KAFKA --> THUMB
    KAFKA --> VIRUS
    KAFKA --> GC

    FANOUT -->|"publish wake-up"| REDIS
    REDIS -->|"wake long-poll connections"| SYNC

    BLOCKSTORE -.->|"stores"| VERSIONS
    METADB -.->|"tracks"| VERSIONS

    style Clients fill:#e8f4fd,color:#000
    style Edge fill:#fff3e0,color:#000
    style API_Layer fill:#f3e5f5,color:#000
    style Storage fill:#e8f5e9,color:#000
    style Async fill:#fce4ec,color:#000
    style Cache fill:#fff9c4,color:#000
```

*Caption: File bytes go straight between clients, CDN, and the Block Store, while only metadata and change events pass through the API layer and Kafka.*

### Numbered Walk-Through

1. **Client authenticates** via Auth Service → receives a short-lived JWT.
2. **Desktop client file watcher** detects a local change (inotify / FSEvents / ReadDirectoryChangesW).
3. Client splits the file into 8 MB chunks and computes SHA-256 for each.
4. Client calls `POST /v1/upload/initiate` on Upload Service with these hashes. The service **deduplicates**: it returns presigned PUT URLs only for chunks whose hash is not yet in the Dedup Index — for all others, zero bytes are transferred.
5. New chunks are PUT directly to the Block Store (bypasses app servers for efficiency).
6. Client calls `POST /upload/{id}/complete`; Upload Service atomically writes a new `FILE_VERSION` row and updates `FILE.current_version_id` in the Metadata DB.
7. Upload Service publishes a `FileModified` event to Kafka.
8. **Sync Fanout Worker** reads the event, looks up all devices belonging to the file's collaborators, and wakes their long-poll connections via Redis pub/sub.
9. **Other devices** receive the change notification through their `/v1/changes?cursor=...` long-poll and download only the changed chunks.
10. **Download path**: Download Service issues a CDN-signed URL; the client fetches bytes directly from CDN edge (Block Store as origin fallback).

---

## 7. 🔬 Deep Dives

### 7.1 File Chunking + Content-Addressable Storage + Block-Level Dedup

This is the heart of the system. Instead of uploading a file as a single blob, the client slices it into fixed-size chunks (typically **4–8 MB**).

```mermaid
sequenceDiagram
    participant Client
    participant DedupeAPI as Dedup Check API
    participant BlockStore as Block Store<br/>(S3-compatible)
    participant MetaDB as Metadata DB

    Client->>Client: Split file into chunks<br/>Compute SHA-256 per chunk

    Client->>DedupeAPI: POST /v1/upload/initiate<br/>{ chunk_hashes: ["sha256:aaa", "sha256:bbb", ...] }
    DedupeAPI->>MetaDB: SELECT block_id WHERE sha256_hash IN (...)
    MetaDB-->>DedupeAPI: { "sha256:aaa": "blk_001" } (already stored)<br/>{ "sha256:bbb": null } (new)
    DedupeAPI-->>Client: { upload_id, presigned_urls_for_new_chunks_only }

    Note over Client,BlockStore: Only NEW chunks are transferred

    Client->>BlockStore: PUT chunk "sha256:bbb" (8 MB)
    BlockStore-->>Client: 200 OK, ETag: "sha256:bbb"

    Client->>DedupeAPI: POST /upload/complete<br/>{ chunk_order: ["blk_001", "sha256:bbb"] }
    DedupeAPI->>MetaDB: INSERT block (sha256_bbb), UPDATE FILE_VERSION
    MetaDB-->>DedupeAPI: OK
    DedupeAPI-->>Client: { file_id, version_id }
```

**Why content-addressable?**
- Two users uploading the same 8 MB chunk of a popular PDF → stored once, referenced twice. How much this saves depends on the content mix: shared documents, installers, and re-uploads deduplicate very well, while personal photos and videos barely deduplicate at all.
- Chunk identity is its SHA-256 hash. If a user renames a 10 GB video file, zero bytes move — only the metadata row changes.
- Makes **delta sync** trivial: for a 1 GB file where you edit page 2, only the 1–2 chunks covering that page region are re-uploaded, as long as the edit does not shift the bytes behind it.

**Chunk size trade-offs:**

| Chunk Size | Pro | Con |
|---|---|---|
| 1 MB | Better dedup granularity | More metadata rows; more round-trips |
| 4 MB | Good balance (Dropbox default) | Moderate metadata overhead |
| 8 MB | Fewer HTTP requests for large files | Wasted transfer if only a byte changed within chunk |

In practice, use a **variable chunking algorithm** (content-defined chunking, e.g., Rabin fingerprinting) for maximum dedup — chunk boundaries align with content, not byte offsets, so inserting a paragraph doesn't shift every downstream chunk.

---

### 7.2 Metadata Service vs Block Storage Split

These are fundamentally different workloads — mixing them kills you.

| Concern | Metadata Service | Block Store |
|---|---|---|
| Data shape | Structured rows (file trees, permissions, versions) | Opaque binary blobs |
| Consistency | Strong (ACID — you never want "file exists" and "no chunks" to be simultaneously true) | Eventual is fine (blocks are immutable and content-addressed) |
| Query patterns | Rich queries: "list all files in folder X shared with user Y, sorted by modified date" | Key-value: GET /blk/sha256:abc → bytes |
| Scaling axis | Shard by user_id; [read replicas](../../Level-02-Data-Layer/01-Database-Replication/README.md) for list queries | Distributed object store; erasure coding across AZs |
| Failure mode | Unavailable metadata → nothing works | Unavailable block → can still read metadata, queue download retry |

The Metadata DB owns the **source of truth for the file tree**. Block Store is content-only. A file is only "complete" once the Metadata DB has a committed version row pointing to all its block IDs.

---

### 7.3 Sync Protocol: Client Watcher → Upload Changed Chunks → Notify Other Devices

```mermaid
sequenceDiagram
    participant DeviceA as Device A (editor)
    participant UploadSvc as Upload Service
    participant BlockStore as Block Store
    participant Kafka
    participant FanoutWorker as Sync Fanout Worker
    participant Redis
    participant SyncSvc as Sync Service
    participant DeviceB as Device B (reader)

    DeviceB->>SyncSvc: GET /v1/changes?cursor=prev_cursor<br/>(long poll, stays open)
    DeviceA->>DeviceA: File watcher detects change<br/>(inotify / FSEvents)
    DeviceA->>DeviceA: Compute chunk diffs vs last sync state
    DeviceA->>UploadSvc: Initiate with chunk hashes
    UploadSvc-->>DeviceA: Presigned URLs for new chunks only
    DeviceA->>BlockStore: PUT only changed chunks (delta)
    DeviceA->>UploadSvc: Complete
    UploadSvc->>Kafka: Publish FileModified { file_id, version_id, owner_id }

    Note over Kafka,DeviceB: The long poll of Device B is still open

    Kafka->>FanoutWorker: Consume FileModified event
    FanoutWorker->>Redis: PUBLISH channel:user:{owner_id} { file_id, version_id }
    Redis-->>SyncSvc: Deliver the message
    SyncSvc-->>DeviceB: Answer the long poll<br/>[{ file_id, version_id, changed_chunk_ids }]

    DeviceB->>DeviceB: Compute which local chunks are stale
    DeviceB->>BlockStore: Download only changed chunks<br/>(signed URL from the Download Service, via CDN)
    DeviceB->>DeviceB: Reconstruct file from local cache + new chunks
```

*Caption: The open request of Device B is answered with the change list as soon as there is news, and Device B then downloads just the changed chunks rather than the whole file.*

**Key design choices:**
- **Long-polling** over persistent WebSockets: simpler to load balance; a 30-second timeout means a client re-connects ~2× per minute — perfectly fine at scale.
- **Cursor-based change feed**: each device tracks an opaque cursor (backed by a Kafka offset). The server returns all changes since that cursor. Devices that go offline for a week catch up automatically.
- **Client-side file watcher** uses OS primitives (inotify on Linux, FSEvents on macOS, ReadDirectoryChangesW on Windows) with a **debounce delay** (~2 seconds) to avoid uploading every intermediate keystroke during active editing.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: What Travels After an Edit?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/14-Google-Drive-Dropbox/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A change in the middle.** A file of 20 MB is already stored. It consists of the chunks A (8 MB), B (8 MB) and C (4 MB). Now the user replaces a picture in the middle, and the size stays the same.

1. **New fingerprints.** The laptop notices the change, cuts the file every 8 MB and computes a fingerprint (SHA-256 hash) of each chunk. We call the changed one B2.
2. **Which ones do you need?** The laptop sends only the fingerprints. The upload service knows A and C already and answers with an upload link for B2.
3. **One chunk travels.** The chunk goes straight to the block store. 8 of 20 MB have moved, the rest is reused.
4. **A new version.** A version of a file is nothing but a list of chunks. Version 1 is still there and can be restored.

*Nobody uses the old chunk B any more. Why does the block store keep it?* Version 1 still points to it, and the user may want that version back. A stored chunk is never changed. A cleanup job removes it when no version of any file refers to it any more.

**The phone catches up.** A file is stored in three pieces, the chunks A, B and C. The laptop has uploaded B2, a new version of chunk B. The user’s phone still has the old file.

1. **The phone asks and waits.** There is no news yet. The sync service keeps the request open for up to 30 seconds. This is called long polling.
2. **The laptop is done.** The upload service publishes the change. Kafka, a message queue, and a small worker carry it to the sync service.
3. **The answer comes at once.** The open request finally gets its answer: the new list of chunks.
4. **Fetch one chunk.** The phone compares the list with what it has. It loads only B2, often from a server nearby (CDN), and puts the file together again.
5. **Ask for the next change.** The phone opens the next request. It sends along how far it has read, a marker called the cursor.

*What happens if the phone was switched off for a week?* It sends its old cursor, and the service returns everything that has changed since then. The phone may miss the wake-up, but not the change, because the list of changes is stored. The quick message is only there for speed.

**Something new at the start.** A stored file of 20 MB is cut after 8 and after 16 MB, into the chunks A, B and C. The user adds one sentence at the very beginning.

1. **Cut the file again.** The sentence pushes everything behind it a little to the right. The cuts stay at 8 and 16 MB, so every chunk now has other content.
2. **Which ones do you need?** The service compares the fingerprints (hashes) of the chunks and knows none of them. For it this is a completely new file.
3. **The whole file travels.** One sentence causes an upload of 20 MB. The old and the new chunks hold almost the same data, but not one is equal.

*Why is it different when a picture in the middle is replaced by one of the same size?* Then nothing behind the picture moves, and only the part with the picture gets a new fingerprint. Fixed cuts work well as long as data is replaced in place or added at the end. They fail when something is inserted or removed.

**Cuts follow the content.** A stored file of 20 MB consists of the chunks A, B and C. The user is going to add a sentence at the beginning. This client does not cut at fixed positions, such as every 8 MB.

1. **Look for a pattern.** The client reads through the data and cuts wherever a certain pattern appears. So the cuts belong to the content, not to a position. The chunks are not all equally long.
2. **Add the sentence.** The patterns have moved together with the data. Behind the first cut everything is as before, so B and C stay the same.
3. **One chunk travels.** The service knows the fingerprints (hashes) of B and C already. So only the first chunk, about 8 MB, is uploaded.

*If this is better, why do some systems still cut at fixed positions?* Fixed cuts are simpler, and the client does not have to search all the data for patterns. For files that are written once, like photos, both ways save the same. Dropbox, for example, uses fixed blocks of 4 MB.

</details>

<!-- flow:end -->

---

### 7.4 Conflict Resolution + Delta Sync

**Conflict detection:** The client includes the `base_version_id` it started with in the upload request. If the server's `current_version_id` for that file differs by the time the upload completes, a conflict is detected.

**Resolution strategy** (Dropbox model — simple and user-friendly):
1. The version that reaches the server **first** stays the canonical file.
2. The later version is saved as a **conflict copy** alongside it: `"report (Bob's conflicted copy 2026-06-24).pdf"`.
3. The user manually decides which to keep. No silent data loss.

**Why not auto-merge?** For binary files (photos, PDFs, executables) there is no meaningful merge. For plain text, Git-style 3-way merge works, but surfacing it in a general consumer product creates support hell. The conflict-copy approach is safe and transparent.

**Delta sync** (bandwidth optimization):
- The simple form compares chunk hashes: only new or changed 8 MB chunks are uploaded.
- The finer form is the rsync algorithm. The client gets the hashes of small blocks of the old version, from the server or from its local cache.
- It slides a **rolling hash** over the new file and finds these blocks again, even if they have moved.
- Only the **diff**, the bytes that match no old block, is uploaded.
- A typical "edit one section of a 500 MB Premiere project" uploads ~8 MB instead of 500 MB.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

### Upload Service Hotspots

A viral file (e.g., a 50 GB dataset shared with 10,000 users simultaneously downloading) can overwhelm a single Block Store key. Mitigate with:
- CDN caching for read-heavy content
- Multiple Block Store regions with replication
- Presigned URLs bypass the Upload Service entirely for large transfers

### Metadata DB Contention

Folder renames and moves require updating many child rows atomically. Use:
- **Materialized path** or **closure table** pattern for folder trees (avoid recursive CTEs on hot paths)
- Shard by `user_id` to keep user's file tree on one shard — moves within a user's tree are single-shard transactions

### Sync Fanout for Heavily-Shared Folders

A file shared with 100,000 users and modified frequently triggers 100,000 long-poll wakeups per change.
- **Fan-out-on-read**: Don't precompute all recipients. The Sync Service queries "who has this folder in their watched list?" lazily.
- Use **tiered delivery**: urgent/online devices notified via Redis pub/sub; offline devices catch up via cursor on reconnect.

### Block GC

Deleting a file version reduces chunk ref counts. A **background GC worker** runs periodically:
1. Scan `FILE_VERSION` rows marked deleted older than 30 days.
2. For each referenced `block_id`, decrement `ref_count`.
3. Any block with `ref_count = 0` gets a DELETE from Block Store.
4. Must be [idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) — GC crashes and restarts must not double-decrement.

### Failure Modes

| Failure | Impact | Mitigation |
|---|---|---|
| Metadata DB primary failure | Uploads stall; downloads via cached metadata still work | Multi-AZ with automatic failover; ~30s RTO |
| Block Store regional outage | Reads fail for that region | Erasure coding across regions; read from replica |
| Kafka lag spike | Sync notifications delayed | Consumer group auto-scaling; alert on consumer lag > 10s |
| Upload Service OOM on large file | Chunks are already in Block Store; client retries `complete` | [Stateless](../../Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md) service; completion is idempotent (same block IDs) |
| Client dedup index corruption | Over-uploads (correctness unaffected) | Server re-validates checksums; client rebuilds index on startup |

---

## 9. ⚖️ Trade-offs & Alternatives

### Chunking Strategy: Fixed vs Content-Defined

| | Fixed Size | Content-Defined (Rabin) |
|---|---|---|
| Dedup quality | Good for identical files | Excellent — works across insertions |
| Implementation complexity | Low | Medium (need rolling hash) |
| Who uses it | Simple implementations, Dropbox (4 MB blocks) | Restic, Bup, Borg |

**Verdict:** For interview purposes, start with fixed 4–8 MB chunks. Mention content-defined chunking as an optimization for document editing workloads.

### Sync Transport: Long-Poll vs SSE vs WebSocket

| | Long-Poll | Server-Sent Events | WebSocket |
|---|---|---|---|
| [Load balancer](../../Level-01-Building-Blocks/02-Load-Balancing/README.md) friendly | Yes (HTTP/1.1) | Yes | Requires sticky sessions or proxy support |
| Firewall/proxy compatibility | Excellent | Good | Sometimes blocked |
| Bi-directional | No | No | Yes |
| Implementation complexity | Low | Low | Medium |

**Verdict:** Long-poll is the pragmatic default. SSE is cleaner (no polling overhead). WebSockets for real-time collaborative editing only.

### Metadata Storage: Relational vs Document Store

- **Relational (PostgreSQL):** ACID, rich joins for permission checks, well-understood. Slightly harder to shard.
- **Document (DynamoDB):** Near-infinite scale, but no joins — permission checks require denormalization or secondary indexes. More operational complexity for complex queries.

**Verdict:** Start relational. Dropbox runs its metadata on sharded MySQL (Edgestore); Google built Spanner, its globally distributed SQL database, for exactly this kind of workload.

---

## 10. 🌐 How It's Actually Done

### Dropbox

- **Magic Pocket** (2016): Dropbox moved ~500 PB off AWS S3 onto its own in-house distributed block store. Storage is organised into cells protected with erasure coding (14+6 RS codes = ~43% overhead vs ~200% for 3-replica). Dropbox's IPO filing credited the move with cutting infrastructure costs by about $75 million over two years.
- **Edgestore**: Dropbox's internal metadata store — a graph-style store built on top of sharded MySQL.
- **Block chunking**: 4 MB fixed-size blocks, SHA-256 fingerprinted, globally deduped. A block is immutable once written.
- **Sync engine** (Nucleus, rolled out 2019–2020): Rewritten from Python to Rust for performance. The client-side sync engine computes diffs locally and communicates changed block lists, not file bytes, to the server.

### Google Drive

- **Colossus**: Google's second-generation distributed file system (successor to GFS). Drive's blob content sits on Colossus, with metadata in Google's distributed databases (the Bigtable and Spanner family).
- **Google Workspace integration**: Drive leverages Google's internal RPC framework (Stubby, the ancestor of [gRPC](../../Level-03-Communication/03-gRPC-and-RPC/README.md)) and its internal messaging infrastructure for real-time change propagation.
- **Chunk size**: Google Drive uses a variable chunk size depending on file type; Docs/Sheets/Slides use their own operational transform engine and don't go through the file chunking pipeline at all.
- **Global dedup**: Applied within a user's storage quota calculation, and in some cases cross-user for identical blocks (policy varies by product tier).

---

## 11. 📝 Summary

| Design Decision | Choice | Why |
|---|---|---|
| Chunking | 4–8 MB fixed (content-defined as upgrade) | Balance between dedup ratio and metadata overhead |
| Content addressing | SHA-256 per chunk | Identity = hash; dedup is a free lookup |
| Storage split | Metadata DB (PostgreSQL) + Block Store (S3-like) | Different consistency, query, and scaling requirements |
| Sync protocol | Long-poll on `/v1/changes` + Kafka fanout | Load-balancer friendly; handles offline catchup via cursor |
| Conflict resolution | Conflict copy materialization | Safe, transparent; avoids silent data loss for binary files |
| Dedup | Client-side hash check + server-side dedup index | Avoids uploading bytes the server already has |
| Download path | Presigned CDN URLs | Offloads 80%+ of bandwidth from origin; low latency |
| Availability | Multi-AZ metadata DB + erasure-coded block store | 99.99% uptime; 11-nines durability |

The key insight that makes this system work is the **separation of metadata from content**. The file tree and permission model are strongly consistent relational data. The actual bytes are immutable, content-addressed blobs that can be replicated and cached aggressively. Together with a cursor-based sync protocol, you get a system that handles offline edits, massive files, and billions of users without flinching.

---

<!-- nav:start -->

⬅️ **Previous:** [13 · Airbnb Booking](../13-Airbnb-Booking/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [15 · Google Maps](../15-Google-Maps/README.md)

<!-- nav:end -->
