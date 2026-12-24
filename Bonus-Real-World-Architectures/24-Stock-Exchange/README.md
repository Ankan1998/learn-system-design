# Design Stock Exchange

> An ultra-low-latency electronic trading venue that matches buy and sell orders with microsecond precision, deterministic fairness, and zero tolerance for correctness errors.

**Difficulty:** ⭐⭐⭐⭐⭐ · **Builds on:**
[CQRS & Event Sourcing](../../Level-05-Architecture-Patterns/03-CQRS-and-Event-Sourcing/README.md) ·
[Consensus: Paxos & Raft](../../Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/README.md) ·
[Idempotency & Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) ·
[Clocks & Ordering](../../Level-04-Distributed-Systems/06-Clocks-and-Ordering/README.md) ·
[Message Queues](../../Level-03-Communication/04-Message-Queues/README.md)

---

## 1. 🎯 Problem & Scope

A stock exchange is the most demanding correctness-and-latency combination in software engineering:

- Every order must be processed in **strict time-priority** order (price-time priority).
- A matching error — a trade reported but not executed, or executed twice — is a regulatory violation with real financial consequences.
- Latency is a competitive moat: major exchanges (NASDAQ, NYSE, LSE) advertise order-to-acknowledgment times measured in **tens of microseconds**.
- Thousands of market participants (brokers, HFTs, market makers) connect simultaneously and receive real-time **market data feeds**.

We design the core matching engine and supporting systems used by an exchange like **NASDAQ**, **LMAX**, or **Cboe**.

---

## 2. 📋 Requirements

### Functional
- Accept **Limit** orders (buy/sell at a specific price or better) and **Market** orders (execute immediately at best available price).
- Match orders using **price-time priority**: best price first; among equal prices, earlier orders first.
- Publish **execution reports** (fills) back to the submitting participant.
- Broadcast **market data**: Level 1 (best bid/ask), Level 2 (full order book depth), and **trade tape** (last trade price/size).
- Cancel / modify outstanding orders.
- Support **order types**: limit, market, stop, iceberg (hidden quantity).
- Maintain a complete **audit trail** for regulatory compliance.

### Non-Functional
- **Latency:** order-to-acknowledgment [p99](../../Level-00-Foundations/07-Latency-Throughput-Performance/README.md) < 1 ms (software matching); FPGA-accelerated gateways and market-data paths reach single-digit microseconds.
- **Throughput:** 1,000,000 orders/s across all instruments; 10,000+ instruments simultaneously.
- **Correctness:** zero double-fills, zero missed matches, strict price-time priority.
- **Availability:** 99.999 % during market hours; planned maintenance only during off-hours.
- **Durability:** every order and trade persisted to replicated storage before acknowledgment.
- **Determinism:** given the same sequence of input events, the matching engine must produce identical output on any replica.

---

## 3. 🧮 Capacity Estimation

```
Instruments (ticker symbols):  10,000 (equities + ETFs + options)
Orders per second (peak):      1,000,000 total across all instruments
                                = 100 orders/s per instrument average
                                Busy instruments (AAPL, SPY): 50,000 orders/s

Order message size:             ~200 bytes (FIX protocol fields)
Inbound throughput:             1M × 200 B = 200 MB/s ingest

Market data fan-out:
  1M orders/s × ~1 book update/order ≈ 1,000,000 book events/s
  5,000 connected market-data subscribers
  Total fan-out: 1,000,000 × 5,000 = 5 B messages/s  (use multicast UDP)

Audit log:
  1M orders/s + 500k trades/s = 1.5M records/s × 500 bytes = 750 MB/s
  Daily: 750 MB/s × 6.5 trading hours = ~17 TB/day

Order book memory (per instrument):
  ~10,000 price levels × 2 sides × 100 orders/level × 200 bytes = 400 MB/instrument
  In practice: hot instruments use 50–100 MB; 10k × 50 MB = 500 GB total RAM
```

---

## 4. 🔌 API Design

```
// FIX 4.4 / FIXT 1.1 over TCP (industry standard)
// New Order – Single (D)
8=FIX.4.4|35=D|49=BROKER1|56=EXCHANGE|
11=ORD-0001|55=AAPL|54=1|    // ClOrdID, Symbol, Side (Buy)
38=100|40=2|44=150.25|        // OrderQty, OrdType (Limit), Price
59=0|60=20250624-14:30:00.000 // TimeInForce (Day), TransactTime

// Execution Report (8) – Fill
8=FIX.4.4|35=8|49=EXCHANGE|56=BROKER1|
11=ORD-0001|37=EX-789|39=2|  // ClOrdID, OrderID, OrdStatus (Filled)
31=150.25|32=100|14=100|      // LastPx, LastQty, CumQty
17=TRADE-4421|                // ExecID (unique per fill)

// Internal REST for risk/ops (low-frequency)
GET  /v1/instruments/{symbol}/orderbook
→ { "bids": [ {"price": 150.25, "qty": 500} ], "asks": [...] }

POST /v1/orders/cancel  { "order_id": "EX-789", "symbol": "AAPL" }
→ { "status": "CANCELLED" }

GET  /v1/trades?symbol=AAPL&from=2025-06-24T14:30:00Z&limit=100
→ { "trades": [ { "trade_id", "price", "qty", "buyer_order", "seller_order", "timestamp" } ] }
```

---

## 5. 🗄️ Data Model

```mermaid
erDiagram
    ORDER {
        string   order_id       PK
        string   client_order_id
        string   participant_id
        string   symbol
        string   side
        string   order_type
        decimal  price
        bigint   qty
        bigint   filled_qty
        string   status
        datetime submitted_at
        bigint   sequence_num
    }

    TRADE {
        string   trade_id       PK
        string   buy_order_id   FK
        string   sell_order_id  FK
        string   symbol
        decimal  price
        bigint   qty
        datetime executed_at
        bigint   sequence_num
    }

    ORDER_BOOK_LEVEL {
        string   symbol         PK
        string   side           PK
        decimal  price          PK
        bigint   total_qty
        int      order_count
    }

    MARKET_DATA_EVENT {
        bigint   seq            PK
        string   symbol
        string   event_type
        bytes    payload
        datetime timestamp
    }

    ORDER ||--o{ TRADE : "generates"
    ORDER_BOOK_LEVEL ||--o{ ORDER : "contains"
```

*Caption: Notice orders and trades both carry a sequence number, the field that makes replay deterministic, while book levels aggregate resting orders per price.*

**Storage choices:**
- **Order book (in-memory)** — custom C++ `std::map<price, queue<Order>>` per instrument per side; never touches disk on the hot path.
- **Event log (journal)** — append-only file on NVMe RAID (fdatasync per entry); replicated to standby via Raft/Paxos. This is the source of truth.
- **Trade & order history** — Apache Kafka → relational DB (PostgreSQL / Oracle) for T+1 settlement and regulatory reporting.
- **Market data** — Aeron / custom multicast UDP ring buffer; low-latency fan-out to subscribers.

---

## 6. 🏗️ High-Level Architecture

```mermaid
flowchart TD
    subgraph Participants["Market Participants"]
        HFT["HFT / Algo"]:::ext
        Broker["Broker"]:::ext
        MarketMaker["Market Maker"]:::ext
    end

    subgraph Gateway["Order Gateway"]
        OGW["Order Gateway<br/>(FIX / OUCH protocol)<br/>auth, rate-limit, pre-trade risk"]:::svc
        Seq["Sequencer<br/>(assigns monotonic seq num)"]:::svc
    end

    subgraph Core["Matching Core (single-threaded)"]
        ME["Matching Engine<br/>(price-time priority<br/>in-memory order book)"]:::match
        Journal["Event Journal<br/>(NVMe append-only log)"]:::store
    end

    subgraph Replication["Replication"]
        Standby1["Standby ME 1<br/>(replays journal)"]:::match
        Standby2["Standby ME 2"]:::match
    end

    subgraph Distribution["Market Data Distribution"]
        MDF["Market Data Feed<br/>Handler"]:::svc
        MDGW["Market Data Gateway<br/>(multicast UDP)"]:::svc
        Drop["Drop Copy<br/>(copies of execution reports)"]:::svc
    end

    subgraph BackOffice["Back Office"]
        TradeDB[("Trade & Order DB<br/>PostgreSQL")]:::store
        RiskMgr["Risk & Compliance<br/>Reporting"]:::svc
        MatchSvc["Settlement<br/>(T+1)"]:::svc
    end

    HFT -->|FIX/OUCH orders| OGW
    Broker -->|FIX orders| OGW
    MarketMaker -->|quotes| OGW
    OGW -->|validated order| Seq
    Seq -->|seq-numbered event| ME
    ME -->|write event| Journal
    Journal -->|replicate| Standby1
    Journal -->|replicate| Standby2
    ME -->|book update| MDF
    ME -->|fill event| OGW
    OGW -->|execution report| HFT
    OGW -->|execution report| Broker
    ME -->|fill event| Drop
    Drop -->|copy of each report| Broker
    MDF -->|L1/L2 data| MDGW
    MDGW -->|multicast UDP| HFT
    MDGW -->|multicast UDP| Broker
    Journal -->|async tail| TradeDB
    TradeDB --> RiskMgr
    TradeDB --> MatchSvc

    classDef svc fill:#d0e8ff,stroke:#5599cc,color:#000
    classDef store fill:#d4f0d4,stroke:#4a9a4a,color:#000
    classDef match fill:#fff0cc,stroke:#cc9900,color:#000
    classDef ext fill:#eeeeee,stroke:#888888,color:#000
```

*Caption: Notice every order passes through one Sequencer into a single-threaded engine, whose journal feeds standbys and back office while market data leaves by multicast.*

**Walk-through:**
1. A broker sends a FIX `NewOrderSingle` to the **Order Gateway**, which authenticates, validates risk limits, and forwards to the **Sequencer**.
2. The **Sequencer** assigns a monotonically increasing sequence number and writes the event to the **Matching Engine** input queue — this is the total ordering point.
3. The **Matching Engine** (single-threaded, in-memory) applies the event to the order book, generates fills if matched, and writes all resulting events to the **Journal** before acknowledging.
4. The Journal replicates to standby engines. Standbys replay the log identically, maintaining a hot copy of the order book.
5. **Market Data Feed Handler** receives book update events from the ME and fans out via **multicast UDP** to all subscribed participants.
6. The **Order Gateway** sends the private execution report back to the originating participant. **Drop Copy** sends a copy over a separate connection, for example for the broker's risk or back-office system.
7. The journal is tailed asynchronously into the **Trade DB** for back-office processing, settlement, and regulatory audit.

---

## 7. 🔬 Deep Dives

### 7.1 The Matching Engine & Order Book

The order book is the core data structure. It must support O(log N) insert/cancel and O(1) best-price lookup:

```mermaid
flowchart LR
    subgraph BuyBook["Buy Side (Bids) — descending"]
        B1["150.30 → [Order#3, Order#7]"]
        B2["150.25 → [Order#1, Order#9]"]
        B3["150.20 → [Order#5]"]
    end

    subgraph SellBook["Sell Side (Asks) — ascending"]
        S1["150.35 → [Order#2]"]
        S2["150.40 → [Order#4, Order#6]"]
        S3["150.45 → [Order#8]"]
    end

    BestBid["Best Bid: 150.30"]
    BestAsk["Best Ask: 150.35"]
    Spread["Spread: 0.05"]

    BuyBook --> BestBid
    SellBook --> BestAsk
    BestBid --- Spread --- BestAsk
```

**Implementation (C++):**
- Buy side: `std::map<Price, std::deque<Order>, std::greater<Price>>` — highest price first.
- Sell side: `std::map<Price, std::deque<Order>>` — lowest price first.
- Price-time priority: within each price level, orders are FIFO (deque = queue).
- **Matching algorithm:** when a new order arrives, compare its price against the opposite book's best:
    - Limit buy at P: match against asks ≤ P, consuming from front of each price level's queue.
    - Market buy: match against best ask regardless of price until filled.
    - After matching, any remainder rests in the book at the limit price.

**Iceberg (hidden) orders:** book shows only a "peak" quantity; when the peak is consumed, refill from the hidden reserve and re-timestamp (goes to back of the queue at that price level).

---

### 7.2 Ultra-Low Latency — LMAX Disruptor Pattern

Traditional architectures use lock-based queues between components, adding microseconds of contention. **LMAX Disruptor** eliminates this:

```mermaid
flowchart LR
    subgraph DisruptorRing["Lock-Free Ring Buffer (power-of-2 slots)"]
        E0["Slot 0"]
        E1["Slot 1"]
        E2["Slot 2"]
        E3["Slot 3"]
        E4["..."]
        EN["Slot N-1"]
    end

    Producer["Order Gateway<br/>(producer, claims slot via CAS)"]
    ME["Matching Engine<br/>(consumer 1, seq cursor)"]
    MDF["Market Data<br/>(consumer 2, seq cursor)"]
    Journal["Journal Writer<br/>(consumer 3, seq cursor)"]

    Producer -->|write order| E0
    ME -->|read & process| E0
    MDF -->|read & fan-out| E0
    Journal -->|read & persist| E0
```

*Caption: One producer and several consumers share a pre-allocated ring, each advancing its own cursor, so no locks and no queues sit between the gateway, the matching engine, market data, and the journal.*

Key properties:
- **Single writer principle:** the Matching Engine is the only thread that mutates the order book. No locks needed.
- **Ring buffer:** pre-allocated, cache-line padded slots prevent false sharing. Producers claim slots with a CAS on a sequence counter.
- **Consumers** each maintain their own cursor; they busy-spin on the producer cursor — eliminating condition-variable wake-up latency (~10 µs → ~50 ns).
- **Cache locality:** the ring buffer fits in L3 cache; sequential access patterns maximise CPU cache hit rates.

Additional latency techniques:
- **Kernel bypass networking:** DPDK or Solarflare OpenOnload — skip kernel TCP stack, save 5–10 µs.
- **CPU pinning:** matching engine thread pinned to an isolated core; OS scheduler never interrupts it.
- **Busy-wait / spin-wait** instead of `epoll`/`select`.
- **FPGA offload:** exchanges and trading firms move feed handling, order parsing, and risk checks into hardware for single-digit-microsecond paths (sub-microsecond at the fastest trading firms).

---

### 7.3 Deterministic Sequencing & Fault Tolerance via Event Sourcing

```mermaid
sequenceDiagram
    participant GW as Order Gateway
    participant SEQ as Sequencer
    participant ME as Matching Engine (Primary)
    participant LOG as Journal
    participant SB as Standby Engine

    GW->>SEQ: NewOrder(AAPL, BUY, 150.25, qty=100)
    SEQ->>SEQ: assign seq=4421
    SEQ->>ME: Event{seq=4421, type=NEW_ORDER, ...}
    ME->>LOG: append Event{seq=4421}
    LOG-->>SB: replicate Event{seq=4421}
    ME->>ME: match → Trade{seq=4422}
    ME->>LOG: append Trade{seq=4422}
    LOG-->>SB: replicate Trade{seq=4422}
    ME-->>GW: ExecutionReport(filled)
    Note over SB: Standby applies<br/>events in seq order,<br/>maintains identical<br/>book state
    Note over ME,SB: On primary failure: standby has all events<br/>promotes to primary, resumes from seq=4423
```

*Caption: Notice each event is journaled and replicated before the execution report goes out, so a standby can take over at the next sequence number.*

**Event Sourcing is the bedrock:** the journal is the system. The in-memory order book is just a projection. On any crash, rebuild the book by replaying the journal from the beginning (or from the last checkpoint). This guarantees:
- **Exactly-once trades:** a trade event written to the journal once is the single authoritative record.
- **Auditability:** every state change is in the append-only log, immutable.
- **Determinism:** given the same journal, any number of replicas reconstruct identical state.

**Checkpoint:** periodically (e.g., every 15 min) snapshot the full book state to disk so replay starts from the snapshot, not from the beginning of the day.

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: One Line of Numbered Orders

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Bonus-Real-World-Architectures/24-Stock-Exchange/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**An order becomes a trade.** A broker wants to buy 100 Apple shares (AAPL). Someone is already offering 100 shares at 150.25 dollars.

1. **An order comes in.** The broker wants to pay at most 150.25. The gateway has checked the order and passes it on.
2. **It gets a number.** The Sequencer gives the order the next number, 4421. These numbers decide what counts as earlier and later.
3. **First into the journal.** The engine first writes the order into its journal. A standby engine on another machine gets a copy.
4. **The order finds a seller.** The offer fits, so the engine makes a trade out of the two. All this happens in memory, in a single thread.
5. **The trade is saved.** The trade goes into the journal as event 4422 and to the standby. Now two machines know about it.
6. **Now the broker may know.** Only now does the report go out: the order is filled. The gateway passes it on to the broker.

*Why must the report wait until the trade is saved?* The broker acts on the report at once, for example by selling the shares again. If the engine then crashed and had forgotten the trade, the exchange would have to take back what it promised. A trade that was reported must still exist after a crash.

**Two buyers, one offer.** Two brokers want the same 100 shares, and they send their orders at almost the same time. The journal is left out here.

1. **Two orders, close together.** Broker A wants to pay at most 150.25. A moment later Broker B sends an order with a higher limit, 150.30.
2. **One line for everybody.** The Sequencer numbers the orders in the order in which they arrive: A gets 4431, B gets 4432.
3. **4431 comes first.** The engine takes one order at a time, strictly by number. When it handles 4431, it has not even looked at 4432.
4. **4432 has to wait.** Nothing is left for B. The order stays in the order book, the list of orders that wait for a partner.

*So when does it help to offer a higher price?* When orders wait in the book. The next seller trades with the highest waiting price first. So B at 150.30 is served before someone who waits at 150.25, even if that order is older. Only among equal prices does the earlier order go first.

**The engine crashes.** Order 4421 wants to buy the 100 shares that are for sale. This time the engine crashes in the middle of it.

1. **The order is written down.** Order 4421 is in the journal, and the standby has a copy.
2. **It matches, then it dies.** The engine makes the trade in its memory and crashes before it can save it. Nobody has heard of the trade yet.
3. **The standby takes over.** The standby has followed every entry in the journal, so it has the same order book. It becomes the new primary.
4. **The same trade again.** Same order, same order book, same result: trade 4422. This time it is saved, and the broker is told.
5. **On with 4423.** The trade has number 4422, so the next order gets 4423. No number is missing, and none is used twice.

*Why must the engine always produce the same result from the same events?* If chance or timing played a role, the standby could match the orders differently, and two machines would disagree about who owns the shares. That is why the engine works in one thread, strictly by number. Then the journal is enough to rebuild everything.

</details>

<!-- flow:end -->

---

### 7.4 Market Data Fan-out at Scale

5,000+ participants each need sub-millisecond delivery of book updates. TCP unicast to 5,000 connections from a single server is unmanageable.

**Solution: multicast UDP**

```mermaid
flowchart LR
    ME["Matching Engine"]
    MDF["Market Data<br/>Feed Handler"]
    MC["Multicast UDP<br/>Group 239.1.1.1:5000<br/>(AAPL)"]
    P1["Participant 1<br/>(joined multicast group)"]
    P2["Participant 2"]
    P3["Participant 3"]
    PN["Participant N"]

    ME -->|book event| MDF
    MDF -->|single packet| MC
    MC -->|network delivers copies| P1
    MC -->|network delivers copies| P2
    MC -->|network delivers copies| P3
    MC -->|network delivers copies| PN
```

*Caption: The feed handler sends each update once and the network copies it to every subscriber, so the thousandth participant costs the exchange nothing extra.*

- One UDP packet → network replicates to all subscribers (L2/L3 multicast).
- Packet loss is handled by **sequence numbers + retransmission channel** (participants detect gaps, request retransmit from a snapshot server).
- **FAST protocol** (FIX Adapted for Streaming) or **SBE** (Simple Binary Encoding) — binary, zero-copy serialisation for minimum CPU overhead.
- Private execution reports (fills) go via TCP unicast, over the participant's order session, with a copy on the Drop Copy channel. They are low volume (only to the filled participant) and require reliability.

---

## 8. 📈 Scaling, Bottlenecks & Failure Modes

| Bottleneck | Mitigation |
|---|---|
| Single-threaded ME throughput | Partition by instrument — each instrument gets its own ME thread/process; no inter-instrument coordination needed |
| Market data fan-out | Multicast UDP; hierarchical feed handlers in colo facilities |
| Journal write latency | NVMe SSD with battery-backed write cache; fdatasync per event (not fsync) |
| Standby lag during replication | Synchronous replication to one standby; async to second; primary acks after sync write |
| Sequencer as SPOF | Primary plus hot-standby sequencer: every sequenced message is replicated to the standby (or a small Raft group) before it is released, so the standby can take over at the exact sequence number. Never two active sequencers |
| Memory for 10k instruments | 500 GB total; use NUMA-aware allocation; each ME pinned to its NUMA node |
| Order validation latency | Pre-trade risk checks on the gateway (not the ME); ME is a pure matching machine |

**Failure modes:**
- ME crashes mid-trade: journal guarantees the trade event either exists (committed) or doesn't (no ack sent); an order that is already journaled is matched again by the promoted standby, and one that never reached the journal is retried by the gateway; idempotency key (sequence num) prevents double execution.
- Journal disk failure: RAID-1 on NVMe + synchronous replication to standby; no data loss.
- Network partition between primary and standby: Raft ensures only the partition with quorum promotes to primary (no [split-brain](../../Level-04-Distributed-Systems/05-Leader-Election/README.md)).
- Sequencer failure: Raft election of new sequencer in < 1 s; brief order rejection during election.

---

## 9. ⚖️ Trade-offs & Alternatives

| Decision | Chosen | Alternative | Why chosen |
|---|---|---|---|
| ME threading model | Single-threaded (LMAX Disruptor) | Multi-threaded with fine-grained locking | Single-threaded eliminates all lock contention; deterministic; easier to audit |
| Order book structure | `std::map` (red-black tree) | Skip list / array of price levels | `std::map` O(log N) insert/delete; skip list has better cache performance; array fastest if price range bounded |
| Replication | Synchronous to 1 standby | Async (performance) / Synchronous to all (durability) | 1 sync + 1 async balances latency and durability |
| Market data | Multicast UDP | Kafka / pub-sub | Multicast fans out inside the network switches, adding microseconds instead of a broker's milliseconds; no broker bottleneck |
| Protocol | FIX / OUCH / SBE | REST / [gRPC](../../Level-03-Communication/03-gRPC-and-RPC/README.md) | FIX is the industry standard; OUCH/SBE are exchange-proprietary for lowest latency |

---

## 10. 🌐 How It's Actually Done

**NASDAQ** runs its markets on the INET matching platform, handles orders in tens of microseconds, and licenses its exchange technology to more than a hundred other marketplaces.

**LMAX Exchange** published the Disruptor pattern (2011) and demonstrated a Java-based exchange achieving 6 million TPS at < 1 ms latency using lock-free ring buffers, mechanical sympathy, and single-writer principle. Their white paper is required reading.

**London Stock Exchange (MillenniumIT)** migrated from its .NET-based TradElect system to a Linux/C++ matching engine in 2011, cutting latency from a few milliseconds to about 125 µs. The same platform is used by other exchanges around the world.

**CME Globex** handles futures and derivatives, processing 3+ billion messages per day. They use a centralised matching engine with co-location facilities where HFT firms pay to place servers within meters of the exchange's matching hardware.

**Cboe** (which acquired **BATS** in 2017) runs FPGA-based order matching for their fastest paths, bypassing software entirely for simple limit order matching. Software matching is reserved for complex order types.

**Event sourcing** is universal: every major exchange maintains an immutable audit log (often called the "trade report" or "order audit trail") required by regulators (SEC record-keeping rules and the Consolidated Audit Trail in the US, MiFID II in the EU).

---

## 11. 📝 Summary

A stock exchange is event sourcing taken to its extreme — where correctness is non-negotiable and microseconds matter. The key architectural pillars:

1. **Total ordering** via a Sequencer — every event has a globally monotonic sequence number; this is the foundation of fairness.
2. **Single-threaded Matching Engine** (LMAX Disruptor) — no locks, no contention, deterministic, auditable.
3. **Event journal as source of truth** — the in-memory order book is a derived projection; crash recovery is journal replay.
4. **Synchronous replication** before acknowledgment — no trade is confirmed until it's durable on at least two nodes.
5. **Multicast UDP** for market data — the only way to fan out to thousands of subscribers at microsecond latency.

In a senior interview, the single most important insight is: **the Matching Engine must be single-threaded and deterministic**. Any attempt to parallelise it introduces non-determinism that breaks price-time priority and auditability.

---

<!-- nav:start -->

⬅️ **Previous:** [23 · Distributed Counter & Analytics](../23-Distributed-Counter-Analytics/README.md) · 🏠 [All designs](../README.md) · ➡️ **Next:** [25 · Live Streaming (Twitch / YouTube Live)](../25-Live-Streaming/README.md)

<!-- nav:end -->
