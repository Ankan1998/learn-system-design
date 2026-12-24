# Design Google Search

> A planetary-scale web search engine that crawls billions of pages, builds a distributed inverted index, ranks results across hundreds of signals, and serves queries in under 200 ms.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[Search Systems](../../Level-07-Big-Data-and-Specialized/04-Search-Systems/README.md) ·
[Batch Processing](../../Level-07-Big-Data-and-Specialized/01-Batch-Processing/README.md) ·
[Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md) ·
[Caching](../../Level-01-Building-Blocks/03-Caching/README.md) ·
[CDN](../../Level-01-Building-Blocks/06-CDN/README.md) ·
[Sharding & Partitioning](../../Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md)

---

## 1. 🎯 Problem & Scope

Google processes **8.5 billion searches per day** (~100,000 queries per second) against an index of **hundreds of billions of pages**. The system must:

- **Discover** pages continuously (the web grows by millions of pages daily).
- **Parse, index, and rank** pages so the most relevant result for any query rises to the top.
- **Serve** queries at [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) < 500 ms globally with 99.999 % availability.
- Handle **spam, low-quality content, duplicate pages**, and adversarial SEO.

This design focuses on: crawling → indexing → ranking → query serving. We link the web-crawler design for crawling detail and go deep on the indexing and serving pipeline.

---

## 2. 📋 Requirements

### Functional
- Accept keyword queries (single terms, phrases, boolean) and return a ranked list of URLs with snippets.
- Support freshness: breaking-news pages appear in results within minutes.
- Autocomplete / spell-correction at query time.
- SafeSearch filtering, language detection, geo-personalisation.

### Non-Functional
- **Scale:** index 500 billion pages, serve 100,000 QPS globally.
- **Latency:** p50 < 100 ms, p99 < 500 ms for query serving.
- **Freshness:** important pages re-indexed within hours, breaking news within minutes.
- **Availability:** 99.999 % (< 5 min/year downtime per region).
- **Storage:** petabyte-scale index distributed across thousands of machines.

---

## 3. 🧮 Capacity Estimation

```
Web size:           500 billion pages
Avg page size:      100 KB raw HTML → after compression ~20 KB stored
Raw page store:     500 B × 20 KB = 10 PB

Inverted index:
  Avg tokens/page:  ~1,000 unique terms
  Index entry:      term → list of (doc_id, TF, positions)  ≈ 50 bytes per posting
  Total postings:   500 B pages × 1,000 terms  = 500 trillion postings
  Index size:       500 T × 50 B  = 25 PB (before compression)
  With delta/varint compression:  ≈ 5–8 PB

Query throughput:   100,000 QPS
Avg query latency budget: 200 ms end-to-end
  - Network to nearest PoP: 20 ms
  - Cache lookup: 2 ms
  - Scatter-gather across index shards: 50 ms
  - Ranking merge: 30 ms
  - Snippet generation: 20 ms
  - Response serialisation + network back: 30 ms

Crawl rate (to keep index fresh):
  500 B pages, avg refresh every 10 days  →  500 B / 864,000 s  ≈  580,000 pages/s
```

---

## 4. 🔌 API Design

```http
# Search query (external)
GET /search?q=distributed+systems&hl=en&gl=US&num=10&start=0
→ 200
{
  "query": "distributed systems",
  "corrected_query": null,
  "total_results": "About 4,210,000,000 results",
  "results": [
    {
      "url": "https://en.wikipedia.org/wiki/Distributed_computing",
      "title": "Distributed computing - Wikipedia",
      "snippet": "Distributed computing is a field of computer science...",
      "date": "2024-11-01"
    }, ...
  ],
  "autocomplete": ["distributed systems book", "distributed systems mit", ...]
}

# Internal index write (Indexer → Index Store)
POST /internal/v1/index
{
  "doc_id": 9823741,
  "url": "https://example.com/page",
  "terms": [ { "term": "distributed", "tf": 12, "positions": [4,19,88] }, ... ],
  "pagerank": 0.0043,
  "crawled_at": "2025-06-23T10:00:00Z"
}

# Autocomplete (internal, latency-critical)
GET /suggest?q=distrib&limit=8
→ 200 { "suggestions": ["distributed systems", "distributed computing", ...] }
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    DOCUMENT {
        bigint   doc_id        PK
        string   url
        string   canonical_url
        float    pagerank
        datetime crawled_at
        string   language
        string   content_hash
        bytes    compressed_html
    }

    TERM {
        string   term          PK
        bigint   doc_freq
    }

    POSTING {
        string   term          PK
        bigint   doc_id        PK
        int      term_freq
        bytes    position_list
        float    bm25_score
    }

    LINK_GRAPH {
        bigint   from_doc_id   PK
        bigint   to_doc_id     PK
        float    anchor_weight
    }

    DOCUMENT ||--o{ POSTING : "has postings"
    TERM     ||--o{ POSTING : "has postings"
    DOCUMENT ||--o{ LINK_GRAPH : "links to"
```

*Caption: Notice POSTING is the join between TERM and DOCUMENT, while LINK_GRAPH connects documents to each other and feeds PageRank.*

**Storage choices:**
- **Document store** — Bigtable / Colossus (GFS) — keyed by doc_id (the original Bigtable web table used the reversed URL as its row key), cheap at-rest compression.
- **Inverted index** — custom SSTable format on GFS (same as Bigtable internals); sharded by document (doc_id range/hash).
- **Link graph** — distributed graph DB / custom adjacency store for PageRank computation.
- **Query cache** — Memcached cluster keyed by normalised query string.
- **Autocomplete trie** — in-memory prefix trie, replicated to all serving nodes.

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Crawl["Crawl Pipeline (see Design #5)"]
        Crawler["Web Crawler<br/>(distributed)"]:::svc
        DocStore[("Raw Page Store<br/>GFS / Colossus")]:::store
    end

    subgraph Index["Indexing Pipeline (offline, MapReduce)"]
        Parser["HTML Parser<br/>+ Text Extractor"]:::svc
        Analyzer["Tokenizer<br/>+ Stemmer + Dedup"]:::svc
        MR["MapReduce / Flume<br/>Inverted Index Builder"]:::svc
        PR["PageRank<br/>Iterative Graph Jobs"]:::svc
        IndexStore[("Sharded Inverted Index<br/>SSTable / Bigtable")]:::store
    end

    subgraph Serving["Query Serving (online)"]
        LB["Global Load Balancer<br/>(Anycast)"]:::net
        FE["Frontend / Mixer<br/>(spell-correct, query parse)"]:::svc
        Cache["Query Cache<br/>(Memcached)"]:::store
        Scatter["Scatter-Gather Layer<br/>(Index Servers × 1000s)"]:::svc
        Rank["Ranking / Merge<br/>(ML model + BM25 + PR)"]:::svc
        Snippet["Snippet Generator"]:::svc
        AC["Autocomplete Service<br/>(in-memory trie)"]:::svc
    end

    User["User Browser"]:::ext
    User -->|HTTPS query| LB
    LB --> FE
    FE -->|cache hit| Cache
    Cache -->|return cached results| FE
    FE -->|cache miss scatter| Scatter
    Scatter -->|parallel term lookup| IndexStore
    IndexStore -->|posting lists| Scatter
    Scatter -->|top-K candidates per shard| Rank
    Rank -->|ranked doc_ids| Snippet
    Snippet -->|fetch summaries| DocStore
    Snippet -->|final SERP| FE
    FE -->|SERP| User

    FE -->|prefix| AC

    Crawler -->|raw HTML| DocStore
    DocStore --> Parser
    Parser --> Analyzer
    Analyzer --> MR
    MR -->|postings| IndexStore
    DocStore --> PR
    PR -->|scores| IndexStore

    classDef svc fill:#d0e8ff,stroke:#5599cc,color:#000
    classDef store fill:#d4f0d4,stroke:#4a9a4a,color:#000
    classDef net fill:#fff0cc,stroke:#cc9900,color:#000
    classDef ext fill:#eeeeee,stroke:#888888,color:#000
```

*Caption: Notice the offline crawl and indexing pipelines only write to the stores, while the online path reads them through cache, scatter-gather, ranking, and snippets.*

**Walk-through:**
1. **Crawl** — distributed crawler fetches URLs, stores raw HTML in GFS.
2. **Parse & analyze** — HTML is parsed, text extracted, tokenised, stemmed, and deduplicated. Near-duplicate pages (SimHash) are collapsed to a canonical URL.
3. **Inverted index build** — MapReduce job emits `(term, doc_id, tf, positions)` records; the Reduce phase merges and sorts posting lists per term and writes one SSTable index shard per slice of documents (the index is partitioned by document, see §7.1).
4. **PageRank** — iterative graph computation over the link graph, run periodically; scores annotate the index.
5. **Query serving** — user query hits the nearest PoP, is spell-corrected, parsed, and checked in the query cache. On cache miss, the Mixer fans out to thousands of Index Servers (scatter), each returning its local top-K; the Merger merges candidate lists and re-ranks with a full ML feature vector; Snippet Generator fetches stored summaries for the top 10.

---

## 7. 🔬 Deep Dives

### 7.1 Building the Distributed Inverted Index

The inverted index maps **term → sorted posting list** where each posting is `(doc_id, term_frequency, position_list)`. At Google's scale this is a multi-petabyte structure rebuilt continuously.

```mermaid
flowchart LR
    subgraph Docs["Corpus split by doc_id"]
        D1["Doc partition 1<br/>docs 0..10M"]
        D2["Doc partition 2<br/>docs 10M..20M"]
        DN["Doc partition N<br/>..."]
    end

    subgraph Build["One indexing job per partition"]
        B1["Map: emit (term, doc_id, tf, positions)<br/>Shuffle: sort by term, then doc_id<br/>Reduce: merge postings per term"]
        B2["Map, shuffle, reduce<br/>(same job, different docs)"]
        BN["..."]
    end

    IndexShard1[("Index Shard 1<br/>all terms for its docs<br/>SSTable on GFS")]
    IndexShard2[("Index Shard 2")]
    IndexShard3[("Index Shard N")]

    D1 --> B1 --> IndexShard1
    D2 --> B2 --> IndexShard2
    DN --> BN --> IndexShard3
```

*Caption: The corpus is cut by document, and each slice is indexed independently into one shard that holds every term for its own documents. That is why, at query time, each shard can answer on its own and return a local top-K.*

Posting lists are **delta-encoded and varint-compressed** (Elias-Gamma / VByte). The list for "the" contains billions of doc_ids but compresses to a fraction of naive storage. Skip pointers every 128 entries allow O(log N) intersection without scanning the full list.

---

### 7.2 PageRank at Web Scale

PageRank is an iterative algorithm. At 500 B nodes it cannot fit on a single machine; Google uses a distributed graph computation framework (similar to Pregel):

```
PR(A) = (1 - d) + d × Σ [ PR(B) / OutLinks(B) ]   for all B linking to A
d = 0.85 (damping factor)
```

- Each iteration: each page distributes its current PR evenly to its out-links; receivers sum contributions.
- Convergence: ~50–100 iterations for the full web graph.
- PageRank is now one signal among hundreds. Variants such as **topic-sensitive PageRank** (Haveliwala, 2002), which computes separate scores per topic category, show how link analysis can be combined with query context; Google has not published which variants it runs today.
- Modern ranking uses **hundreds of signals** beyond PageRank: anchor text, click-through rates, page freshness, mobile-friendliness, HTTPS, Core Web Vitals, and learned neural ranking models (BERT, MUM).

---

### 7.3 Scatter-Gather Query Serving

```mermaid
sequenceDiagram
    participant FE as Frontend Mixer
    participant IS1 as Index Server 1<br/>(doc shard 1)
    participant IS2 as Index Server 2<br/>(doc shard 2)
    participant ISN as Index Server N<br/>(doc shard N)
    participant Rank as Ranker

    FE->>IS1: lookup("distributed"), lookup("systems")
    FE->>IS2: lookup("distributed"), lookup("systems")
    FE->>ISN: lookup("distributed"), lookup("systems")
    Note over FE,ISN: All requests in parallel (scatter)
    IS1-->>FE: top-K docs {doc_id, BM25, PR, features}
    IS2-->>FE: top-K docs
    ISN-->>FE: top-K docs
    Note over FE: Merge K results per shard (gather)
    FE->>Rank: candidates[K×N], query features
    Rank-->>FE: final top-10 ranked list
    Note over FE: Snippet fetch, personalisation, ads
```

*Caption: Notice every index server receives the same query in parallel and returns only its local top-K, so the Mixer merges a small candidate set.*

Each Index Server loads its portion of the inverted index entirely **in RAM** (hot tier). With thousands of index servers, each shard holds only a small slice of the corpus, well under 1 %. The Mixer enforces a **deadline**: any shard that doesn't respond in 50 ms is dropped from this query — hedged requests cover slow replicas.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: One Search, Many Servers

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/22-Google-Search/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A normal search.** The index says which page contains which words. It is cut into parts, here three. Each server knows all words, but only for its own pages.

1. **A search arrives.** The Mixer takes the search. There is no ready answer in the cache, so it has to search the index.
2. **All servers at once.** The Mixer sends the same search to all servers at once. Each one searches only its own pages and gives them a first score. A to F are pages.
3. **Short lists come back.** Each server sends back only its best pages, here two each. All other pages are left out.
4. **The ranker decides.** The ranker weighs hundreds of signals, for example how fresh a page is. Page C moves ahead of page A.
5. **The answer.** Each result still gets a short text from its page, and the user sees the list. A real search shows ten results, usually in less than 200 milliseconds.

*Why does a server hold all words for some pages, and not all pages for some words?* A search with two words needs pages that contain both. A server that knows all words of its pages finds them alone and sends a short list. If the index were split by word, servers would first have to exchange very long lists.

**One server is slow.** Three servers hold a third of the search index each. This time server 3 is overloaded. Watch the clock.

1. **The search goes out.** The Mixer asks all three servers at the same time.
2. **Two lists are here.** After 25 milliseconds the Mixer has the best pages of server 1 and server 2. Server 3 is still working on it.
3. **The time is up.** The Mixer drops server 3 from this search and goes on with the four candidates it has.
4. **On time, but not complete.** The user gets the result on time, but without the pages of server 3. A real search asks thousands of servers, so there one missing part is hardly noticed.

*Why does the Mixer have a fixed time limit at all?* A real search asks thousands of servers. At almost any moment one of them is slow. If the Mixer always waited for the last one, nearly every search would be as slow as the slowest server. With so many parts, a missing one hardly changes the result.

**Help for a slow server.** The Mixer plans 50 milliseconds for the answers of the servers. Server 3 is overloaded again, but this time the Mixer does something about it.

1. **Two of three answer.** After 25 milliseconds the best pages of two servers are here. Server 3 is late.
2. **Ask a second machine.** Every part of the index lies on three machines. The Mixer sends the same search to another copy of part 3. This is called a hedged request.
3. **The copy is faster.** The copy answers after 45 milliseconds, still in time. Whatever server 3 sends later is ignored.
4. **A complete result.** All six candidates reach the ranker. The user gets a complete result, and on time.

*Why does the Mixer not ask two copies of every part right from the start?* Then the servers would have twice the work, and busy servers are slow servers. The second request goes out only for the few parts whose answer is late. So it costs little, and it still helps exactly those searches that would have been slow.

</details>

<!-- flow:end -->

---

### 7.4 Freshness — Real-Time Indexing

The batch rebuild cycle takes hours/days. For freshness:

- **Caffeine** (Google's real-time indexing system): high-priority pages (news sites, Twitter, Wikipedia) are re-crawled within seconds and fed through an **incremental indexing pipeline** (built on Percolator, transactional incremental processing over Bigtable).
- The serving layer maintains a **base index** (batch rebuilt) and a **freshness index** (streaming updated, smaller, held in memory). Results are merged at query time.
- The freshness index trades completeness for recency: it only covers the ~0.1 % of the web that changes fast.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Mitigation |
|---|---|
| Index size (petabytes) | Horizontal sharding by document; SSTable on GFS with replication factor 3 |
| Query latency | Entire hot index in RAM per shard; scatter deadline + hedged requests |
| Query cache hit rate | ~40–60 % of queries are repeated; Memcached cluster normalises queries before lookup |
| Long posting list intersection | Skip pointers, WAND (Weak AND) for early termination, BM25 upper-bound pruning |
| Index server failures | Each shard has 3 replicas; Mixer retries on next replica within 5 ms |
| Crawl freshness lag | Separate real-time streaming pipeline for high-priority URLs |
| Ranking model latency | ML inference runs on dedicated accelerators; simplified model at serving latency tier |

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| Index sharding | By document (each server owns all terms for its docs) | By term (each server owns all docs for its terms) | Document sharding lets every shard intersect posting lists locally and return its own top-K in parallel; Google's index is document-partitioned |
| Serving freshness | Separate freshness index merged at serving time | Full index rebuild on every update | Full rebuild takes too long; two-tier approach balances freshness and coverage |
| Ranking | Offline PageRank + online BM25 + ML re-rank | Pure neural retrieval (dense embeddings) | Hybrid is more interpretable; dense retrieval added as an additional signal |
| Query cache | Cache normalised query → SERP | Cache individual posting lists | SERP cache handles 40 % of traffic with simple key; posting cache has lower hit rate |

---

## 10. 🌐 How It's Actually Done

**Google's founding papers** are essential reading:
- **The Anatomy of a Large-Scale Hypertextual Web Search Engine** (Brin & Page, 1998) — describes the original inverted index (barrels and hit lists), PageRank, and the two-phase serving pipeline.
- **MapReduce** (Dean & Ghemawat, 2004) — the batch computation backbone for index builds.
- **Bigtable** (Chang et al., 2006) — the storage layer for the crawl repository and parts of the index.
- **Pregel** (Malewicz et al., 2010) — distributed graph processing for PageRank at web scale.

Modern Google search uses **neural ranking** (BERT for query understanding since 2019, MUM since 2021), **passage indexing** (indexing sub-page passages for long-tail queries), and **multisearch** (image + text combined queries). The inverted index remains the core retrieval structure, augmented by dense vector retrieval (ANN search over BERT embeddings) for semantic matching.

**Bing and other engines** follow the same broad architecture. Bing's Cosmos (their GFS equivalent) and their Scope (MapReduce equivalent) serve the same roles. DuckDuckGo licenses index data from Bing and adds its own crawler for freshness.

---

## 11. 📝 Summary

Building a search engine at Google's scale is the ultimate distributed systems challenge:

1. **Crawl** — massively parallel, polite, dedup-aware (see [Web Crawler design](../05-Web-Crawler/README.md) if present).
2. **Index** — MapReduce builds a distributed inverted index; PageRank iterates over the link graph; both live in sharded SSTable/Bigtable.
3. **Serve** — scatter-gather across thousands of in-memory index shards, merge, re-rank with ML, generate snippets — all within 200 ms.
4. **Freshness** — a real-time streaming index overlays the batch index for breaking news.
5. **Reliability** — every component is replicated; hedged requests + deadlines prevent tail latency from killing the SLA.

In an interview, the key insight is the **two-level architecture**: offline batch indexing for coverage/correctness and online streaming indexing for freshness, unified at query-serving time.

---

<!-- nav:start -->

⬅️ **Previous:** [21 · Distributed Job Scheduler](../21-Distributed-Job-Scheduler/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [23 · Distributed Counter & Analytics](../23-Distributed-Counter-Analytics/README.md)

<!-- nav:end -->
