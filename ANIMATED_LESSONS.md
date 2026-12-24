# 🎬 Animated Lessons

> Boxes stay where they are, and data moves between them. Step through the main idea of a lesson one message at a time, guess what comes next, and try what happens when something breaks.

**How to use them:** press **Next** and watch where the message goes. Some steps ask you a question first: decide before you look. Then pick another case above the picture and see what changes. The keys ← and → work as well.

<!-- github:start -->

**You are reading this on GitHub,** where nothing moves. Open [the same page on the website](https://ankan1998.github.io/learn-system-design/ANIMATED_LESSONS/) to see the animations, or follow a link below for the steps as text.

<!-- github:end -->

## Level 0 — Foundations

<div class="grid cards" markdown>

-   **[What is System Design?](Level-00-Foundations/01-What-is-System-Design/README.md#watch)**

    A photo app works in every test. Is it ready for launch day? See how each demand on speed, size or safety adds one building block.

    *3 cases · 12 steps*

-   **[The Client-Server Model](Level-00-Foundations/02-Client-Server-Model/README.md#watch)**

    Follow one page visit step by step. See who asks and who answers, what a server remembers about you, and why a server can be a client too.

    *3 cases · 13 steps*

-   **[How the Internet Works](Level-00-Foundations/03-How-the-Internet-Works/README.md#watch)**

    A message travels in small packets from router to router. Follow three of them to a server, and see what happens when a cable breaks on the way.

    *3 cases · 12 steps*

-   **[Network Protocols: TCP, UDP, and IP](Level-00-Foundations/04-Network-Protocols/README.md#watch)**

    A packet gets lost on the way. See what TCP does about it, what UDP does, and why a download and a live call need different answers.

    *3 cases · 12 steps*

-   **[DNS — The Internet's Phone Book](Level-00-Foundations/05-DNS/README.md#watch)**

    A resolver asks three servers in turn, then remembers the answer. That makes lookups fast, and it makes changes slow to spread.

    *3 cases · 13 steps*

-   **[HTTP and HTTPS — The Language of the Web](Level-00-Foundations/06-HTTP-and-HTTPS/README.md#watch)**

    On an open Wi-Fi others can listen in. See what a stranger learns from a login with HTTP, and what changes with HTTPS and its certificates.

    *3 cases · 11 steps*

-   **[Latency, Throughput, and Performance](Level-00-Foundations/07-Latency-Throughput-Performance/README.md#watch)**

    Requests that take five times as long need five times the room. See what happens to a server that does not have it, and what follows when the database recovers.

    *3 cases · 10 steps*

</div>

## Level 1 — Building Blocks

<div class="grid cards" markdown>

-   **[Scalability](Level-01-Building-Blocks/01-Scalability/README.md#watch)**

    With more users, one part fills up first. You move it out, put a cache in front of it, or add copies. Then the next part fills up.

    *4 cases · 15 steps*

-   **[Load Balancing](Level-01-Building-Blocks/02-Load-Balancing/README.md#watch)**

    A load balancer shares requests out and stops using a server that fails its health checks. A second balancer takes over if the first one dies.

    *3 cases · 13 steps*

-   **[Caching](Level-01-Building-Blocks/03-Caching/README.md#watch)**

    The first request takes the slow trip to the database. The next one stops at the cache, until a popular key expires.

    *4 cases · 23 steps*

-   **[Databases — SQL vs NoSQL](Level-01-Building-Blocks/04-Databases-SQL-vs-NoSQL/README.md#watch)**

    Alice looks different in every kind of database. The shape decides which questions are quick to answer and which are slow.

    *4 cases · 15 steps*

-   **[Proxies](Level-01-Building-Blocks/05-Proxies/README.md#watch)**

    A forward proxy stands in front of the clients, a reverse proxy in front of the servers. See who talks to whom, and whose address arrives at the other end.

    *3 cases · 12 steps*

-   **[CDN (Content Delivery Network)](Level-01-Building-Blocks/06-CDN/README.md#watch)**

    The website’s own server is far away from many users. See who has to wait for the long trip, who does not, and what happens when the image changes.

    *3 cases · 11 steps*

-   **[Stateless vs Stateful](Level-01-Building-Blocks/07-Stateless-vs-Stateful/README.md#watch)**

    A login lives somewhere: in the memory of one server, or in a store that all servers share. The place decides what happens when the next request lands on another server.

    *3 cases · 11 steps*

-   **[Concurrency Models & Async I/O](Level-01-Building-Blocks/08-Concurrency-and-Async-IO/README.md#watch)**

    A web request spends most of its time waiting for the database. See what one thread can do with that time, and what brings it to a standstill.

    *4 cases · 15 steps*

</div>

## Level 2 — The Data Layer

<div class="grid cards" markdown>

-   **[Database Replication](Level-02-Data-Layer/01-Database-Replication/README.md#watch)**

    Followers get each change a little later than the leader. See what this means for a reader, and for the last write when the leader crashes.

    *3 cases · 15 steps*

-   **[Sharding and Partitioning](Level-02-Data-Layer/02-Sharding-and-Partitioning/README.md#watch)**

    The shard key decides where each row lives. It also decides whether the work spreads out or piles up, and how many shards a query has to ask.

    *3 cases · 11 steps*

-   **[Indexing](Level-02-Data-Layer/03-Indexing/README.md#watch)**

    How does a database find one name among many? Compare a search without an index and one with a B-Tree, and see what an index costs when a new row arrives.

    *3 cases · 12 steps*

-   **[Database Internals](Level-02-Data-Layer/04-Database-Internals/README.md#watch)**

    Writes gather in memory and move to disk as sorted files. See what becomes of old values, how a read finds the right one, and why files get merged.

    *3 cases · 13 steps*

-   **[ACID and Transactions](Level-02-Data-Layer/05-ACID-and-Transactions/README.md#watch)**

    Two transactions read the same balance, and the second write erases the first. A lock that comes with the read makes the second one wait for the right number.

    *3 cases · 14 steps*

-   **[Connection Pooling](Level-02-Data-Layer/06-Connection-Pooling/README.md#watch)**

    Opening a database connection takes time. Compare an app that opens one for every request with an app that uses a pool, and see what slow queries do to the pool.

    *3 cases · 12 steps*

-   **[Data Modeling](Level-02-Data-Layer/07-Data-Modeling/README.md#watch)**

    An order history can be put together from three tables, or read in one go from a table made for it. The price of the second way shows when a product gets a new name.

    *3 cases · 13 steps*

-   **[Consistent Hashing](Level-02-Data-Layer/08-Consistent-Hashing/README.md#watch)**

    Servers and keys share one circle. Adding or losing a server moves only one stretch of it, not every key.

    *3 cases · 10 steps*

-   **[Object Storage](Level-02-Data-Layer/09-Object-Storage/README.md#watch)**

    A user uploads a photo of 5 MB. See what it costs your API server, what a signed URL allows, and how the photo reaches its viewers.

    *4 cases · 14 steps*

-   **[Change Data Capture (CDC) & Data Synchronization](Level-02-Data-Layer/10-Change-Data-Capture/README.md#watch)**

    An app that updates several systems itself leaves them out of step when it crashes. With change data capture it writes once, and the database log carries the change to the others.

    *3 cases · 15 steps*

-   **[Schema Migrations & Zero-Downtime Changes](Level-02-Data-Layer/11-Schema-Migrations/README.md#watch)**

    A column needs a new name while old and new code run at the same time. Compare a rename in one step with a move in several small releases.

    *3 cases · 14 steps*

</div>

## Level 3 — Communication

<div class="grid cards" markdown>

-   **[API Design & REST](Level-03-Communication/01-API-Design-REST/README.md#watch)**

    A REST request carries all it needs, so any server can answer it. Whether you may safely send it a second time depends on the verb.

    *4 cases · 14 steps*

-   **[GraphQL](Level-03-Communication/02-GraphQL/README.md#watch)**

    An app asks for a whole screen in a single query. Count how often the server then has to ask the database, and see how batching changes that.

    *3 cases · 14 steps*

-   **[gRPC and RPC](Level-03-Communication/03-gRPC-and-RPC/README.md#watch)**

    A gRPC call looks like a local function call. Generated code on both sides packs it into bytes, sends it over the network and unpacks it again.

    *3 cases · 13 steps*

-   **[Message Queues](Level-03-Communication/04-Message-Queues/README.md#watch)**

    The queue hides a message while a worker has it and deletes it only after an acknowledgement. If the worker dies, another one takes over.

    *3 cases · 16 steps*

-   **[Pub/Sub (Publish/Subscribe)](Level-03-Communication/05-Pub-Sub/README.md#watch)**

    Who receives an event that is published once? Follow an order to the services that need it, also when one of them is offline.

    *3 cases · 13 steps*

-   **[WebSockets and Real-Time Communication](Level-03-Communication/06-WebSockets-and-Realtime/README.md#watch)**

    User A sends “Hello!” after 12 seconds. How soon user B sees it depends on who may speak first: only the client, or the server as well.

    *4 cases · 15 steps*

-   **[Rate Limiting](Level-03-Communication/07-Rate-Limiting/README.md#watch)**

    A burst drains the bucket. After that, requests get through only as fast as new tokens arrive.

    *3 cases · 13 steps*

-   **[Authentication & Authorization](Level-03-Communication/08-Authentication-and-Authorization/README.md#watch)**

    An app gets access to Alice’s photos without her password. The code it needs passes through the browser, the secret that belongs to it does not.

    *3 cases · 12 steps*

-   **[Data Serialization & Schema Evolution](Level-03-Communication/09-Data-Serialization-and-Schema-Evolution/README.md#watch)**

    Old and new code run at the same time. See what a reader does with a field it does not know or does not find, and what a schema registry checks.

    *3 cases · 13 steps*

</div>

## Level 4 — Distributed Systems

<div class="grid cards" markdown>

-   **[CAP Theorem](Level-04-Distributed-Systems/01-CAP-Theorem/README.md#watch)**

    Two database nodes lose their connection in the middle of a withdrawal. Now a design can keep every answer correct or give every request an answer, but not both.

    *3 cases · 12 steps*

-   **[Consistency Models](Level-04-Distributed-Systems/02-Consistency-Models/README.md#watch)**

    Someone writes x = 42, and one replica is still behind. What a read returns, and what it costs, depends on the promise the system makes.

    *3 cases · 15 steps*

-   **[Consensus: Paxos and Raft](Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/README.md#watch)**

    Three of five nodes are enough to make a write permanent and to elect a new leader. With only two left, the cluster stops.

    *3 cases · 18 steps*

-   **[Distributed Transactions](Level-04-Distributed-Systems/04-Distributed-Transactions/README.md#watch)**

    Three databases commit together or not at all. If the coordinator dies in between, the ones that have not heard from it are stuck.

    *4 cases · 19 steps*

-   **[Leader Election](Level-04-Distributed-Systems/05-Leader-Election/README.md#watch)**

    See how a group of nodes picks a new leader when the old one goes silent, and what can go wrong. Then see what a lease and numbered writes are good for.

    *3 cases · 15 steps*

-   **[Clocks and Ordering](Level-04-Distributed-Systems/06-Clocks-and-Ordering/README.md#watch)**

    Clocks on two servers can put events in the wrong order. Counters that travel with the messages show what came before what.

    *3 cases · 12 steps*

-   **[Idempotency and Exactly-Once Processing](Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md#watch)**

    A payment goes through, but the answer never arrives, and the client tries again. A key in the request lets the service recognize the repeat.

    *3 cases · 14 steps*

-   **[Distributed Locking](Level-04-Distributed-Systems/08-Distributed-Locking/README.md#watch)**

    A client freezes, its lock expires, and another client takes over. When the first one wakes up, only a token check protects the data.

    *3 cases · 18 steps*

-   **[CRDTs & Conflict Resolution](Level-04-Distributed-Systems/09-CRDTs-and-Conflict-Resolution/README.md#watch)**

    Two people change the same list at the same moment. With a tag on every add, all copies end up equal, and an old copy cannot bring back what was deleted.

    *3 cases · 14 steps*

-   **[Gossip Protocols, Membership & Failure Detection](Level-04-Distributed-Systems/10-Gossip-and-Failure-Detection/README.md#watch)**

    Each node tells three others, and after about eight rounds everybody knows. Small pings find nodes that are down, without judging a slow one too early.

    *3 cases · 13 steps*

</div>

## Level 5 — Architecture Patterns

<div class="grid cards" markdown>

-   **[Monolith vs Microservices](Level-05-Architecture-Patterns/01-Monolith-vs-Microservices/README.md#watch)**

    The same order runs through one program and through several services. Then one part crashes, and you see what each design gives and what it costs.

    *4 cases · 14 steps*

-   **[Event-Driven Architecture](Level-05-Architecture-Patterns/02-Event-Driven-Architecture/README.md#watch)**

    The same order runs once through a chain of calls and once through events. See what each design does when one service is down.

    *3 cases · 12 steps*

-   **[CQRS and Event Sourcing](Level-05-Architecture-Patterns/03-CQRS-and-Event-Sourcing/README.md#watch)**

    The events are the truth, and every balance is worked out from them. See what that gives a bank, and what it costs.

    *4 cases · 14 steps*

-   **[Service Discovery](Level-05-Architecture-Patterns/04-Service-Discovery/README.md#watch)**

    Instances come and go with new addresses. See how a caller finds them through a registry, and what happens when one of them disappears.

    *3 cases · 12 steps*

-   **[API Gateway](Level-05-Architecture-Patterns/05-API-Gateway/README.md#watch)**

    A gateway checks each request once, collects data from three services and sends one answer back. It also counts how much each user sends.

    *3 cases · 13 steps*

-   **[Resilience Patterns](Level-05-Architecture-Patterns/06-Resilience-Patterns/README.md#watch)**

    Failures trip the breaker, calls then fail at once, and a single trial call decides whether it closes again.

    *3 cases · 13 steps*

-   **[Saga and Orchestration](Level-05-Architecture-Patterns/07-Saga-and-Orchestration/README.md#watch)**

    An order runs through three services. When one step fails, the finished steps are undone one by one, and sometimes even the undoing goes wrong.

    *4 cases · 17 steps*

-   **[Serverless Architecture — FaaS & Beyond](Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md#watch)**

    The same function can answer at once or keep a user waiting. See what the platform does before your code runs, and what a burst of calls does to the database.

    *4 cases · 15 steps*

-   **[Service Mesh](Level-05-Architecture-Patterns/09-Service-Mesh/README.md#watch)**

    Small proxies carry all calls between services. Follow one call, try a new version with one call in ten, and see what happens when the control plane that leads them crashes.

    *3 cases · 13 steps*

-   **[Multi-Tenancy & SaaS Architecture](Level-05-Architecture-Patterns/10-Multi-Tenancy/README.md#watch)**

    One tenant floods its two servers. How many others suffer depends on who shares those servers, and on what stops the flood earlier.

    *3 cases · 11 steps*

</div>

## Level 6 — Scale & Reliability

<div class="grid cards" markdown>

-   **[Observability](Level-06-Scale-and-Reliability/01-Observability/README.md#watch)**

    A trace ID travels with a request, and every service records how long its part took. Together the parts show where the time went, unless somebody drops the ID.

    *3 cases · 12 steps*

-   **[Capacity Planning and Estimation](Level-06-Scale-and-Reliability/02-Capacity-Planning-and-Estimation/README.md#watch)**

    One number, the active users, leads step by step to the servers and disks you need. You also see why it matters which hour of the day you plan for.

    *3 cases · 12 steps*

-   **[High Availability and Disaster Recovery](Level-06-Scale-and-Reliability/03-High-Availability-and-DR/README.md#watch)**

    Traffic moves to a standby region within minutes. Whether a confirmed order survives depends on when it was copied, before or after the confirmation.

    *3 cases · 13 steps*

-   **[Deployment Strategies](Level-06-Scale-and-Reliability/04-Deployment-Strategies/README.md#watch)**

    The same broken version goes out with blue/green, rolling and canary. The strategy decides how many requests meet the bug and how fast you get back.

    *4 cases · 15 steps*

-   **[Security at Scale](Level-06-Scale-and-Reliability/05-Security-at-Scale/README.md#watch)**

    Floods, stolen passwords and injected SQL are stopped at different layers. When one layer misses an attack, the next one has to hold.

    *4 cases · 13 steps*

-   **[Multi-Region and Geo-Distribution](Level-06-Scale-and-Reliability/06-Multi-Region-and-Geo-Distribution/README.md#watch)**

    Two regions bring answers close to the users. When one of them dies, a cached DNS answer still leads there until its time runs out.

    *4 cases · 15 steps*

-   **[Containers and Orchestration](Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md#watch)**

    First a container crashes, then a whole node dies. See who notices it, who repairs it, and what happens when no other node has room.

    *3 cases · 11 steps*

-   **[Testing Distributed Systems — Load, Chaos & Canary](Level-06-Scale-and-Reliability/08-Testing-Distributed-Systems/README.md#watch)**

    Kill one of three payment pods while checkouts are running. A number, set beforehand, decides if the system passed, and a baseline makes canary numbers fair.

    *3 cases · 12 steps*

-   **[Data Privacy, Encryption & Compliance](Level-06-Scale-and-Reliability/09-Data-Privacy-and-Encryption/README.md#watch)**

    “Delete my account” sounds simple. Follow the request through a database, an append-only ledger and old backups, and see what an encryption key has to do with it.

    *3 cases · 15 steps*

</div>

## Level 7 — Big Data & Specialized Systems

<div class="grid cards" markdown>

-   **[Batch Processing](Level-07-Big-Data-and-Specialized/01-Batch-Processing/README.md#watch)**

    Mappers and reducers share the work of counting words. See how their results come together, what a crash costs, and what happens when one word is far more common than the others.

    *3 cases · 14 steps*

-   **[Stream Processing](Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md#watch)**

    Events arrive late and out of order. A watermark tells the processor how long to wait before it closes a window, and what counts as too late.

    *4 cases · 15 steps*

-   **[Data Warehouses & Lakes](Level-07-Big-Data-and-Specialized/03-Data-Warehouses-and-Lakes/README.md#watch)**

    A table can be stored row by row or column by column. See how much each way has to read for one question, and what it takes to save a new row.

    *3 cases · 11 steps*

-   **[Search Systems](Level-07-Big-Data-and-Specialized/04-Search-Systems/README.md#watch)**

    Three short documents and a search for two words, first without an index and then with one. Count how many documents have to be read each time.

    *4 cases · 14 steps*

-   **[Recommendation & ML Systems](Level-07-Big-Data-and-Specialized/05-Recommendation-and-ML-Systems/README.md#watch)**

    A home page has room for 20 of 15,000 titles. See how they are found in a fraction of a second, why it takes two stages, and what a brand-new user gets.

    *3 cases · 15 steps*

-   **[Probabilistic Data Structures](Level-07-Big-Data-and-Specialized/06-Probabilistic-Data-Structures/README.md#watch)**

    A Bloom filter remembers words without storing them. See which of its answers one can trust, and what happens when a word is removed.

    *4 cases · 14 steps*

-   **[Geospatial Indexing](Level-07-Big-Data-and-Specialized/07-Geospatial-Indexing/README.md#watch)**

    10 million places are too many to measure one by one. See how the cells of a map narrow the search, what happens at the edge of a cell, and how a tree copes with crowded areas.

    *3 cases · 14 steps*

-   **[Specialized Databases — Time-Series, Graph & NewSQL](Level-07-Big-Data-and-Specialized/08-Specialized-Databases/README.md#watch)**

    Who is within four steps of Aditi in a social network? Compare the work in SQL and in a graph database. Then see how a time-series database handles metrics and their old age.

    *3 cases · 14 steps*

-   **[AI & LLM Infrastructure — Vector Search, RAG & Inference Serving](Level-07-Big-Data-and-Specialized/09-AI-and-LLM-Infrastructure/README.md#watch)**

    A support bot looks for texts that could help, then a language model writes the answer. See what the user reads when no article fits, or when an article has changed.

    *3 cases · 15 steps*

</div>

## Bonus — 46 Real-World System Designs

<div class="grid cards" markdown>

-   **[URL Shortener](Bonus-Real-World-Architectures/01-URL-Shortener/README.md#watch)**

    Follow a short link from the click to the long URL. The choice between 301 and 302 decides whether the next click ever reaches your servers.

    *4 cases · 16 steps*

-   **[Pastebin](Bonus-Real-World-Architectures/02-Pastebin/README.md#watch)**

    A paste uses two stores, S3 and PostgreSQL. See what each one keeps, how a reader gets the paste back, and what happens when only one of the two writes works.

    *4 cases · 18 steps*

-   **[Rate Limiter](Bonus-Real-World-Architectures/03-Rate-Limiter/README.md#watch)**

    1,000 requests a minute sounds like a simple limit. See what happens when two servers count at the same moment, and when many requests arrive around the change of a minute.

    *4 cases · 14 steps*

-   **[Notification Service](Bonus-Real-World-Architectures/04-Notification-Service/README.md#watch)**

    One request can become a push, an SMS and an email. See what happens when the same request comes twice, and what an outage at the SMS provider means for all the messages.

    *3 cases · 13 steps*

-   **[Web Crawler](Bonus-Real-World-Architectures/05-Web-Crawler/README.md#watch)**

    Every page brings new links, so there is always more work. See what a crawler does with a link it knows, a host it has just visited, and a page that looks like another one.

    *3 cases · 13 steps*

-   **[Twitter/X News Feed](Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md#watch)**

    A new tweet has to reach everybody who follows its author. Compare 200 followers with 100 million, and see how one timeline is put together.

    *3 cases · 13 steps*

-   **[Instagram](Bonus-Real-World-Architectures/07-Instagram/README.md#watch)**

    Follow a photo from Ana’s phone to the screen of a follower. Find out who has to wait for whom, and what happens when a worker crashes halfway.

    *3 cases · 15 steps*

-   **[WhatsApp](Bonus-Real-World-Architectures/08-WhatsApp-Chat/README.md#watch)**

    Alice and Bob are connected to different servers. See how a message finds Bob’s phone, what happens when the way to him is not known, and what each tick tells Alice.

    *3 cases · 15 steps*

-   **[YouTube / Netflix](Bonus-Real-World-Architectures/09-YouTube-Netflix-Streaming/README.md#watch)**

    A video is cut into short chunks. See how many workers share the encoding, what a crash costs, and how the player changes the quality while the video runs.

    *3 cases · 16 steps*

-   **[Typeahead / Autocomplete](Bonus-Real-World-Architectures/10-Typeahead-Autocomplete/README.md#watch)**

    A typed prefix passes the CDN and Redis before it reaches the trie. See which of them answers, and how long an old list can stay in use.

    *3 cases · 15 steps*

-   **[Uber Ride-Sharing](Bonus-Real-World-Architectures/11-Uber-Ride-Sharing/README.md#watch)**

    A driver has 15 seconds to answer an offer. Follow what happens when the driver accepts, stays silent, or is wanted by two riders at once.

    *3 cases · 16 steps*

-   **[Food Delivery (DoorDash / Swiggy)](Bonus-Real-World-Architectures/12-Food-Delivery/README.md#watch)**

    Cooking and driving take different times. See what it costs when the courier or the food is too early, and how a dispatch service picks the moment.

    *3 cases · 13 steps*

-   **[Airbnb Booking](Bonus-Real-World-Architectures/13-Airbnb-Booking/README.md#watch)**

    Two guests press “Book now” for the same apartment. Find out what a quick lock in Redis does, what the database does, and why there are two guards.

    *3 cases · 17 steps*

-   **[Google Drive / Dropbox](Bonus-Real-World-Architectures/14-Google-Drive-Dropbox/README.md#watch)**

    A file is stored as chunks, each known by its fingerprint. See what has to travel after an edit, and why it matters where the file is cut.

    *4 cases · 15 steps*

-   **[Google Maps](Bonus-Real-World-Architectures/15-Google-Maps/README.md#watch)**

    Phones in cars report their speed. See how many reports become one speed for a road, and follow a traffic jam until it changes your route.

    *3 cases · 13 steps*

-   **[Ticketmaster](Bonus-Real-World-Architectures/16-Ticketmaster/README.md#watch)**

    Two users click the same seat at the same moment. See who gets it with a lock on the row and without one, and what happens when a buyer never pays.

    *3 cases · 13 steps*

-   **[Payment System](Bonus-Real-World-Architectures/17-Payment-System/README.md#watch)**

    A payment works, but the answer gets lost. See what happens when the merchant asks again with the same key, with a new key, or too early.

    *3 cases · 13 steps*

-   **[Distributed Cache](Bonus-Real-World-Architectures/18-Distributed-Cache/README.md#watch)**

    A node of a cache stops answering. Is it dead or only cut off? See who decides that, how its data stays available, and what the rule costs when the network breaks.

    *3 cases · 14 steps*

-   **[Distributed Message Queue](Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md#watch)**

    Follow one message from the producer to three brokers. When can the producer rely on it, and what happens if the leader dies too early?

    *3 cases · 14 steps*

-   **[Ad Click Aggregator](Bonus-Real-World-Architectures/20-Ad-Click-Aggregator/README.md#watch)**

    Follow clicks on their way to the number an advertiser pays for: a normal one, a double click, a bot attack, and one that is dropped by mistake.

    *4 cases · 16 steps*

-   **[Distributed Job Scheduler](Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md#watch)**

    One scheduler decides what is due, and many workers do the jobs. See what becomes of a job when the scheduler crashes, and what happens when the same job is sent twice.

    *3 cases · 13 steps*

-   **[Google Search](Bonus-Real-World-Architectures/22-Google-Search/README.md#watch)**

    The index of a search engine is spread over many servers. See who has to answer, who decides the order of the results, and what happens when one server is slow.

    *3 cases · 13 steps*

-   **[Distributed Counter & Analytics](Bonus-Real-World-Architectures/23-Distributed-Counter-Analytics/README.md#watch)**

    One key with 100,000 views per second keeps a whole server busy. Split the counter, add views up in batches, and see what a crash does to the total.

    *4 cases · 14 steps*

-   **[Stock Exchange](Bonus-Real-World-Architectures/24-Stock-Exchange/README.md#watch)**

    Two brokers want the same shares, and a machine crashes in the middle of a trade. See how a stock exchange decides who gets what, and what becomes of the trade.

    *3 cases · 15 steps*

-   **[Live Streaming (Twitch / YouTube Live)](Bonus-Real-World-Architectures/25-Live-Streaming/README.md#watch)**

    Follow live video from the camera to the viewers, once cut into small files and once without files. Compare how many viewers it can reach and how fast.

    *4 cases · 14 steps*

-   **[Unique ID Generator](Bonus-Real-World-Architectures/26-Unique-ID-Generator/README.md#watch)**

    An ID is made of three small numbers. See why no two machines make the same one, and what happens in a very busy millisecond or when the clock jumps back.

    *4 cases · 14 steps*

-   **[Distributed Key-Value Store](Bonus-Real-World-Architectures/27-Key-Value-Store/README.md#watch)**

    Every value is stored on three nodes. See when a write counts as done, what happens to a node that was away, and when a read returns an old value.

    *3 cases · 15 steps*

-   **[Google Docs Collaborative Editing](Bonus-Real-World-Architectures/28-Google-Docs-Collaborative-Editing/README.md#watch)**

    Two people type a letter at the same place at the same moment. See why their screens can end up different, and what the server has to do about it.

    *3 cases · 14 steps*

-   **[Nearby Friends / Proximity](Bonus-Real-World-Architectures/29-Nearby-Friends-Proximity/README.md#watch)**

    Alice’s phone reports its position every 5 seconds. Follow one position to the phones of other people, and see what happens when she closes the app.

    *3 cases · 15 steps*

-   **[Video Conferencing (Zoom / Google Meet)](Bonus-Real-World-Architectures/30-Video-Conferencing/README.md#watch)**

    Several servers help to bring your picture to the others. See what each of them does, what happens behind a strict firewall, and what one weak connection changes.

    *3 cases · 14 steps*

-   **[E-Commerce Platform (Amazon)](Bonus-Real-World-Architectures/31-E-Commerce-Platform/README.md#watch)**

    One checkout needs four services, each with its own database. Find out in which order they work, and what happens to the order when a card is declined.

    *3 cases · 15 steps*

-   **[Gmail-Style Email Service](Bonus-Real-World-Architectures/32-Email-Service/README.md#watch)**

    Follow an email from another provider into the right folder. See what happens at the door, who looks for spam, and who decides.

    *3 cases · 14 steps*

-   **[Content Delivery Network (CDN)](Bonus-Real-World-Architectures/33-Content-Delivery-Network/README.md#watch)**

    See how far the first request for a file has to travel, how far the next ones go, and what happens when the file changes.

    *4 cases · 15 steps*

-   **[Distributed Logging & Monitoring](Bonus-Real-World-Architectures/34-Distributed-Logging-Monitoring/README.md#watch)**

    Follow a log line from the service that writes it to the engineer who looks for it. See what happens when a part on the way is slow or down, and when the line gets old.

    *4 cases · 15 steps*

-   **[Gaming Leaderboard](Bonus-Real-World-Architectures/35-Gaming-Leaderboard/README.md#watch)**

    Every win is saved in a database and counted in a sorted list in memory. See what happens when an answer gets lost, and when the whole list is gone.

    *4 cases · 14 steps*

-   **[Webhook Delivery Service](Bonus-Real-World-Architectures/36-Webhook-Delivery-Service/README.md#watch)**

    A customer’s server goes down. With one shared queue everyone waits for it. With a fast and a slow lane healthy customers do not notice.

    *3 cases · 15 steps*

-   **[Distributed File System (GFS / HDFS)](Bonus-Real-World-Architectures/37-Distributed-File-System/README.md#watch)**

    A piece of a file has copies on three servers. See how new data reaches all of them, and how the copies stay the same when two clients write at once or one server fails.

    *4 cases · 15 steps*

-   **[LLM Chat Service (ChatGPT)](Bonus-Real-World-Architectures/38-LLM-Chat-Service/README.md#watch)**

    Follow a question to the GPU, and the answer back to the phone, token by token. What happens to the answer when the connection drops halfway?

    *4 cases · 15 steps*

-   **[Distributed Coordination Service (ZooKeeper / etcd)](Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md#watch)**

    A write counts once three of five servers have it on disk. A read is answered by a single server, straight from memory.

    *4 cases · 18 steps*

-   **[A/B Testing (Experimentation) Platform](Bonus-Real-World-Architectures/40-Experimentation-Platform/README.md#watch)**

    Some users test a new button, the others keep the old one. See how the app decides who gets what, how a test grows, and how it ends when the button does harm.

    *3 cases · 12 steps*

-   **[Online Code Judge (LeetCode / HackerRank)](Bonus-Real-World-Architectures/41-Online-Code-Judge/README.md#watch)**

    A website runs code written by strangers. See how a solution gets its verdict, what stops a program that never ends, and what becomes of a job when its worker crashes.

    *3 cases · 14 steps*

-   **[Social Graph Store (Facebook TAO)](Bonus-Real-World-Architectures/42-Social-Graph-Store/README.md#watch)**

    Alice likes a post, and many caches keep a copy of her list. See how the new like spreads, and what happens when 1,000 caches ask for the same list at once.

    *3 cases · 12 steps*

-   **[Calendar & Scheduling System (Google Calendar)](Bonus-Real-World-Architectures/43-Calendar-and-Scheduling/README.md#watch)**

    A meeting takes place every Tuesday at 9:00 in New York. Compare two ways to save it when the clocks change, and see which services hear about a new meeting.

    *3 cases · 13 steps*

-   **[Identity & Access Management Service (Auth0 / Okta)](Bonus-Real-World-Architectures/44-Identity-and-Access-Service/README.md#watch)**

    Ana logs in once and gets a signed token. See what another application does with it, and what happens when the login side fails or a thief copies the token.

    *3 cases · 12 steps*

-   **[Real-Time Fraud Detection System (Stripe Radar)](Bonus-Real-World-Architectures/45-Fraud-Detection-System/README.md#watch)**

    Each payment must be judged within 100 milliseconds. Find out how the system tells a customer from a thief, and what it does when a part of it fails.

    *3 cases · 13 steps*

-   **[Distributed SQL Database (Spanner / CockroachDB)](Bonus-Real-World-Architectures/46-Distributed-SQL-Database/README.md#watch)**

    A transfer changes two accounts on two machines. See how both changes start to count at the same moment, and what a reader finds in between or after a crash.

    *4 cases · 14 steps*

</div>
