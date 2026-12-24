# 🎬 Animated Lessons

> Boxes stay where they are, and data moves between them. Step through the main idea of a lesson one message at a time, guess what comes next, and try what happens when something breaks.

**How to use them:** press **Next** and watch where the message goes. Some steps ask you a question first: decide before you look. Then pick another case above the picture and see what changes. The keys ← and → work as well.

<!-- github:start -->

**You are reading this on GitHub,** where nothing moves. Open [the same page on the website](https://ankan1998.github.io/learn-system-design/ANIMATED_LESSONS/) to see the animations, or follow a link below for the steps as text.

<!-- github:end -->

<div class="grid cards" markdown>

-   **[Caching](Level-01-Building-Blocks/03-Caching/README.md#watch)**

    The first request takes the slow trip to the database. The next one stops at the cache, until a popular key expires.

    *Level 1 · 4 cases · 23 steps*

-   **[Consistent Hashing](Level-02-Data-Layer/08-Consistent-Hashing/README.md#watch)**

    Servers and keys share one circle. Adding or losing a server moves only one stretch of it, not every key.

    *Level 2 · 3 cases · 10 steps*

-   **[Message Queues](Level-03-Communication/04-Message-Queues/README.md#watch)**

    The queue hides a message while a worker has it and deletes it only after an acknowledgement. If the worker dies, another one takes over.

    *Level 3 · 3 cases · 16 steps*

-   **[Rate Limiting](Level-03-Communication/07-Rate-Limiting/README.md#watch)**

    A burst drains the bucket. After that, requests get through only as fast as new tokens arrive.

    *Level 3 · 3 cases · 13 steps*

-   **[Consensus: Paxos and Raft](Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/README.md#watch)**

    Three of five nodes are enough to make a write permanent and to elect a new leader. With only two left, the cluster stops.

    *Level 4 · 3 cases · 18 steps*

-   **[Distributed Transactions](Level-04-Distributed-Systems/04-Distributed-Transactions/README.md#watch)**

    Three databases commit together or not at all. If the coordinator dies in between, the ones that have not heard from it are stuck.

    *Level 4 · 4 cases · 19 steps*

-   **[Distributed Locking](Level-04-Distributed-Systems/08-Distributed-Locking/README.md#watch)**

    A client freezes, its lock expires, and another client takes over. When the first one wakes up, only a token check protects the data.

    *Level 4 · 3 cases · 18 steps*

-   **[Resilience Patterns](Level-05-Architecture-Patterns/06-Resilience-Patterns/README.md#watch)**

    Failures trip the breaker, calls then fail at once, and a single trial call decides whether it closes again.

    *Level 5 · 3 cases · 13 steps*

-   **[Webhook Delivery Service](Bonus-Real-World-Architectures/36-Webhook-Delivery-Service/README.md#watch)**

    A customer’s server goes down. With one shared queue everyone waits for it. With a fast and a slow lane healthy customers do not notice.

    *Design · 3 cases · 15 steps*

-   **[Distributed Coordination Service (ZooKeeper / etcd)](Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md#watch)**

    A write counts once three of five servers have it on disk. A read is answered by a single server, straight from memory.

    *Design · 4 cases · 18 steps*

</div>
