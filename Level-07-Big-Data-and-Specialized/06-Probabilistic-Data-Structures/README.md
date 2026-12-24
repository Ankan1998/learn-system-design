# Probabilistic Data Structures

> **Probabilistic data structures** trade a small, controllable probability of error for dramatically reduced memory usage — answering questions like "have I seen this item?", "how often did I see this item?", and "how many distinct items did I see?" using kilobytes instead of gigabytes.

---

**Level:** 7 · **Topic:** 6 of 9 · **Prerequisites:** [Level 4 — Distributed Systems](../../Level-04-Distributed-Systems/README.md) · [01 — Batch Processing](../01-Batch-Processing/README.md)

---

## 🎯 The Problem

Your CDN serves 10 billion requests per day. You want to answer:
1. "Has this URL been cached before?" — you need to check a set of 500 million cached URLs
2. "How many times has this URL been requested this hour?" — frequency counting across all URLs
3. "How many unique users visited our site today?" — cardinality of user IDs (users can visit multiple times)

The exact solutions:
- Problem 1: A hash set of 500M URLs → ~50 GB of RAM
- Problem 2: A hash map of URL → count → ~100 GB of RAM
- Problem 3: Store every unique user ID → ~10 GB of RAM per day

Total: 160 GB per node, replicated. Prohibitively expensive.

The probabilistic solutions: **~600 MB total** (almost all of it the 1%-FP Bloom filter) — with answers that are 99%+ accurate.

---

## 🌍 Real-World Analogy

Imagine a nightclub bouncer with a terrible memory and unlimited space (exact solution) vs. a bouncer with a very good notebook but limited pages (probabilistic solution).

**Exact bouncer:** writes down every name in a phonebook. Always knows if someone's been here before. But the book is 500 pages and takes forever to search.

**Bloom filter bouncer:** uses a sophisticated stamp system — each name activates 3 specific ink stamps on a shared card. "If all 3 stamps are lit, probably been here. If any is missing, definitely hasn't been here." Fits on one card. Might rarely say "yes" when it should say "no" — but **never** says "no" when it should say "yes".

That's the key trade-off: **false positives possible, false negatives impossible**.

---

## 🧠 Core Idea

All probabilistic data structures exploit one insight: **most applications don't need exact answers**.

- "Has this URL been seen?" — a 0.1% false positive rate means 1 in 1,000 cache misses becomes an unnecessary cache check. That's fine.
- "How many times was this URL called?" — being off by 2–5% is acceptable for [rate limiting](../../Level-03-Communication/07-Rate-Limiting/README.md).
- "How many unique users today?" — being within 1–2% is fine for dashboards.

The trade: correctness for the vast majority of answers, huge memory savings, and often O(1) time.

---

## 📊 How It Works

### 1. Bloom Filter — Membership Testing

A Bloom filter answers: "Is element X in this set?" with guarantee: **no false negatives** (if it says "no", X is definitely NOT in the set). Trade-off: small false positive rate (if it says "yes", X is *probably* in the set — not certainly).

**Structure:** a bit array of `m` bits, initialized to all 0. `k` independent hash functions.

**Inserting "apple":**
```mermaid
flowchart TD
    subgraph INSERT["Inserting 'apple' (k=3 hash functions)"]
        ITEM["'apple'"]
        H1["hash1('apple') = 2"] 
        H2["hash2('apple') = 5"]
        H3["hash3('apple') = 9"]
        
        subgraph BITS["Bit Array (m=12 bits)"]
            direction LR
            B0["0<br/>pos:0"] --- B1["0<br/>pos:1"] --- B2["1<br/>pos:2"] --- B3["0<br/>pos:3"] --- B4["0<br/>pos:4"] --- B5["1<br/>pos:5"] --- B6["0<br/>pos:6"] --- B7["0<br/>pos:7"] --- B8["0<br/>pos:8"] --- B9["1<br/>pos:9"] --- B10["0<br/>pos:10"] --- B11["0<br/>pos:11"]
        end
        
        ITEM --> H1 & H2 & H3
        H1 -->|"set bit 2 = 1"| B2
        H2 -->|"set bit 5 = 1"| B5
        H3 -->|"set bit 9 = 1"| B9
    end

    subgraph QUERY_YES["Querying 'apple' → PROBABLY YES"]
        QY["hash1=2 ✓, hash2=5 ✓, hash3=9 ✓<br/>All bits set → 'apple' PROBABLY in set"]
    end

    subgraph QUERY_NO["Querying 'banana' → DEFINITELY NO"]
        QN["hash1('banana')=3, hash2=7, hash3=9<br/>Bit 3 = 0 → STOP<br/>'banana' DEFINITELY not in set"]
    end

    INSERT --> QUERY_YES & QUERY_NO

    style INSERT fill:#dce8fb,color:#000
    style BITS fill:#fef3dc,color:#000
    style QUERY_YES fill:#e8f8f0,color:#000
    style QUERY_NO fill:#fce8f3,color:#000
```

**Caption:** "apple" sets bits 2, 5, 9. Querying "apple" finds all 3 set → "probably yes." Querying "banana" hits bit 3 = 0 → "definitely no" (one miss is enough to say "no"). If other inserted words happened to set bits 3 and 7 (bit 9 is already set by "apple"), a query for "banana" would falsely say "probably yes" — that's a false positive.

**Key properties:**
- **No false negatives:** if a bit is 0, the element was never inserted — guaranteed
- **False positive rate:** p = (1 - e^(-kn/m))^k where n = elements inserted
- **Cannot delete** elements (setting bits back to 0 would affect other elements)
- **Space:** a typical Bloom filter with n=10M elements and 1% FP rate needs ~96 million bits (~12 MB). An exact hash set needs ~500 MB+.

**Practical Bloom filter sizing:**

| n (elements) | Target FP Rate | Bits needed (m) | # Hash functions (k) | Memory |
|-------------|----------------|-----------------|----------------------|--------|
| 1 million | 1% | 9.59 Mbit | 7 | 1.2 MB |
| 10 million | 1% | 95.9 Mbit | 7 | 12 MB |
| 100 million | 1% | 959 Mbit | 7 | 120 MB |
| 100 million | 0.1% | 1.44 Gbit | 10 | 180 MB |

Formula: `m = -n * ln(p) / (ln(2))²` and `k = m/n * ln(2)`

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Three Bits per Word

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-07-Big-Data-and-Specialized/06-Probabilistic-Data-Structures/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Add a word, then ask.** A Bloom filter remembers which words were added. This one is empty, all its 12 bits are 0. Only five of them are drawn. The other seven stay 0 the whole time.

1. **A word comes in.** The app adds the word “apple”. The filter will not store the word itself.
2. **Three hashes, three positions.** Each hash function turns the word into a position. For “apple” they give 2, 5 and 9.
3. **Switch on three bits.** The filter sets these three bits to 1. That is all it remembers of “apple”.
4. **Ask for the same word.** The same word always gives the same three positions. The filter finds a 1 in each of them.
5. **The answer.** The filter answers “probably yes”. This time it is right.

*Why does the filter need so little memory?* The words themselves are never stored, and different words may share bits. If one wrong yes in a hundred is acceptable, about 10 bits per word are enough, however long the words are. The price: nobody can get a list of the words back.

**A word nobody added.** A Bloom filter remembers a word by setting three bits to 1. “apple” has set bits 2, 5 and 9, the other nine of the 12 bits are 0. Now the app asks for “banana”.

1. **Ask for banana.** The three hash functions turn “banana” into the positions 3, 7 and 9.
2. **Look at the first bit.** The filter looks at bit 3 first. It is 0.
3. **One look was enough.** The answer is “definitely no”. Bit 9 is 1, but that belongs to “apple” and does not matter here.

*Why is a “no” always right?* Adding a word sets all of its bits, and nobody ever sets a bit of a plain Bloom filter back to 0. So a 0 can only mean that this word never came by. Cassandra uses this to skip files on disk that cannot contain the key it is looking for.

**One more word arrives.** A Bloom filter remembers a word by setting three bits to 1. “apple” is in, and now “cherry” arrives. Nobody ever adds “banana”, which has the positions 3, 7 and 9.

1. **Add cherry.** The hash functions give the positions 3, 5 and 7 for “cherry”.
2. **Two bits are new.** Bits 3 and 7 are switched on. Bit 5 is 1 already because of “apple”, and it stays 1.
3. **Ask for banana.** Bits 3 and 7 come from “cherry”, bit 9 from “apple”. Together they look like “banana”. This is a false positive.

*When is such a wrong “yes” harmless?* When a yes only means “go and look”. Then a wrong yes costs one useless look, and nothing else happens. More bits per word make it rarer. If a wrong yes does real harm, for example with payments, this is the wrong tool.

**Try to remove a word.** A Bloom filter remembers a word by setting three bits to 1. “apple” has set bits 2, 5 and 9, “cherry” bits 3, 5 and 7. Now “cherry” should go.

1. **Switch off its three bits.** Somebody tries the obvious way and sets the three bits of “cherry” back to 0.
2. **Ask for apple.** Bit 5 belonged to both words. The filter now denies a word that is still there, so its “no” cannot be trusted any more.
3. **Count instead of switching.** A counting Bloom filter keeps a number in each place. Removing “cherry” lowers place 5 from 2 to 1, and “apple” stays.

*Why don’t all Bloom filters count, if that makes removing possible?* A counter needs several bits where a plain filter needs one, so the filter becomes several times larger. Saving memory was the reason to use it. Many filters never need to remove anything, or they are rebuilt from time to time.

</details>

<!-- flow:end -->

### 2. Count-Min Sketch — Frequency Estimation

A Count-Min Sketch answers: "How many times have I seen element X?" — with a slight overcount guarantee (never undercounts).

**Structure:** a 2D array of `d × w` counters. `d` hash functions, one per row.

```mermaid
flowchart TD
    subgraph CMS["Count-Min Sketch (d=3 rows, w=8 cols)"]
        direction TB
        subgraph ROW1["Row 1 (hash1)"]
            direction LR
            R1C0["3"] --- R1C1["0"] --- R1C2["5"] --- R1C3["0"] --- R1C4["1"] --- R1C5["2"] --- R1C6["0"] --- R1C7["4"]
        end
        subgraph ROW2["Row 2 (hash2)"]
            direction LR
            R2C0["0"] --- R2C1["2"] --- R2C2["0"] --- R2C3["5"] --- R2C4["3"] --- R2C5["0"] --- R2C6["1"] --- R2C7["4"]
        end
        subgraph ROW3["Row 3 (hash3)"]
            direction LR
            R3C0["1"] --- R3C1["0"] --- R3C2["3"] --- R3C3["0"] --- R3C4["7"] --- R3C5["0"] --- R3C6["0"] --- R3C7["4"]
        end
    end

    QUERY["Query: count('apple')<br/>hash1('apple')=2 → Row1[2]=5<br/>hash2('apple')=3 → Row2[3]=5<br/>hash3('apple')=4 → Row3[4]=7 (collision with cherry)<br/>Answer: min(5,5,7) = 5 ✓<br/>(True count is also 5 — exact match)"]

    CMS --> QUERY

    style CMS fill:#dce8fb,color:#000
    style ROW1 fill:#fef3dc,color:#000
    style ROW2 fill:#e8f8f0,color:#000
    style ROW3 fill:#fce8f3,color:#000
    style QUERY fill:#e8f4e8,color:#000
```

**Caption:** The table has counted 15 words: apple ×5, date ×4, banana ×3, cherry ×2, egg ×1. Each row uses a different hash function and counts every word once, so each row adds up to 15. In row 3, cherry lands in the same cell as apple. To query, hash `x` with each function → take the minimum counter value across all rows. The minimum reduces the impact of hash collisions (which only add to counts, never subtract). Result: a slight overestimate, never an underestimate.

- **Error bound:** estimated count ≤ true count + ε × N, where ε = e/w and N = total stream length. The bound holds with probability at least 1 − e^(−d), so more rows make an outlier rarer
- **Space:** O(d × w) — typically kilobytes to megabytes
- **Use case:** top-K most frequent items (heavy hitters), rate limiting, DDoS detection

### 3. HyperLogLog — Cardinality Estimation

HyperLogLog answers: "How many **distinct** elements have I seen?" — within ~2% error — using only **~12 KB of memory** regardless of whether you've seen 1,000 or 1 trillion distinct elements.

The key insight: in a random bit string, seeing a run of `k` leading zeros has probability 2^(-k). If the maximum run of leading zeros observed is `k`, you've likely seen ~2^k distinct items.

```mermaid
flowchart LR
    subgraph HLL["HyperLogLog (simplified)"]
        direction TB
        HASH["hash(user_id)"] --> BITS["Binary representation<br/>hash('alice') = 00100110...<br/>hash('bob')   = 01011010...<br/>hash('carol') = 00001101...<br/>hash('dave')  = 10110010..."]
        BITS --> LEADING["Count leading zeros:<br/>alice: 2 leading zeros → 2^2 = 4 estimate<br/>bob:   1 leading zero  → 2^1 = 2 estimate<br/>carol: 4 leading zeros → 2^4 = 16 estimate ← max!<br/>dave:  0 leading zeros → 2^0 = 1 estimate"]
        LEADING --> EST["Max observed run = 4<br/>Estimate: 2^4 = 16 distinct items<br/>(True count = 4, needs more data to converge)"]
    end

    subgraph HLL_PROD["Production HyperLogLog"]
        P1["Split hash into:<br/>- m = 2^14 = 16,384 buckets (substreams)<br/>- Each bucket tracks max leading zeros<br/>- Average across buckets with harmonic mean<br/>- Result: ±2% error at any cardinality<br/>- Memory: 12 KB regardless of N"]
    end

    HLL --> HLL_PROD

    style HLL fill:#dce8fb,color:#000
    style HLL_PROD fill:#fef3dc,color:#000
```

**Caption:** Real HyperLogLog uses thousands of buckets (substreams) to reduce variance. Each bucket hashes items into a substream and tracks max leading zeros in that substream. The harmonic mean of all bucket estimates converges to the true cardinality within ~2%, using ~12 KB total.

**HyperLogLog properties:**
- **Memory:** ~12 KB for 2^14 buckets — fixed, regardless of cardinality (1K or 1 trillion)
- **Error:** ~0.81% standard error for 2^14 buckets (1.04 / √m), so ~±2% at high confidence
- **Merge-able:** HLL registers from two time periods can be merged without reprocessing
- **Redis:** `PFADD key elem` and `PFCOUNT key` — built-in HyperLogLog

---

## 🔧 Types / Variations / Strategies

### Comparison of Probabilistic Data Structures

| Structure | Question Answered | Memory | Error Type | Guarantee |
|-----------|------------------|--------|------------|-----------|
| **Bloom Filter** | Is X in this set? | O(n) bits | False positives | No false negatives |
| **Counting Bloom Filter** | Is X in set? (with deletes) | O(n) small ints | False positives | No false negatives + supports delete |
| **Count-Min Sketch** | How many times did X appear? | O(d × w) | Overcount only | true ≤ count, and count ≤ true + ε×N with high probability |
| **HyperLogLog** | How many distinct elements? | O(1) ~12 KB | ±2% error | Probabilistic cardinality |
| **MinHash** | How similar are two sets? | O(k) | ±1/√k error | Jaccard similarity estimation |
| **Skip List** | Ordered set operations | O(n) | Exact | Probabilistic balance |

### Variants and Extensions

| Variant | Extends | Key Feature |
|---------|---------|-------------|
| **Counting Bloom Filter** | Bloom filter | Replaces bits with counters → supports element deletion |
| **Scalable Bloom Filter** | Bloom filter | Automatically grows as set size increases |
| **Count-Min with Heap** | CMS | Tracks top-K heavy hitters alongside counts |
| **HyperLogLog++** (Google) | HLL | Sparse representation for small cardinalities; bias correction |
| **Cuckoo Filter** | Bloom filter | Supports deletion; better cache performance at high load factors |

---

## 🏢 Real-World Examples

### Cassandra & Bigtable — Bloom Filters for SSTable Lookups
Every SSTable (immutable disk file) in Cassandra has a Bloom filter in memory. Before reading from disk, Cassandra checks: "Is this row key in this SSTable?" If the Bloom filter says "definitely no," the SSTable disk read is skipped entirely. At 1% FP rate with millions of SSTables, this eliminates ~99% of unnecessary disk reads. Bigtable uses the same technique. Memory cost: ~10 MB per node (vs. ~10 GB to store all keys exactly).

### Redis — Built-in HyperLogLog
Redis ships HyperLogLog as a first-class data type. Instagram uses Redis `PFADD` / `PFCOUNT` to track unique visitors per post — each post's HLL uses ~12 KB regardless of whether the post has 100 or 10 million unique viewers. Without HLL, storing unique user IDs for a viral post with 10M viewers would cost ~80 MB per post. With HLL: always 12 KB, ±2% accuracy — perfectly acceptable for dashboard metrics.

### CDN "Cache on Second Hit" (Akamai)
Roughly three quarters of the URLs an edge server sees are requested exactly once ("one-hit wonders"), and writing them to the disk cache is wasted work. Akamai's servers keep a Bloom filter of recently requested URLs. If the filter says "definitely not seen" → serve the response from origin *without* caching it, and add the URL to the filter. If it says "probably seen" → this is at least the second request, so cache the object. A false positive merely caches a one-hit wonder — harmless. The published result: disk writes fell by nearly half and cache hit rates went up, all for a few megabytes of RAM per node.

### Google BigQuery — HyperLogLog++ for Approximate Distinct Counts
When you run `SELECT COUNT(DISTINCT user_id) FROM events` over billions of rows in BigQuery, the exact answer would require storing all user IDs in a large hash set during aggregation — expensive across distributed machines (standard SQL `COUNT(DISTINCT)` is exact). BigQuery's `APPROX_COUNT_DISTINCT` and `HLL_COUNT.*` functions use HyperLogLog++ to compute an approximation (±1–2%) without materializing the full set, enabling sub-second responses for cardinality queries over terabytes of data.

### LinkedIn — Count-Min Sketch for Top-K Trending Topics
LinkedIn uses Count-Min Sketch to track the most-mentioned terms across millions of posts per minute — identifying trending topics in near-real-time. The CMS uses ~2 MB of RAM to track frequencies across 50 million unique terms per hour. A heap paired with the CMS maintains the current top-1000 trending terms. Exact counting would require ~800 MB for the same frequency map.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Massive memory savings: 100–1000× less than exact structures | Probabilistic — results are not always correct |
| O(1) or O(k) time complexity (k = hash functions) | Error rate must be understood and acceptable to the use case |
| Fixed memory (HLL) regardless of input cardinality | Bloom filters cannot support deletion (unless using Counting BF) |
| Merging HLL registers is trivial → distributed cardinality | Cannot enumerate members (Bloom filter doesn't store elements) |
| Battle-tested in production (Cassandra, Redis, BigQuery) | Tuning parameters (m, k, d, w) requires understanding the math |

---

## ✅ When to Use / ❌ When NOT to Use

**Use probabilistic data structures when:**
- Memory is constrained and exact answers aren't required
- You're processing high-volume streams where exact tracking is impractical
- The false positive/error rate is acceptable in your use case (monitoring, rate limiting, caching)
- You need merge-able summaries from distributed nodes (HLL)

**Specific triggers:**
- "Is this item in the set?" at massive scale → Bloom filter
- "How often has this item appeared?" → Count-Min Sketch
- "How many distinct users/events?" → HyperLogLog
- "Are these two user sets similar?" → MinHash

**Do NOT use probabilistic structures when:**
- False positives are unacceptable (financial transactions, medical records)
- You need to enumerate members of the set
- You need to delete specific elements (use Counting Bloom Filter or exact structure)
- Your dataset fits comfortably in memory exactly — no reason to trade accuracy

---

## ⚠️ Common Pitfalls

1. **Bloom filter saturation.** As more elements are inserted and bit array fills up, false positive rate rises dramatically. Fix: monitor fill ratio; rebuild or use Scalable Bloom Filter when FP rate exceeds threshold.
2. **Ignoring the error when aggregating.** Count-Min Sketch error is ε × N (total elements), not ε × true_count. At N = 1 billion total events, 1% error = 10 million overcount. Fix: use tighter ε for high-volume streams.
3. **Wrong hash functions.** Using correlated hash functions (e.g., all linear variants of the same function) causes uneven bit distribution → higher FP rate. Fix: use independent, high-quality hash functions (MurmurHash3, xxHash).
4. **Reusing HLL across time periods incorrectly.** HLL merging is only valid for the same cardinality question. Adding a new day's HLL to an old one estimates the union — which is correct. But resetting and re-adding is wrong if the question is "unique users this month." Fix: always think about the merge semantics.
5. **Confusing "no false negatives" with "always correct."** A Bloom filter saying "probably yes" can be wrong. Saying "definitely no" is always right. Many engineers conflate these — plan for the ~1% false positive explicitly.
6. **Choosing m too small to start.** Once a Bloom filter is deployed (e.g., in a Cassandra SSTable), you can't resize it. Fix: size for peak cardinality × 1.5× safety margin from the start.

---

## 🎤 Interview Tips

- **"Explain a Bloom filter."** Bit array + k hash functions. Insert: set k bits. Query: check k bits — if any 0, definitely not in set; if all 1, probably in set. No false negatives; configurable false positive rate. Use case: Cassandra SSTable lookup, CDN cache check.
- **"What does HyperLogLog do?"** Estimates cardinality (number of distinct elements) using ~12 KB, with ~2% error. Uses leading-zero counts in hash outputs to estimate the magnitude of the distinct set. Redis has it built in as `PFADD`/`PFCOUNT`.
- **"When would you use Count-Min Sketch?"** Frequency estimation in high-volume streams — "how often has IP 1.2.3.4 hit this endpoint?" without storing a full hash map per IP.
- **"Can you delete from a Bloom filter?"** No — you can't unset bits because other elements may share those bits. Counting Bloom Filter extends it with counters instead of bits, enabling deletion.
- **"What's the false positive formula?"** p ≈ (1 - e^(-kn/m))^k. Decreasing p requires increasing m (more bits) or k (more hash functions, with diminishing returns past optimal k).
- **Real numbers to cite:** HLL uses 12 KB for any cardinality; Bloom filter at 1% FP for 100M elements needs ~120 MB; exact hash set for same would need ~4–8 GB.

---

## 📝 TL;DR

- **Probabilistic data structures** trade small, controlled error for enormous memory savings.
- **Bloom filter:** "Is X in this set?" — no false negatives, configurable false positive rate, fixed bit array. Used in Cassandra, CDNs.
- **Count-Min Sketch:** "How often did X appear?" — slight overcount only. Used for trending topics, rate limiting.
- **HyperLogLog:** "How many distinct elements?" — ±2% error using only 12 KB. Used in Redis, BigQuery's APPROX_COUNT_DISTINCT.
- The common thread: hash multiple times, summarize into a fixed-size structure, accept bounded error.

---

## 🧪 Test Yourself

1. A Bloom filter has m=1000 bits, k=3 hash functions, and has had n=200 elements inserted. Qualitatively, what is the approximate false positive rate? Is it high or low? What would you change to lower it?
2. Cassandra uses Bloom filters on each SSTable. Explain what problem they solve and why false positives are acceptable here but false negatives are not.
3. Instagram stores a HyperLogLog per post to count unique viewers. A post gets 10 million views (with some repeat viewers). The HLL returns 7.3 million unique viewers. Is this a reasonable result? Why can't they just use a hash set?
4. You want to find the top-10 most frequent search terms out of 1 billion queries per day. Describe a solution using Count-Min Sketch + a heap.
5. A Bloom filter is "full" (most bits are 1). What is the false positive rate approaching and what should you do?
6. Can you merge two HyperLogLog registers from two different server nodes to get the total unique users across both? How? What does this enable architecturally?

---

## 📚 Further Reading

- [Bloom Filters by Example](https://llimllib.github.io/bloomfilter-tutorial/) — Interactive visual tutorial
- [HyperLogLog: The Analysis of a Near-Optimal Cardinality Estimation Algorithm](http://algo.inria.fr/flajolet/Publications/FlFuGaMe07.pdf) — Original paper by Flajolet et al.
- [Count-Min Sketch](https://people.cs.umass.edu/~mcgregor/711S12/sketches1.pdf) — Original paper by Cormode & Muthukrishnan
- [Redis HyperLogLog](https://redis.io/commands/pfadd/) — Production documentation
- [Cassandra Bloom Filters](https://cassandra.apache.org/doc/latest/cassandra/managing/operating/bloom_filters.html) — How Cassandra tunes FP rates per table
- Bonus: [19 — Distributed Message Queue](../../Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md) · [20 — Ad Click Aggregator](../../Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [Recommendation & ML Systems](../05-Recommendation-and-ML-Systems/README.md) · 🏠 [Level 7 — Big Data & Specialized Systems](../README.md) · ➡️ **Next:** [Geospatial Indexing](../07-Geospatial-Indexing/README.md)

🧩 **See it applied in:** [05 · Web Crawler](../../Bonus-Real-World-Architectures/05-Web-Crawler/README.md) · [23 · Distributed Counter & Analytics](../../Bonus-Real-World-Architectures/23-Distributed-Counter-Analytics/README.md) · [45 · Real-Time Fraud Detection System (Stripe Radar)](../../Bonus-Real-World-Architectures/45-Fraud-Detection-System/README.md) · [06 · Twitter/X News Feed](../../Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md) · [10 · Typeahead / Autocomplete](../../Bonus-Real-World-Architectures/10-Typeahead-Autocomplete/README.md) · [25 · Live Streaming (Twitch / YouTube Live)](../../Bonus-Real-World-Architectures/25-Live-Streaming/README.md) · [27 · Distributed Key-Value Store](../../Bonus-Real-World-Architectures/27-Key-Value-Store/README.md) · [35 · Gaming Leaderboard](../../Bonus-Real-World-Architectures/35-Gaming-Leaderboard/README.md)

<!-- nav:end -->
