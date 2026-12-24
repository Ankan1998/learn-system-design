# Design Gmail-Style Email Service

> A globally distributed email platform that sends, receives, stores, and searches billions of messages per day with high deliverability, spam protection, and per-user search.

**Difficulty:** ⭐⭐⭐⭐ · **Builds on:**
[Object Storage](../../Level-02-Data-Layer/09-Object-Storage/README.md) ·
[Search Systems](../../Level-07-Big-Data-and-Specialized/04-Search-Systems/README.md) ·
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md) ·
[Distributed Message Queue](../19-Distributed-Message-Queue/README.md)

---

## 1. 🎯 Problem & Scope

You're designing the backend for a Gmail-scale email service — one that hundreds of millions of users rely on every day for both personal and business communication. The system must:

- **Send** email reliably to any address on the internet via SMTP.
- **Receive** inbound email from external senders and route it to the right mailbox.
- **Store** messages (headers, body, attachments) durably and cost-effectively, potentially for years.
- Let users **search** their own mailbox quickly, even with millions of messages.
- **Filter spam** and phishing before messages ever reach an inbox.
- Present a coherent **conversation/thread** view.

We are **not** designing a mail client UI or calendar — just the backend that drives a product like Gmail or Outlook 365.

---

## 2. 📋 Requirements

### Functional
- Send email to external domains via SMTP; support CC/BCC, attachments up to 50 MB.
- Receive inbound email; deliver to local mailboxes or forward.
- Organize mail into folders/labels; support conversation threading.
- Full-text search within a user's mailbox (subject, body, sender, date).
- Spam / phishing detection; quarantine or reject.
- Read receipts, delivery status notifications (DSN).
- Support IMAP/POP3 and a REST API for the web client.

### Non-Functional
- **Scale:** 1 B active users, 5 B messages/day sent + received.
- **Availability:** 99.99% for read access; 99.9% for send (SMTP retries make strict 5-nines unnecessary).
- **Latency:** Inbox load < 200 ms [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md); search < 500 ms p99; outbound delivery best-effort < 30 s.
- **Durability:** Zero message loss once accepted; replicated across ≥3 AZs.
- **Storage:** Efficient; attachment bytes on object storage, not hot databases.
- **Deliverability:** SPF/DKIM/DMARC compliant; low spam-sender reputation score.

---

## 3. 🧮 Capacity Estimation

**Traffic (send + receive)**

| Metric | Value |
|--------|-------|
| Active users | 1 B |
| Messages/day | 5 B (≈ 58 K/s average) |
| Avg message size (headers + body) | 75 KB |
| Avg attachment size (when present) | 2 MB; 20% of messages have attachments |

**Storage per day**

```
Text bodies:   5 B msgs × 75 KB  = 375 TB/day
Attachments:   5 B × 20% × 2 MB  = 2 PB/day
Total raw:     ~2.4 PB/day
With 3× replication: ~7.2 PB/day
```

At 5-year retention with compression (≈3:1) and tiered cold storage:
```
Compressed data/year: 2.4 PB × 365 / 3  ≈ 290 PB/year (net)
```

That is exabyte territory within a few years — the order of magnitude the largest consumer mail services operate at.

**Metadata (indexes, envelopes)**

- Envelope per message: ~1 KB (from/to/date/subject/flags/folder)
- 5 B msgs/day × 1 KB = 5 TB/day of metadata
- Hosted in a horizontally sharded relational/NoSQL store; feasible.

**Search index**

- Inverted index per user; an index runs at roughly 5–10% of the text it covers, about 5 KB per message
- Very active user (1 M messages): ~5 GB of index
- Average user: ~50 K messages → ~250 MB index; median much smaller

**Outbound SMTP connections**

- 58 K msgs/s → need a pool of outbound MTA workers
- Each MTA handles ~200 concurrent SMTP connections → 300 MTA servers

---

## 4. 🔌 API Design

```
# Client-facing REST (internal, behind auth gateway)

POST   /v1/messages/send
       Body: { to, cc, bcc, subject, body, attachmentIds[] }
       → { messageId, accepted: true }

GET    /v1/mailbox/{userId}/messages?folder=INBOX&page=1&limit=50
       → { messages: [{id, from, subject, snippet, date, read, labels}], total }

GET    /v1/mailbox/{userId}/messages/{messageId}
       → { headers, bodyHtml, bodyText, attachments: [{name, size, url}] }

GET    /v1/mailbox/{userId}/search?q=from:boss@acme.com+has:attachment&page=1
       → { messages: [...], total }

POST   /v1/mailbox/{userId}/messages/{messageId}/labels
       Body: { add: ["STARRED"], remove: ["INBOX"] }

DELETE /v1/mailbox/{userId}/messages/{messageId}   (soft-delete → Trash)

# Attachment upload (pre-signed, direct to object storage)
POST   /v1/attachments/upload-url
       → { uploadUrl, attachmentId }   # client PUTs directly to object store

# Internal SMTP ingress endpoint (not public REST):
# port 25 — raw SMTP; handled by inbound MTA cluster
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    USER {
        string user_id PK
        string email_address
        string quota_bytes
        string settings_json
    }
    MESSAGE_ENVELOPE {
        string message_id PK
        string user_id FK
        string thread_id
        string from_addr
        string to_addrs
        string subject
        timestamp received_at
        string folder
        string labels
        bool   read
        bool   starred
        string body_object_key
        string raw_object_key
    }
    ATTACHMENT {
        string attachment_id PK
        string message_id FK
        string filename
        int    size_bytes
        string content_type
        string object_key
    }
    THREAD {
        string thread_id PK
        string user_id FK
        string subject_normalized
        timestamp last_message_at
    }
    USER ||--o{ MESSAGE_ENVELOPE : "owns"
    MESSAGE_ENVELOPE ||--o{ ATTACHMENT : "has"
    THREAD ||--o{ MESSAGE_ENVELOPE : "contains"
```

*Caption: The envelope is the central row and stores only object keys for the body and raw MIME, so message bytes and attachments live outside the database.*

**Storage justification:**

| Data | Store | Why |
|------|-------|-----|
| Message envelopes & metadata | Sharded MySQL / Spanner / Cassandra | Structured queries, per-user [sharding](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md), strong consistency for flags |
| Message bodies (text) | [Object Storage](../../Level-02-Data-Layer/09-Object-Storage/README.md) (S3-compatible) | Immutable blobs, cheap, durable; fetched by key |
| Attachments | Object Storage (separate bucket, lifecycle to cold tier) | Large binary, infrequently accessed |
| Raw MIME (inbound) | Object Storage (temporary bucket, 30-day TTL) | Needed for re-parsing, legal hold |
| Search indexes | Custom inverted index per user (Lucene / Elasticsearch shard per user) | Per-mailbox isolation; see Deep Dives |
| Session / auth tokens | Redis | Fast lookup, TTL-based expiry |

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients"]
        WEB["Web Browser"]
        MOB["Mobile App"]
        IMAP["IMAP / POP3 Client"]
    end

    subgraph EdgeLayer["Edge / Gateway"]
        AG["API Gateway<br/>(Auth, Rate Limit, TLS)"]
        SMTP_IN["Inbound MTA Cluster<br/>(port 25, TLS)"]
    end

    subgraph CoreServices["Core Services"]
        MS["Mail Send Service"]
        MR["Mail Receive Service"]
        MBX["Mailbox Service<br/>(CRUD, Labels, Threads)"]
        SRCH["Search Service"]
        ATT["Attachment Service"]
    end

    subgraph QueueLayer["Message Bus (Kafka)"]
        Q_OUT["outbound-mail topic"]
        Q_IN["inbound-mail topic"]
        Q_IDX["index-update topic"]
    end

    subgraph OutboundMTA["Outbound MTA Pool"]
        MTA1["MTA Worker 1"]
        MTA2["MTA Worker 2"]
        MTAn["MTA Worker N"]
    end

    subgraph MLPipeline["Spam / ML Pipeline"]
        SPAM["Spam Classifier<br/>(ML model)"]
        PHISH["Phishing Detector"]
    end

    subgraph Storage["Storage Layer"]
        OBJ["Object Storage<br/>(S3 / GCS)"]
        META["Metadata DB<br/>(Sharded MySQL / Spanner)"]
        IDX["Search Index<br/>(Elasticsearch / custom)"]
        CACHE["Redis Cache<br/>(envelope hot data)"]
    end

    WEB & MOB & IMAP --> AG
    AG --> MS & MBX & SRCH & ATT

    MS --> Q_OUT
    Q_OUT --> MTA1 & MTA2 & MTAn
    MTA1 & MTA2 & MTAn -->|"SMTP to<br/>recipient MX"| INTERNET(("Internet"))

    INTERNET -->|"Inbound SMTP"| SMTP_IN
    SMTP_IN -->|"raw MIME"| OBJ
    SMTP_IN -->|"envelope"| Q_IN
    Q_IN --> SPAM & PHISH
    SPAM & PHISH --> MR
    MR -->|"envelope + folder"| META
    MR -->|"body, attachments"| OBJ
    MR --> Q_IDX
    Q_IDX --> IDX

    MBX --> META & CACHE & OBJ
    SRCH --> IDX
    ATT --> OBJ

    style Clients fill:#dbeafe,color:#000
    style EdgeLayer fill:#fef9c3,color:#000
    style CoreServices fill:#dcfce7,color:#000
    style QueueLayer fill:#f3e8ff,color:#000
    style OutboundMTA fill:#ffedd5,color:#000
    style MLPipeline fill:#fce7f3,color:#000
    style Storage fill:#e0f2fe,color:#000
```

*Caption: Sending and receiving are separate Kafka-decoupled paths; outbound mail flows to an MTA pool, while inbound mail passes spam and phishing checks before reaching the mailbox and the index.*

**Walk-through — sending a message:**

1. User's web client calls `POST /v1/messages/send` through the **[API Gateway](../../Level-05-Architecture-Patterns/05-API-Gateway/README.md)**.
2. **Mail Send Service** validates the request, stores body + attachments in **Object Storage**, writes the envelope to **Metadata DB**, then publishes to the `outbound-mail` Kafka topic.
3. An **Outbound MTA Worker** consumes the job, performs [DNS](../../Level-00-Foundations/05-DNS/README.md) MX lookup for the recipient domain, opens an SMTP/TLS connection, and delivers the message. It retries with exponential back-off (up to 4 days per RFC 5321).
4. Delivery status (success / bounce / defer) is written back to the Metadata DB.

**Walk-through — receiving a message:**

1. External MTA connects to our **Inbound MTA Cluster** on port 25.
2. MTA performs initial checks (IP reputation, DMARC/SPF/DKIM), rejects obvious junk at SMTP time.
3. The MTA stores the raw MIME in Object Storage, publishes the envelope to the `inbound-mail` Kafka topic, and only then answers `250 OK`.
4. **Spam Classifier** and **Phishing Detector** score the message in parallel (consuming the same topic with different consumer groups, and fetching the raw MIME by the key in the envelope).
5. **Mail Receive Service** waits for scores, routes to INBOX or SPAM folder, parses the raw MIME, stores body + attachments in Object Storage, writes the envelope to Metadata DB, and publishes an index-update event to `index-update` topic.
6. **Search Service** consumers update the per-user inverted index in Elasticsearch.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: From the Door to the Inbox

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/32-Email-Service/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**An email arrives.** A server of another provider brings an email for one of our users. It knocks at our MTA, short for mail transfer agent.

1. **A short look at the door.** The MTA makes a few quick checks: Is this server known for spam? Is the sender allowed to use this name? All is fine.
2. **The email is saved.** The MTA first stores the email exactly as it came. If something crashes later, we still have it.
3. **A note goes to Kafka.** Only the envelope goes into Kafka, a message queue: from, to, subject, and where the whole email is stored.
4. **The sender may go.** 250 means accepted. From now on we are responsible for this email. The spam check comes later, and the sender does not wait for it.

*Why does the MTA not check for spam before it says OK?* A good check reads the whole text and checks every link, and that takes time. Meanwhile the sender would wait and block a connection at our door. When a wave of emails comes, they wait in Kafka, and the door stays open.

**Two checkers at once.** An email is stored, and its envelope (from, to, subject) waits in Kafka, a message queue. A score near 0 means harmless, a score near 1 means dangerous.

1. **Both read the same envelope.** Each checker reads the topic for itself, so both work at the same time. The envelope tells them where the whole email is stored.
2. **The first score is ready.** The Spam Classifier is fast and finds the text harmless.
3. **The second score comes.** The links are harmless too. Now the Mail Receive Service has both scores and can decide.
4. **Into the inbox.** Both scores are far below the limit of 0.5, so the email goes into the inbox. The user can see it now.
5. **Ready for the search.** One more event tells the search to add this email. Within about 5 seconds the user can find it by its words.

*Why do the checkers work at the same time, and not one after the other?* Neither needs the result of the other. Side by side, the email waits only for the slower one and not for both together. And if one kind of check gets too much work, you can add machines for that one alone.

**Spam comes in.** Two spam emails come to our MTA, the mail server at the door. The first server is on our list of known spammers, the second is unknown to us.

1. **A known spammer knocks.** The first server connects. The MTA finds its internet address on the list, before the email has even been sent.
2. **Refused at the door.** The MTA says no and closes the connection. Storage, Kafka and checkers had no work with it. Such a list is called a blocklist.
3. **An unknown one gets in.** The second address is not on the list, so the door cannot tell. The email is stored and waits for the checkers.
4. **The checkers see through it.** They read the text, look at the links and check the sender’s history. The total score is 0.8.
5. **Into the spam folder.** From 0.5 to 0.9 an email goes into the spam folder. The user can still find it there if the checkers were wrong.

*Refusing at the door is so cheap. Why not stop all spam there?* The door knows little more than the address and who claims to send. New spammers use fresh addresses, and only the text and the links give them away. So cheap checks stop the easy cases, and the expensive ones look only at what is left.

</details>

<!-- flow:end -->

---

## 7. 🔬 Deep Dives

### 7.1 Outbound Delivery, Retries & Deliverability

Deliverability is the hardest operational problem — getting your mail *accepted* by Yahoo, Outlook, and Gmail is non-trivial.

```mermaid
flowchart LR
    SEND["Mail Send<br/>Service"]
    KAFKA["Kafka<br/>outbound-mail"]
    SCHED["Delivery Scheduler<br/>(priority queue per domain)"]
    MTA["MTA Worker Pool"]
    DNS["DNS / MX Lookup"]
    REMOTE["Recipient MTA"]
    STATUS["Delivery Status DB"]

    SEND --> KAFKA --> SCHED --> MTA
    MTA --> DNS --> REMOTE
    REMOTE -->|"250 OK / 4xx / 5xx"| MTA
    MTA --> STATUS

    style SEND fill:#dcfce7,color:#000
    style KAFKA fill:#f3e8ff,color:#000
    style SCHED fill:#fef9c3,color:#000
    style MTA fill:#ffedd5,color:#000
    style STATUS fill:#e0f2fe,color:#000
```

**SMTP retry logic:**

- `2xx` → success, mark delivered.
- `4xx` (transient) → schedule retry: 5 min → 30 min → 2 h → 6 h → 24 h → 4 days, then bounce.
- `5xx` (permanent) → bounce immediately; send NDR to sender.

**Deliverability stack:**

| Mechanism | What it does |
|-----------|-------------|
| **SPF** | Publishes DNS TXT listing which IPs may send for your domain |
| **DKIM** | Signs every outbound message with a private key; recipients verify via DNS public key |
| **DMARC** | Policy record telling recipients what to do with SPF/DKIM failures |
| **Dedicated IPs per tenant segment** | Isolates reputation: newsletter IPs vs transactional IPs vs personal mail |
| **Feedback Loop (FBL)** | ISPs forward spam complaints back; suppress flagged senders |
| **Bounce processing** | Hard bounces → suppress address; soft bounces → track & limit |

Each MTA worker maintains a **per-domain connection pool** and respects recipient MTA's rate limits (MX servers often advertise limits or throttle connections).

---

### 7.2 Receiving & Storage at Scale

The guiding principle: **metadata is hot; message bodies are cold.**

```mermaid
flowchart TD
    INBOUND["Inbound MTA<br/>(port 25)"]
    PARSE["Mail Receive Service<br/>(waits for spam scores,<br/>then parses the MIME)"]
    RAW_OBJ["Raw MIME<br/>Object Storage<br/>(30-day bucket)"]
    BODY_OBJ["Body Object Storage<br/>(user-partitioned bucket)"]
    ATT_OBJ["Attachment Object Storage<br/>(cold-tiered bucket)"]
    META_DB["Metadata DB<br/>(sharded by user_id)"]
    KAFKA["inbound-mail<br/>Kafka topic"]

    INBOUND -->|"1 · raw message"| RAW_OBJ
    INBOUND -->|"2 · envelope"| KAFKA
    KAFKA --> PARSE
    RAW_OBJ --> PARSE
    PARSE --> BODY_OBJ
    PARSE --> ATT_OBJ
    PARSE --> META_DB

    style INBOUND fill:#fef9c3,color:#000
    style PARSE fill:#dcfce7,color:#000
    style RAW_OBJ fill:#e0f2fe,color:#000
    style BODY_OBJ fill:#e0f2fe,color:#000
    style ATT_OBJ fill:#e0f2fe,color:#000
    style META_DB fill:#f3e8ff,color:#000
```

**Why object storage for bodies?**
See [Object Storage deep dive](../../Level-02-Data-Layer/09-Object-Storage/README.md). Message bodies are immutable blobs that fit perfectly into an object store: written once, read occasionally, stored cheaply for years. Storing them in a relational DB would bloat row sizes and make backups unwieldy.

**Lifecycle tiers (S3-compatible):**

| Age | Tier | Cost |
|-----|------|------|
| 0–90 days | Standard | ~$23/TB/month |
| 90 days – 2 years | Infrequent Access | ~$12/TB/month |
| 2–7 years | Glacier / Coldline | ~$4/TB/month |
| 7+ years | Deep Archive | ~$1/TB/month |

**Metadata DB sharding:** shard by `user_id % N` so all a user's envelopes land on the same shard — enabling efficient `SELECT * FROM envelopes WHERE user_id = X ORDER BY received_at DESC LIMIT 50` without cross-shard joins.

**Deduplication:** SHA-256 content-addressed storage for attachment bytes. If 100 users receive the same 10 MB PDF, store it once and reference the same object key → huge storage savings for popular newsletters and corporate announcements.

---

### 7.3 Per-User Search

Full-text search over one mailbox is fundamentally different from web search — you need per-user isolation and near-real-time index updates.

```mermaid
flowchart LR
    MSG["New Message<br/>Received"]
    KAFKA["index-update<br/>Kafka topic"]
    IDX_WORKER["Indexing Worker<br/>(consumer group)"]
    ES["Elasticsearch<br/>shard per user-shard-group"]
    QUERY_SVC["Search Service"]
    CLIENT["User Client"]

    MSG --> KAFKA --> IDX_WORKER --> ES
    CLIENT --> QUERY_SVC --> ES

    style MSG fill:#dcfce7,color:#000
    style KAFKA fill:#f3e8ff,color:#000
    style ES fill:#fef9c3,color:#000
    style QUERY_SVC fill:#ffedd5,color:#000
```

**Index design:**

- One Elasticsearch index per *user-shard-group* (e.g., group users by `user_id % 1000`) to avoid millions of tiny indexes.
- Each document = one message envelope + extracted body text. Body fetched from object storage at index time.
- Fields indexed: `from`, `to`, `subject`, `body_text`, `labels`, `received_at`, `has_attachment`.
- Query-time routing: all search requests for `user_id = X` hit the shard group that contains X → no scatter-gather needed.

**Query syntax support:**
`from:alice@example.com`, `has:attachment`, `larger:5MB`, `after:2024-01-01`, free-text AND/OR — all translated to Elasticsearch DSL at the search service.

**Latency target:** index updates within 5 seconds of delivery (near-real-time); search queries < 500 ms p99.

---

### 7.4 Spam Filtering Pipeline

```mermaid
flowchart TD
    INBOUND["Inbound Message"]
    SMTP_CHECK["SMTP-layer checks<br/>(IP blocklists, SPF, DKIM, DMARC)"]
    HEADER["Header Analysis<br/>(forged headers, display-name spoofing)"]
    CONTENT["Content Classifier<br/>(TF-IDF + gradient boosting / BERT)"]
    URL["URL / Link Scanner<br/>(Safe Browsing API)"]
    REP["Sender Reputation<br/>(domain age, send volume, complaint rate)"]
    AGGREGATE["Score Aggregator"]
    ROUTE["Route: INBOX / SPAM / REJECT"]

    INBOUND --> SMTP_CHECK --> HEADER --> CONTENT
    INBOUND --> URL
    INBOUND --> REP
    CONTENT & URL & REP --> AGGREGATE --> ROUTE

    style INBOUND fill:#fef9c3,color:#000
    style SMTP_CHECK fill:#dcfce7,color:#000
    style AGGREGATE fill:#f3e8ff,color:#000
    style ROUTE fill:#ffedd5,color:#000
```

*Caption: Cheap SMTP-layer checks run first, while URL scanning and sender reputation run alongside content classification, and all three scores merge into one routing decision.*

**Layers (defense in depth):**

1. **SMTP-layer rejection** — reject at `RCPT TO` for known-bad IPs (no message stored, cheapest).
2. **Header analysis** — look for forged `From:` display names, suspicious reply-to addresses.
3. **Content ML model** — trained on billions of labeled messages; outputs a spam probability score.
4. **URL scanner** — extract all URLs, check against Google Safe Browsing and internal phishing DB.
5. **Sender reputation** — score based on domain age, volume trends, user complaint rate (via FBL).
6. **Aggregate score** → threshold routing: > 0.9 = REJECT/QUARANTINE, 0.5–0.9 = SPAM folder, < 0.5 = INBOX.

The ML model is retrained daily on fresh labeled data (user "Report Spam" / "Not Spam" actions are gold labels). Inference is served via a model-serving cluster (TensorFlow Serving / TorchServe) behind the Kafka consumer.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Concern | Mitigation |
|---------|-----------|
| **Outbound IP reputation degradation** | Dedicate IP ranges per traffic type; auto-rotate IPs; monitor complaint rates; pause sending on high bounce rates |
| **Inbound MTA overload (spam storms)** | Rate-limit at TCP layer per source IP; auto-scale MTA cluster; Kafka absorbs spikes |
| **Metadata DB hot shards** | [Consistent hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md) + virtual nodes for shard rebalancing; [read replicas](../../Level-02-Data-Layer/01-Database-Replication/README.md) for envelope list queries |
| **Object storage costs** | Content-addressed dedup; aggressive lifecycle tiering; compress text bodies (gzip saves 70%) |
| **Search index lag** | Kafka backpressure + auto-scale indexing workers; SLA 5 s; pre-warm for new user signups |
| **MTA grey-listing** | Detect 451 responses (greylisting) → retry after minimum interval without burning retry budget |
| **Large attachment delivery** | Stream directly from object storage to recipient; never load full attachment into app memory |
| **Zone failure** | Metadata DB with synchronous cross-AZ replication; object storage is inherently multi-AZ |

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Choice Made | Alternative & Why Rejected |
|----------|-------------|---------------------------|
| Body storage | Object storage (S3-style) | BLOB columns in DB — too expensive, makes DB backups huge |
| Search | Per-user Elasticsearch shards | Global index — leaks cross-user data; complex ACL filtering |
| Spam pipeline | Async (Kafka consumer) | Synchronous during SMTP — adds latency to delivery, harder to scale |
| Metadata DB | Sharded MySQL / Spanner | MongoDB — joins are complex; Cassandra is good alternative for pure write throughput |
| Thread detection | Subject normalization + In-Reply-To header | ML-based clustering — heavier, but Gmail actually uses both |
| SMTP retry queue | Kafka + scheduled retry | RabbitMQ delayed queues — Kafka provides better durability and replay |

---

## 10. 🌐 How It's Actually Done

**Gmail (Google):** Message metadata historically lived in Bigtable and has since moved to Spanner; message bodies sit on Colossus (Google's distributed file system, successor to GFS), behind a custom SMTP infrastructure. Spam filtering uses a combination of rules + deep learning (TensorFlow). Gmail's threading uses a mix of `Message-ID`/`In-Reply-To` headers and subject-line normalization.

**Outlook / Microsoft 365:** Uses a massive Exchange Online infrastructure built on top of Azure, with custom MTA clusters ("Receive Connectors"), Exchange mailbox databases, and Azure Blob Storage for attachments. Spam is handled by EOP (Exchange Online Protection), extended by Microsoft Defender for Office 365, which combines reputation, content filtering, and ML.

**Fastmail / Proton Mail:** Smaller scale but architecturally similar — open-source components like Cyrus (Fastmail) or Dovecot (IMAP servers), Postfix (MTA), and SpamAssassin for spam at smaller deployments. Proton adds end-to-end encryption (messages encrypted client-side before storage, which means server-side search isn't possible — they use client-side search index synced to device).

Key real-world lessons:
- Deliverability is an ongoing operational effort, not a one-time configuration.
- Deduplication of attachment content can save 30–50% of storage costs.
- "Report Spam" user signals are your highest-quality training labels.

---

## 11. 📝 Summary

| Aspect | Key Decision |
|--------|-------------|
| **Sending** | Kafka-backed outbound MTA pool; SPF/DKIM/DMARC; per-domain retry scheduler |
| **Receiving** | Inbound MTA → raw MIME in Object Storage + envelope in Kafka → async spam scoring → Metadata DB + parsed bodies in Object Storage |
| **Storage** | Envelopes in sharded relational DB; bodies + attachments in object storage with lifecycle tiers |
| **Search** | Per-user-shard Elasticsearch; indexed within 5 s of delivery |
| **Spam** | Multi-layer: SMTP reject → header analysis → ML content model → URL scan → reputation score |
| **Threading** | `In-Reply-To` / `References` headers + subject normalization |
| **Scale** | 5 B msgs/day; ~2.4 PB raw data/day; handled via partitioned storage + async pipelines |

The key insight is the **separation of hot metadata from cold body blobs**: keeping a lean, indexed envelope in a fast database while offloading immutable byte blobs to cheap object storage gives you both fast inbox loading and economical long-term retention — exactly the pattern Gmail, Outlook, and every large-scale email provider uses.

---

**Related:** [Google Drive/Dropbox](../14-Google-Drive-Dropbox/README.md) · [Notification Service](../04-Notification-Service/README.md) · [Distributed Message Queue](../19-Distributed-Message-Queue/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [31 · E-Commerce Platform (Amazon)](../31-E-Commerce-Platform/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [33 · Content Delivery Network (CDN)](../33-Content-Delivery-Network/README.md)

<!-- nav:end -->
