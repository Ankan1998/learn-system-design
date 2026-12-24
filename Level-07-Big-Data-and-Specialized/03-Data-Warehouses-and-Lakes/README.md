# Data Warehouses & Lakes

> A **data warehouse** is an analytical store optimized for complex read queries over large datasets; a **data lake** is a raw, schema-on-read repository of any data format — together they form the analytics backbone of modern organizations.

---

**Level:** 7 · **Topic:** 3 of 9 · **Prerequisites:** [01 — Batch Processing](../01-Batch-Processing/README.md) · [Level 2 — Data Layer](../../Level-02-Data-Layer/README.md)

---

## 🎯 The Problem

Your operational database (PostgreSQL, MySQL) is excellent at handling thousands of transactions per second — orders, logins, payments. But when your CFO asks "show me revenue by product category, broken down by country, for every day in 2023, compared to 2022" — that query touches **billions of rows**, requires multiple table joins, and would bring your production database to its knees.

You need a separate system designed from the ground up for analytical queries. One that can:
- Scan billions of rows efficiently
- Handle ad-hoc SQL from 500 analysts simultaneously
- Join 50+ tables without dying
- Return results in seconds, not hours

---

## 🌍 Real-World Analogy

Your **operational database** is a convenience store: organized for quick, frequent transactions — grab a coffee, pay, done. Optimized for many small interactions.

A **data warehouse** is a wholesale warehouse like Costco: not designed for individual shoppers, but for bulk operations — loading pallets, scanning entire aisles, analyzing inventory patterns. You don't pop in for a single item; you come with a forklift.

A **data lake** is the warehouse's raw receiving dock: everything arrives — packaged, unpacked, labeled, unlabeled. It's all stored as-is. You figure out structure when you actually need it.

---

## 🧠 Core Idea

The fundamental insight is: **OLTP and OLAP have opposite access patterns**.

| | OLTP | OLAP |
|--|------|------|
| **Queries** | Look up 1 row by primary key | Aggregate millions of rows |
| **Rows touched** | 1–10 per query | Millions–billions |
| **Operations** | INSERT/UPDATE heavy | SELECT heavy |
| **Users** | Application code | Analysts, BI tools |
| **Data freshness** | Real-time | Hours to days |
| **Schema changes** | Frequent | Infrequent |
| **Optimization** | Row-based storage | Columnar storage |

This difference in access patterns drives fundamentally different storage layouts.

---

## 📊 How It Works

### Row Storage vs. Columnar Storage

```mermaid
flowchart TD
    subgraph ROW["Row-Oriented Storage (PostgreSQL, MySQL)"]
        direction LR
        RB1["Block 1<br/>user_id=1, name='Alice', age=30, country='US', revenue=500<br/>user_id=2, name='Bob', age=25, country='UK', revenue=300<br/>user_id=3, name='Carol', age=35, country='US', revenue=800"]
    end

    subgraph COL["Columnar Storage (BigQuery, Parquet)"]
        direction LR
        CB1["user_id column<br/>[1, 2, 3, ...]"]
        CB2["name column<br/>['Alice', 'Bob', 'Carol', ...]"]
        CB3["age column<br/>[30, 25, 35, ...]"]
        CB4["country column<br/>['US', 'UK', 'US', ...]"]
        CB5["revenue column<br/>[500, 300, 800, ...]"]
    end

    QUERY["SELECT country, SUM(revenue)<br/>FROM orders<br/>GROUP BY country"]

    ROW -->|"must read ALL columns<br/>even unused ones"| QUERY
    COL -->|"reads ONLY country + revenue<br/>cols → 60% less I/O"| QUERY

    style ROW fill:#fce8f3,color:#000
    style COL fill:#e8f8f0,color:#000
    style QUERY fill:#dce8fb,color:#000
```

**Caption:** For the query `SELECT country, SUM(revenue)`, row storage reads every column in every row — including `name` and `age` which are useless. Columnar storage reads only the two needed columns. For a 100-column table with a 2-column query, that's a 98% I/O reduction.

**Additional columnar advantages:**
- **Better compression:** `country` column contains `['US','UK','US','US','UK',...]` — highly repetitive, compresses 10–50×
- **SIMD vectorization:** CPUs can apply `SUM()` to a contiguous array of integers far faster than scattered row data

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Rows or Columns on Disk?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-07-Big-Data-and-Specialized/03-Data-Warehouses-and-Lakes/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Stored row by row.** A small table with three rows and five columns: user_id, name, age, country, revenue. On disk, all values of a row lie next to each other.

1. **Revenue per country?** For this question the engine needs only two of the five columns: country and revenue.
2. **Row 1 comes from the disk.** The whole row comes along, also the user_id, the name and the age. Two of the five values were needed.
3. **The same for rows 2 and 3.** Every row brings three values that nobody asked for. With billions of rows, this is most of the work.
4. **The answer.** The answer is correct, but 9 of the 15 values were read for nothing. That is 60%.

*The real table has 100 columns, and the question still needs two. What does row storage read then?* All 100 columns of every row, so 98% of the reading is useless. An index on country does not help much either, because the question needs every row. The wider the table, the worse it gets.

**Stored by column.** A small table with three rows and five columns, 15 values in all. On disk, all values of one column lie together, and each column can be read on its own.

1. **Revenue per country?** The analyst wants the revenue of each country. The engine needs the columns country and revenue.
2. **Only two columns are read.** The engine opens two columns and never touches the other three. It reads 6 values, not 15: that is 60% less.
3. **Match them by position.** First country, first revenue: US, 500. Second: UK, 300. Third: US, 800. The order in the columns replaces the row.
4. **The same answer.** The result is the same as with row storage, for much less reading.

*Besides leaving columns out, what else gets better when equal things lie together?* Compression. A country column repeats a few short values again and again, so it shrinks 10 to 50 times. And the processor can add up a long list of numbers much faster than numbers that are scattered between names.

**Save one new row.** A shop saves a new row: 4, Dan, 28, US, 200. The query engine writes it once into row storage and once into column storage. How many places on disk does each one need?

1. **Into row storage.** The five values of the new row are written next to each other. That is one place on disk.
2. **Into column storage.** Now the row is taken apart, and each value goes to its own column. One small row costs five writes.
3. **Better: many rows at once.** A warehouse collects rows and loads them together. 1,000 rows then also need five places, with 1,000 values each.

*Why do most companies run both, a database with rows and a warehouse with columns?* The shop saves and reads single orders all day, and there a row in one place wins. Analysts read few columns of very many rows, and there columns win. The price of the second system is that its data is often hours old, because it is loaded in batches.

</details>

<!-- flow:end -->

### The Full Analytics Pipeline

```mermaid
flowchart LR
    subgraph SOURCES["Source Systems (OLTP)"]
        DB1[("PostgreSQL<br/>(orders)")]
        DB2[("MySQL<br/>(users)")]
        DB3[("MongoDB<br/>(events)")]
        API["3rd Party APIs<br/>(Salesforce, Stripe)"]
    end

    subgraph ETL["ETL / ELT Pipeline"]
        INGEST["Ingestion<br/>(Fivetran, Airbyte,<br/>custom Spark)"]
        TRANSFORM["Transform<br/>(dbt, Spark SQL)"]
    end

    subgraph STORAGE["Analytical Storage"]
        LAKE[("Data Lake<br/>(S3 / GCS)<br/>Parquet / ORC / Avro<br/>Raw + cleaned zones")]
        DW[("Data Warehouse<br/>(Snowflake / BigQuery<br/>/ Redshift)<br/>Columnar, indexed")]
        LH[("Lakehouse<br/>(Delta Lake / Iceberg)<br/>ACID on S3")]
    end

    subgraph CONSUME["Consumption"]
        BI["BI Tools<br/>(Tableau, Looker,<br/>Power BI)"]
        DS["Data Science<br/>(Python notebooks)"]
        ML["ML Training<br/>(feature engineering)"]
    end

    DB1 & DB2 & DB3 & API --> INGEST
    INGEST --> LAKE
    LAKE --> TRANSFORM
    TRANSFORM -->|"option A"| DW
    TRANSFORM -->|"option B"| LH
    DW & LH --> BI & DS & ML

    style SOURCES fill:#dce8fb,color:#000
    style ETL fill:#fef3dc,color:#000
    style STORAGE fill:#e8f8f0,color:#000
    style CONSUME fill:#fce8f3,color:#000
```

**Caption:** Source systems feed into a data lake (raw storage). Transformations produce clean, modeled data in the warehouse or the lakehouse. The two are alternatives: pick one, and BI tools and data scientists query that one.

### Dimensional Modeling: Star Schema

Most data warehouses are organized around the **star schema** — a central **fact table** surrounded by **dimension tables**.

```mermaid
flowchart TD
    FACT["⭐ Fact Table: orders<br/>order_id PK<br/>user_id FK<br/>product_id FK<br/>store_id FK<br/>date_id FK<br/>quantity<br/>revenue<br/>discount_amount"]

    DIM_USER["Dim: users<br/>user_id PK<br/>name<br/>email<br/>country<br/>segment"]
    DIM_PROD["Dim: products<br/>product_id PK<br/>name<br/>category<br/>brand<br/>price_tier"]
    DIM_STORE["Dim: stores<br/>store_id PK<br/>city<br/>country<br/>region"]
    DIM_DATE["Dim: date<br/>date_id PK<br/>date<br/>year<br/>quarter<br/>month<br/>day_of_week<br/>is_holiday"]

    FACT --> DIM_USER
    FACT --> DIM_PROD
    FACT --> DIM_STORE
    FACT --> DIM_DATE

    style FACT fill:#fef3dc,color:#000
    style DIM_USER fill:#dce8fb,color:#000
    style DIM_PROD fill:#dce8fb,color:#000
    style DIM_STORE fill:#dce8fb,color:#000
    style DIM_DATE fill:#dce8fb,color:#000
```

**Caption:** Analysts write queries like `JOIN orders ON date WHERE year=2024 GROUP BY category`. The fact table stores numeric measures (revenue, quantity); dimension tables store descriptive attributes. This schema is optimized for ad-hoc slicing and dicing.

---

## 🔧 Types / Variations / Strategies

### Data Warehouse vs. Data Lake vs. Lakehouse

| | Data Warehouse | Data Lake | Lakehouse |
|--|---------------|-----------|-----------|
| **Storage** | Proprietary (Snowflake, Redshift) | [Object store](../../Level-02-Data-Layer/09-Object-Storage/README.md) (S3, GCS) | Object store (S3) |
| **Schema** | Schema-on-write (defined upfront) | Schema-on-read (flexible) | Schema-on-write (enforced at write) |
| **Format** | Proprietary columnar | Parquet, ORC, Avro, JSON | Open: Delta Lake, Apache Iceberg |
| **ACID** | Yes | No | Yes |
| **Cost** | Expensive (compute bundled) | Cheap storage | Cheap storage + separate compute |
| **Query Speed** | Fast | Slow (no index, no stats) | Fast (metadata + Z-ordering) |
| **Best For** | BI dashboards, SQL analysts | ML training data, raw archive | Both use cases unified |

### Major Platforms

| Product | Type | Key Differentiator |
|---------|------|-------------------|
| **Snowflake** | DW | Separate storage/compute; instant elasticity; any cloud |
| **BigQuery** | DW | [Serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md); pay-per-query; built-in ML; Google-scale |
| **Amazon Redshift** | DW | AWS-native; RA3 nodes decouple compute/storage |
| **Databricks / Delta Lake** | Lakehouse | Apache Spark + ACID on S3; open source |
| **Apache Iceberg** | Lakehouse format | Open table format; time travel; any engine |
| **Apache Parquet** | File format | Open columnar format; works with any tool |

### Open File Formats

| Format | Type | Strengths | Weaknesses |
|--------|------|-----------|------------|
| **Parquet** | Columnar | Best compression, universal support | No ACID |
| **ORC** | Columnar | Hive-optimized, good for Spark | Less universal |
| **Delta Lake** | Columnar + ACID | ACID, time travel, schema enforcement | Databricks ecosystem |
| **Apache Iceberg** | Columnar + ACID | Open standard, multi-engine, hidden partitioning | Newer, less tooling |
| **Avro** | Row-based | Schema evolution, good for Kafka serialization | Poor for analytics |

---

## 🏢 Real-World Examples

### Airbnb — Data Warehouse at Scale
Airbnb migrated from a single-node Hive cluster to a distributed data warehouse serving 1,000+ analysts. Their **Minerva** framework enforces a single source of truth for metrics — `bookings`, `revenue`, `host_satisfaction_score` — defined once in code (using dbt-like transformations) and reused everywhere. This eliminated metric inconsistency across dashboards.

### Netflix — Trino + S3 Lakehouse
Netflix processes **700 billion events per day**. Raw events land in S3 (Parquet, organized as Apache Iceberg tables, a format Netflix created). Trino (Presto) serves ad-hoc SQL over those tables for 2,000+ internal users. Critical metrics (A/B test results, content performance) are computed via Spark on the S3 lake. The two-tier approach gives them both cheap storage and fast SQL.

### Snowflake — The "Multi-Cluster Shared Data" Architecture
Snowflake's key innovation: storage (S3) and compute (virtual warehouses) are completely separate. You can spin up 100 concurrent SQL query engines against the same data without them contending. Shopify runs 300+ virtual warehouses against a single Snowflake storage layer — different teams get isolated compute at different sizes (S, M, L) without sharing resources.

---

## ⚖️ Trade-offs

| Pro | Con |
|-----|-----|
| Columnar storage → 10–100× faster analytics queries | Not suited for OLTP (slow row-level inserts/updates) |
| Separation of storage/compute (Snowflake, BigQuery) → elastic cost | Data latency: warehouse data is typically 1–24 hours behind production |
| SQL interface accessible to non-engineers | Schema changes require re-modeling and ETL updates |
| Handles petabyte-scale queries (BigQuery: no index needed) | Expensive at scale; BigQuery charges per TB scanned |
| Data lake: cheap raw storage for all data | Data lake without governance = "data swamp" |
| Lakehouse: best of both worlds | Lakehouse is newer, tooling still maturing |

---

## ✅ When to Use / ❌ When NOT to Use

**Use a data warehouse when:**
- Analysts need fast SQL over historical data
- You're building dashboards and BI reports
- Data arrives in well-understood, structured formats
- ACID transactions and data quality matter

**Use a data lake when:**
- You need to store raw, semi-structured, or unstructured data (logs, JSON, images)
- Data consumers are data scientists, not SQL analysts
- You need cheap long-term archival
- Schema is uncertain — you'll define it when you query

**Use a lakehouse when:**
- You need both SQL analytics (BI) and ML training (Python) over the same data
- You want ACID on cheap object storage
- You're starting fresh and can use Iceberg or Delta Lake from day one

**Do NOT use any of these for:**
- Your production transactional workload (use PostgreSQL, MySQL, DynamoDB)
- Sub-second query responses for end users (use Elasticsearch, Redis)
- Streaming/real-time analytics (use Flink + Kafka — see [Topic 02](../02-Stream-Processing/README.md))

---

## ⚠️ Common Pitfalls

1. **Querying the OLTP database for analytics.** Joining 5 tables across 100M rows on your production Postgres → killing user-facing latency. Always build a separate analytics system.
2. **The data swamp.** Dumping everything into S3 with no [schema registry](../../Level-03-Communication/09-Data-Serialization-and-Schema-Evolution/README.md), no naming conventions, no ownership — nobody knows what's there or if it's correct. Fix: data catalog (AWS Glue, Apache Atlas) + column-level metadata.
3. **Ignoring data freshness SLAs.** Analysts think data is real-time but ETL runs once daily. Document and display data freshness on every dashboard.
4. **Star schema anti-patterns.** Copying every dimension attribute into the fact table → a much bigger table, and one renamed product means rewriting many fact rows. Columnar storage skips columns that a query does not need, but it does not solve this. Keep fact tables narrow.
5. **Cost shock in BigQuery.** A poorly written query that scans 100 TB accidentally costs ~$625 (at $6.25/TB on-demand). Fix: partition pruning, column selection, query cost estimates before running.
6. **Not partitioning the data lake.** Querying 5 years of Parquet files without `WHERE year=2024` causes a full scan of petabytes. Always partition by time + key fields.

---

## 🎤 Interview Tips

- **"Why not just use Postgres for analytics?"** Row storage → must read all columns even for `SELECT country, SUM(revenue)`. Index lookups work for OLTP (1 row), not OLAP (millions of rows). Columnar storage + compression makes analytics 10–100× faster.
- **"Explain columnar storage."** Data stored column-by-column, not row-by-row. Query only reads the columns it needs. Same-type data compresses much better. Enables SIMD vectorized operations.
- **"What's a star schema?"** Fact table (metrics: revenue, quantity) surrounded by dimension tables (who: user, what: product, when: date, where: location). Optimized for GROUP BY / aggregation queries.
- **"Data lake vs. data warehouse vs. lakehouse?"** Lake: raw, cheap, schema-on-read. Warehouse: structured, fast SQL, schema-on-write. Lakehouse: ACID + open formats on object storage — combines both.
- **Real numbers:** BigQuery scans ~1 TB/s; Snowflake can scale to 1,000s of concurrent queries; Parquet achieves 10:1 compression on typical analytical data.

---

## 📝 TL;DR

- **OLTP** is for transactions (row storage, many small writes); **OLAP** is for analytics (columnar storage, few large scans).
- **Columnar storage** reads only needed columns → 10–100× less I/O → faster queries + better compression.
- **Data warehouse** (Snowflake, BigQuery, Redshift): structured, SQL, fast, schema-on-write.
- **Data lake** (S3 + Parquet): cheap raw storage, schema-on-read, ML-friendly.
- **Lakehouse** (Delta/Iceberg): ACID transactions + columnar on object storage — best of both.
- **Star schema**: narrow fact table (metrics) + wide dimension tables (attributes) = optimal for GROUP BY analytics.

---

## 🧪 Test Yourself

1. Your analytics query is `SELECT country, SUM(revenue) FROM orders GROUP BY country`. Explain why columnar storage is dramatically faster than row storage for this query.
2. What's the difference between a data lake and a data warehouse? When would you choose each?
3. You're designing a data model for an e-commerce warehouse. Identify the fact table and at least 3 dimension tables. What columns go in each?
4. A data scientist complains the data lake is a "data swamp." What organizational and technical steps would you take to fix it?
5. Snowflake separates compute and storage. What concrete benefit does this give a company with 300 analysts?
6. What is "schema-on-read" vs. "schema-on-write"? Which does a data lake use and why is that useful for raw data?

---

## 📚 Further Reading

- [The Data Warehouse Toolkit](https://www.kimballgroup.com/data-warehouse-business-intelligence-resources/books/data-warehouse-dw-toolkit/) — Ralph Kimball; the bible of dimensional modeling
- [Designing Data-Intensive Applications](https://dataintensive.net/) — Chapter 3 (Storage Engines) and Chapter 10
- [Delta Lake Documentation](https://docs.delta.io/) — ACID on S3
- [Apache Iceberg Documentation](https://iceberg.apache.org/docs/latest/) — Open lakehouse table format
- [BigQuery Under the Hood](https://cloud.google.com/blog/products/bigquery/in-memory-query-execution-in-google-bigquery) — Dremel paper

---

<!-- nav:start -->

⬅️ **Previous:** [Stream Processing](../02-Stream-Processing/README.md) · 🏠 [Level 7 — Big Data & Specialized Systems](../README.md) · ➡️ **Next:** [Search Systems](../04-Search-Systems/README.md)

🧩 **See it applied in:** [40 · A/B Testing (Experimentation) Platform](../../Bonus-Real-World-Architectures/40-Experimentation-Platform/README.md)

<!-- nav:end -->
