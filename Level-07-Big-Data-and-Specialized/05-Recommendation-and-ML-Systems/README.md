# Recommendation & ML Systems

> A **recommendation system** predicts what a user will find relevant — content, products, people — by learning patterns from historical behavior; modern systems use a **two-stage architecture** (fast candidate generation → precise ranking) to serve personalized results at scale.

---

**Level:** 7 · **Topic:** 5 of 9 · **Prerequisites:** [04 — Search Systems](../04-Search-Systems/README.md) · [01 — Batch Processing](../01-Batch-Processing/README.md) · [02 — Stream Processing](../02-Stream-Processing/README.md)

---

## 🎯 The Problem

Netflix has 300 million subscribers and 15,000+ titles. When Alice logs in on Monday morning, she should see the 20 most relevant titles *for her, right now* — not just popular titles, and not just what she's watched before.

The brute-force approach — score all 15,000 titles against Alice's preferences using a complex ML model — takes about 0.5 ms per title × 15,000 = 7.5 seconds. That's for a single page view, and not an acceptable homepage load time.

You need a system that can:
- Reduce 15,000 → ~200 candidates in milliseconds (retrieval)
- Precisely rank those 200 using rich features in < 100 ms (ranking)
- Retrain models continuously as user preferences shift
- Handle 300 million users

---

## 🌍 Real-World Analogy

Think of a high-end bookstore with a personal shopper service.

**Candidate generation** = the shopper goes to the back warehouse and quickly pulls 50 books you *might* like based on a rough profile: "she likes mysteries and reads fast."

**Ranking** = the shopper then carefully examines those 50 books — checking your exact reading history, the time of day, what you bought last week, current bestsellers — and arranges the top 10 on the display table.

You only see the final 10, but behind the scenes were two completely different processes with very different time budgets.

---

## 🧠 Core Idea

Modern recommendation at scale requires three architectural shifts:

1. **Two stages, not one.** Cheap retrieval over billions → expensive ranking over hundreds. Each stage uses different models with different latency budgets.
2. **Embeddings as a universal language.** Users, items, and contexts all get compressed into vectors in a shared mathematical space. Similarity = relevance.
3. **Offline training, online serving.** Models train on yesterday's data (batch), but serve predictions today (milliseconds). Feature stores bridge the gap.

---

## 📊 How It Works

### Recommendation Approaches

**Collaborative Filtering (CF):** "Users like you also liked..."
- Find users with similar taste (user-based CF)
- Or find items that co-occur in similar users' histories (item-based CF)
- Matrix factorization: decompose the user×item rating matrix into lower-dimensional embeddings

**Content-Based Filtering:** "Because you liked X, here's more like X"
- Use item features (genre, director, runtime) to find similar items
- Does not need other users' data → solves cold start for new items

**Hybrid (Production Standard):** Combine both, plus contextual signals (time, device, location, trending).

### The Two-Stage Recommender Architecture

```mermaid
flowchart TD
    USER["User Request<br/>(user_id: alice, context: mobile, 8 AM)"]

    subgraph STAGE1["Stage 1 — Candidate Generation (milliseconds, recall focus)"]
        direction LR
        CG1["Collaborative Filtering<br/>(matrix factorization)<br/>ANN lookup: alice's embedding<br/>→ 100 nearest-neighbor items"]
        CG2["Content-Based<br/>(item embeddings)<br/>Items similar to last 5 watched<br/>→ 80 items"]
        CG3["Trending / Editorial<br/>(pre-computed daily)<br/>→ 50 items"]
        MERGE["Merge + Deduplicate<br/>≈ 200 candidates<br/>(from 15,000 corpus)"]
        CG1 & CG2 & CG3 --> MERGE
    end

    subgraph STAGE2["Stage 2 — Ranking (< 100 ms, precision focus)"]
        direction LR
        FEATS["Feature Assembly<br/>(from Feature Store<br/>and the request)<br/>- User: age, country, watch history<br/>- Item: genre, length, avg rating<br/>- Context: time of day, device<br/>- Cross: user×item affinity score"]
        MODEL["Ranking Model<br/>(deep neural network)<br/>Scores each of 200 candidates<br/>Outputs P(watch > 30 min)"]
        RERANK["Business Rules<br/>(diversity, freshness,<br/>promotion caps)"]
        FEATS --> MODEL --> RERANK
    end

    RESULT["Top 20 Recommendations<br/>Displayed to Alice"]

    USER --> STAGE1
    STAGE1 --> STAGE2
    STAGE2 --> RESULT

    style USER fill:#dce8fb,color:#000
    style STAGE1 fill:#fef3dc,color:#000
    style STAGE2 fill:#fce8f3,color:#000
    style RESULT fill:#e8f8f0,color:#000
```

**Caption:** Stage 1 is about recall — get relevant candidates cheaply. Multiple retrieval sources run in parallel. Stage 2 is about precision — rank those candidates using expensive features and a deep model. The 15,000→200→20 funnel makes the whole thing feasible in under 200 ms.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: 15,000 Titles, 20 Places

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-07-Big-Data-and-Specialized/05-Recommendation-and-ML-Systems/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Alice opens the app.** 15,000 titles are available, and Alice’s home page has room for 20. The page should be there in under 200 milliseconds.

1. **Three quick searches.** The page service asks three sources at the same time. Each one has a quick way to find titles that may fit.
2. **The candidates arrive.** The sources suggest 100, 80 and 50 titles, 230 in all. The other thousands are out, and nobody looked at them closely.
3. **Remove duplicates.** A title that is trending may also be one that similar users liked. Each title is kept once, and about 200 remain.
4. **Look up the facts.** The ranking model needs facts, called features, such as Alice’s watch history or the genre of a title. They lie ready in the feature store.
5. **Score each candidate.** For each of the 200, the model estimates how likely Alice is to watch it for more than 30 minutes.
6. **Twenty reach the page.** A few rules make sure that the page is not 20 times the same genre. Then Alice sees her 20 titles.

*Why do the three sources not pick the final 20 themselves?* They are fast because they look only roughly. They do not look at the time of day or the device, for example. Their job is to miss nothing good, so a few bad suggestions do not matter. Sorting them out is the job of the second stage.

**Score everything.** A precise ranking model could score all 15,000 titles and pick the best 20. It needs about 0.5 milliseconds per title, and Alice is waiting for her page.

1. **Everything goes to the model.** There is no first stage in this design. The model gets the whole catalog for one single page.
2. **Alice waits.** The scores take 7.5 seconds. The page should have been there after 0.2 seconds.
3. **Most of it for nothing.** Alice gets good titles, but much too late. And 14,980 scores are thrown away.
4. **The same with 200 titles.** On the next visit, a quick first stage picks 200 candidates. Scoring them takes 0.1 seconds, 75 times less.

*What does the design with two stages give up for its speed?* A perfect choice. If the first stage misses a title, the ranking model never sees it, however good it would have been. This is accepted, because the page needs 20 good titles and not the 20 best ones that exist.

**A brand-new user.** Bob signed up a minute ago and has never watched anything. The page service asks three sources for titles, as it does for every user.

1. **Bob opens the app.** Everything starts as usual. Only this time there is no watch history to work with.
2. **Two sources have nothing.** Without a history there are no similar users and no last titles. Only the trending list is the same for everyone.
3. **Popular titles for now.** Bob gets a page with popular titles. It is not personal, but it is much better than an empty one.
4. **Ask Bob.** The app shows a few titles and asks Bob to pick the ones he likes. He picks three crime series.
5. **The next page is his.** Now one more source can work: it finds titles that are similar to his three. Similar users will follow when he has watched more.

*A brand-new title has the same problem as Bob. Which source can suggest it first?* The one that compares titles. It looks at genre, director or description, and these are known before anybody has watched it. Similar users cannot help yet, because nobody has liked the title so far. Both problems are called cold start.

</details>

<!-- flow:end -->

### Embeddings & Vector Similarity (ANN)

An **embedding** is a dense vector representation (e.g., 128 dimensions) learned from behavior:
- Users who watch similar shows get similar embeddings
- Items that are co-watched get similar embeddings
- "Similarity" = cosine similarity or dot product between vectors

**Approximate Nearest Neighbor (ANN):** Finding the 100 closest vectors to Alice's embedding among 15 million items in < 5 ms requires specialized indexes:

| Algorithm | How | Library |
|-----------|-----|---------|
| **HNSW** (Hierarchical Navigable Small World) | Graph-based; navigate a multi-layer graph | `hnswlib`, Elasticsearch `knn`, Weaviate |
| **IVF** (Inverted File Index) | Cluster vectors; search only nearby clusters | `faiss` (Facebook AI) |
| **LSH** (Locality Sensitive Hashing) | Hash similar vectors to same buckets | FALCONN, `faiss` (`IndexLSH`) |

Trade-off: ANN is not exact — it may miss 1-5% of the true nearest neighbors. Acceptable for recommendations (top-100 candidates don't need to be perfectly optimal).

### Feature Stores

Features used at serving time (online) must also be available at training time (offline). Without a feature store, teams recompute features differently in training vs. serving → **training-serving skew** (the #1 cause of production ML failures).

```mermaid
flowchart LR
    subgraph OFFLINE["Offline (Batch)"]
        RAW["Raw Events<br/>(clicks, watches, ratings)"] --> SPARK["Spark Feature<br/>Pipeline"]
        SPARK --> HIST["Historical Feature<br/>Store<br/>(S3 / BigQuery)"]
    end

    subgraph ONLINE["Online (Real-Time)"]
        STREAM["Live Events<br/>(Kafka)"] --> FLINK["Flink Feature<br/>Pipeline"]
        FLINK --> CACHE["Online Feature<br/>Store<br/>(Redis / DynamoDB)"]
    end

    subgraph TRAINING["Model Training"]
        HIST --> JOIN["Point-in-Time<br/>Correct Join"] --> TRAIN["Model Training<br/>(daily Spark job)"] --> REGISTRY["Model Registry<br/>(MLflow)"]
    end

    subgraph SERVING["Online Serving"]
        CACHE --> RANK["Ranking Model<br/>(loaded from Registry)"] --> RESP["Response"]
    end

    HIST -->|"regular load of<br/>long-term features"| CACHE

    style OFFLINE fill:#dce8fb,color:#000
    style ONLINE fill:#fef3dc,color:#000
    style TRAINING fill:#e8f8f0,color:#000
    style SERVING fill:#fce8f3,color:#000
```

**Caption:** The feature store is the bridge. Offline features (historical averages, long-term preferences) are computed in batch and stored in S3. Online features (last 5 clicks, current session) are computed in Flink and served from Redis. A regular job also loads the latest long-term features into Redis, so the ranking model finds everything in one place. Training reads the offline store; serving reads the online store — both use the same pipeline definitions.

---

## 🔧 Types / Variations / Strategies

### Recommendation Approach Comparison

| Approach | Data Needed | Cold Start Problem | Accuracy | Scalability |
|----------|-------------|-------------------|----------|-------------|
| **User-Based CF** | User-item ratings matrix | New users have no history | High for active users | Poor (O(users²) similarity) |
| **Item-Based CF** | User-item ratings matrix | New items have no history | High, stable | Good (item space < user space) |
| **Matrix Factorization (MF)** | Ratings/interactions | Both cold start issues | Very high | Excellent (offline training) |
| **Content-Based** | Item features | No new-item problem | Medium | Good |
| **Two-Tower Neural** | Interactions + features | Mitigated by features | Very high | Excellent (offline embedding) |
| **Hybrid** | All of the above | Partially mitigated | Best | Excellent |

### The ML System Lifecycle

```mermaid
flowchart LR
    DATA["Data Collection<br/>(logs, clicks, ratings)"] --> PREP["Data Prep<br/>(label, split train/val/test)"] --> TRAIN["Model Training<br/>(Spark, PyTorch, TF)"] --> EVAL["Offline Evaluation<br/>(NDCG, Precision@K)"]
    EVAL -->|"passes threshold"| DEPLOY["Model Deployment<br/>(shadow → canary → 100%)"]
    DEPLOY --> SERVE["Online Serving<br/>(model server, feature store)"]
    SERVE --> MONITOR["Monitoring<br/>(prediction drift, CTR, coverage)"]
    MONITOR -->|"model decay detected"| DATA

    style DATA fill:#dce8fb,color:#000
    style PREP fill:#fef3dc,color:#000
    style TRAIN fill:#e8f8f0,color:#000
    style EVAL fill:#fce8f3,color:#000
    style DEPLOY fill:#fef3dc,color:#000
    style SERVE fill:#dce8fb,color:#000
    style MONITOR fill:#fce8f3,color:#000
```

*Caption: The lifecycle is a loop, not a line: monitoring detects model decay and feeds back into data collection, and deployment moves through shadow and canary stages first.*

### Handling the Cold Start Problem

| Scenario | Problem | Solutions |
|----------|---------|-----------|
| **New user** | No interaction history | Ask onboarding questions; use demographic-based defaults; promote popular items |
| **New item** | No co-occurrence data | Use item content features (genre, description embeddings); cross-encoder similarity to existing items |
| **New platform** | No data at all | Bootstrap with editorial picks; grow interaction data quickly |

---

## 🏢 Real-World Examples

### Netflix — Personalized Everything
Netflix's recommendation system is responsible for **80% of content watched** (vs. 20% from search). Their architecture uses a two-stage system: embedding models generate candidates (retrieved from an approximate-nearest-neighbor index), then a deep neural network ranks them using 100+ features. Key insight: they optimize for *long-term engagement* (did the user enjoy the title?), not just clicks. A/B testing is central — every model change is tested on a segment before full rollout.

### YouTube — Watch Next at 2 Billion Users
YouTube's recommendation paper (2016, "Deep Neural Networks for YouTube Recommendations") described the two-stage architecture that became the industry blueprint. **Candidate generation:** a deep network turns a user's watch and search history into a user embedding, and nearest-neighbor search against video embeddings retrieves a few hundred candidates from millions of videos (the direct ancestor of today's two-tower models). **Ranking:** a deep network with 1 billion+ parameters scores those 200 using watch time, likes, comments, and engagement history. They explicitly optimize for *watch time*, not just click-through rate, to reduce clickbait.

### Spotify — Discover Weekly
Spotify computes Discover Weekly for 600M+ users every Monday using collaborative filtering on implicit feedback (streams, saves, playlist adds). They run a massive batch job to decompose the 600M × 100M user-track matrix using implicit-feedback matrix factorization (ALS). The resulting 128-dimensional user/track embeddings power both Discover Weekly and "Because You Listened To..." recommendations. They also use audio embeddings (spectral features from raw audio) for new tracks with no history — solving the new-item cold start.

### TikTok — Interest Graph Over Social Graph
Unlike Instagram (social graph: follow people you know), TikTok optimizes purely for engagement on each video — even from creators you've never heard of. Their recommendation models rapidly converge on user preferences (within ~10 videos of a new session) using strong real-time signals (watch completion rate, replays, shares). Each video gets a fresh score per user per session — no long-term stale preferences.

### Amazon — "Customers Who Bought This Also Bought"
Amazon pioneered item-based collaborative filtering in 1998. Their key innovation: instead of user-user similarity (expensive: O(users²)), compute item-item similarity offline (items co-purchased together). At query time for any product, retrieve precomputed similar items from a lookup table — O(1). Simple, scalable, and still used 25 years later.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Dramatically increases engagement (Netflix: 80% of watches) | Training-serving skew is the #1 source of bugs — hard to detect |
| Two-stage approach makes billion-scale feasible | Cold start problem for new users/items |
| Embeddings enable fast ANN retrieval | ANN is approximate — may miss truly relevant items |
| Feature stores ensure consistent features across training/serving | Feature stores are complex to build and maintain |
| Online/offline split allows expensive models to run offline | Model staleness — user preferences shift faster than daily retraining |
| A/B testing enables safe model improvements | Feedback loop / filter bubble: over-recommending narrow niches |

---

## ✅ When to Use / ❌ When NOT to Use

**Use a recommendation system when:**
- Your catalog is large enough that users can't browse everything
- You have behavioral data (clicks, watches, purchases, ratings)
- Personalization measurably increases engagement or revenue
- You have the engineering resources to build and maintain ML pipelines

**Do NOT over-engineer recommenders when:**
- You have < 10,000 items — a simple popularity list is often fine
- You have < 100,000 users — you don't have enough signal for CF
- You lack behavioral data — content-based is limited without interactions
- Explainability is required (regulated industries) — deep neural networks are black boxes

**Simpler approaches that work surprisingly well:**
- "Most popular in your category" (zero ML required)
- "Recently released + high rating" (simple heuristic)
- User-specified preferences (ask users what they like)

---

## ⚠️ Common Pitfalls

1. **Training-serving skew.** Feature computed differently at training time vs. serving time → model sees different data distributions. Fix: use a feature store to guarantee identical feature computation for both.
2. **Optimizing the wrong metric.** Optimizing for CTR → clickbait. Optimizing for watch time alone → users watch passively. Fix: define the right north star metric (long-term satisfaction, retention) even if harder to measure.
3. **Feedback loops / filter bubbles.** Recommending only what users already like → reinforces existing tastes → diversity decreases → users churn. Fix: inject diversity constraints, promote exploration items.
4. **Model decay without monitoring.** User preferences shift, new content arrives — a 3-month-old model becomes stale. Fix: track prediction accuracy and engagement metrics daily; auto-alert on drift.
5. **Cold start ignored until too late.** Launching a recommender that shows nothing useful to new users → first impression damage. Fix: design cold start paths before launch.
6. **ANN index not refreshed.** New items added to the catalog after the ANN index was built → invisible to Stage 1. Fix: scheduled index rebuilds + delta updates for near-real-time new items.

---

## 🎤 Interview Tips

- **"Explain collaborative filtering."** User-based: find similar users → recommend what they liked. Item-based: find co-purchased items → recommend those. Matrix factorization: learn latent user/item embeddings, dot-product = predicted rating.
- **"How does the two-stage recommender work?"** Stage 1 (cheap, recall-focused): ANN over embeddings → 200 candidates from millions. Stage 2 (expensive, precision-focused): deep ranking model with 100+ features → top 20.
- **"What is a feature store?"** A system that stores pre-computed features, shared between offline training and online serving, to prevent training-serving skew.
- **"What is the cold start problem?"** New user or new item with no behavioral history → can't compute embeddings. Fix: content-based features, onboarding questions, popularity defaults.
- **"How does Netflix recommend in < 200 ms with 300M users?"** Two-stage: ANN retrieval (< 10 ms) → neural ranking of 200 candidates (< 100 ms). Features pre-computed in feature store — no heavy computation at serve time.
- **Real numbers:** Netflix has estimated that personalization and recommendations save it more than $1 billion a year in retention (Gomez-Uribe & Hunt, 2015); YouTube's 2016 models had about a billion parameters and were trained on hundreds of billions of examples.

---

## 📝 TL;DR

- **Recommenders** use collaborative filtering (user behavior patterns) and content-based filtering (item features), often combined.
- **Embeddings** compress users and items into dense vectors — similarity in embedding space = predicted affinity.
- **ANN** (approximate nearest neighbor) retrieves candidates from billions of items in milliseconds.
- **Two-stage architecture**: Stage 1 (ANN retrieval → 200 candidates) + Stage 2 (deep ranking → top 20). Fast recall then precise precision.
- **Feature stores** prevent training-serving skew — the single biggest source of production ML bugs.
- **Cold start**: new users/items have no history → use content features, onboarding, or popularity defaults.

---

## 🧪 Test Yourself

1. Explain the difference between user-based and item-based collaborative filtering. Which scales better and why?
2. A new movie is added to Netflix. How does the recommendation system handle it before any users have watched it? (cold start problem)
3. Why is a two-stage architecture used instead of scoring all items with the full ranking model?
4. What is training-serving skew? Give a concrete example of how it could happen in a recommendation system.
5. TikTok serves relevant content to brand-new users within 10 videos. How? What signals are they using?
6. Your recommendation system's CTR is improving but user retention is decreasing. What might be happening and how do you fix it?

---

## 📚 Further Reading

- [Deep Neural Networks for YouTube Recommendations](https://research.google/pubs/pub45530/) — The blueprint paper (2016)
- [System Design for Recommendations and Search](https://eugeneyan.com/writing/system-design-for-discovery/) — Eugene Yan's excellent blog post
- [Feature Stores for ML](https://www.featurestore.org/) — Overview of the feature store ecosystem (Feast, Tecton, Hopsworks)
- [How Spotify Uses ML to Create the Future of Personalization](https://engineering.atspotify.com/2021/12/how-spotify-uses-ml-to-create-the-future-of-personalization/) — Blog from Spotify Research
- Related: [04 — Search Systems](../04-Search-Systems/README.md) — ANN search connects both topics

---

<!-- nav:start -->

⬅️ **Previous:** [Search Systems](../04-Search-Systems/README.md) · 🏠 [Level 7 — Big Data & Specialized Systems](../README.md) · ➡️ **Next:** [Probabilistic Data Structures](../06-Probabilistic-Data-Structures/README.md)

🧩 **See it applied in:** [09 · YouTube / Netflix](../../Bonus-Real-World-Architectures/09-YouTube-Netflix-Streaming/README.md) · [45 · Real-Time Fraud Detection System (Stripe Radar)](../../Bonus-Real-World-Architectures/45-Fraud-Detection-System/README.md)

<!-- nav:end -->
