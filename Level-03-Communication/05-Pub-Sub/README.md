# Pub/Sub (Publish/Subscribe)

> Publish/Subscribe is a messaging pattern where publishers emit events to named topics and any number of subscribers receive those events independently — enabling fan-out, loose coupling, and event-driven architectures.

**Level:** 3 · **Topic:** 5 · **Prerequisites:** [Message Queues](../04-Message-Queues/README.md)

---

## 🎯 The Problem

Your e-commerce platform has an `OrderPlaced` event. Five different systems care about it:
- **Inventory** — decrement stock
- **Payments** — charge the card
- **Email** — send confirmation
- **Analytics** — record the sale
- **Fraud Detection** — score the transaction

With direct RPC calls, the Order Service has to know about and call all five. Every new subscriber requires changing the Order Service. It becomes a dependency nightmare.

You need **fan-out**: one event → many independent receivers, with the publisher knowing nothing about who's listening.

---

## 🌍 Real-World Analogy

Pub/Sub is like **subscribing to a newspaper**. The journalist (publisher) writes an article and hands it to the paper (topic). Every subscriber who opted in gets a copy on their doorstep — independently. The journalist never knows who's reading. A new subscriber signing up doesn't require the journalist to do anything differently. If the paper has 10,000 subscribers or just 1, the writing process is the same.

---

## 🧠 Core Idea

Three actors:

| Actor | Role |
|-------|------|
| **Publisher** | Sends an event to a topic; doesn't know who receives it |
| **Topic** | Named channel that holds events (e.g., `order.placed`, `user.signup`) |
| **Subscriber** | Registers interest in a topic; receives every event published to it |

The critical difference from a message queue:

| | Message Queue | Pub/Sub |
|-|--------------|---------|
| Delivery | Each message → **one** consumer | Each message → **all** subscribers |
| Model | Point-to-point (competing consumers) | Fan-out (broadcast) |
| Use case | Work distribution | Event broadcasting |
| State | Message disappears after ACK | Retained per subscriber or by offset |

---

## 📊 How It Works

### Fan-Out Flow

```mermaid
graph TD
    O[Order Service<br/>Publisher] -->|OrderPlaced event| T{Topic:<br/>order.placed}
    T --> S1[Inventory Service<br/>Subscriber]
    T --> S2[Payment Service<br/>Subscriber]
    T --> S3[Email Service<br/>Subscriber]
    T --> S4[Analytics Service<br/>Subscriber]
    T --> S5[Fraud Detection<br/>Subscriber]

    style O fill:#d4edda,color:#000
    style T fill:#d1ecf1,color:#000
    style S1 fill:#fff3cd,color:#000
    style S2 fill:#fff3cd,color:#000
    style S3 fill:#fff3cd,color:#000
    style S4 fill:#fff3cd,color:#000
    style S5 fill:#fff3cd,color:#000
```

*Caption: Notice that the Order Service publishes one event to a single topic, and every subscriber receives its own copy without the publisher knowing any of them.*

### Event Flow with a Broker

```mermaid
sequenceDiagram
    participant Pub as Order Service<br/>(Publisher)
    participant Broker as Pub/Sub Broker<br/>(push delivery)
    participant Sub1 as Inventory<br/>(Subscriber)
    participant Sub2 as Email<br/>(Subscriber)

    Pub->>Broker: publish("order.placed", {orderId: 789, items: [...], total: 49.99})
    Note over Broker: Durably stores event in topic
    Broker-->>Pub: ACK (published)

    par Inventory gets its copy
        Broker->>Sub1: deliver event
        Sub1->>Sub1: decrement stock
        Sub1-->>Broker: ACK
    and Email gets its copy at the same time
        Broker->>Sub2: deliver event
        Sub2->>Sub2: send confirmation email
        Sub2-->>Broker: ACK
    end
```

*Caption: The broker acknowledges the publisher once the event is stored, then each subscriber receives and acknowledges it independently of the others. With a pull broker such as Kafka, each subscriber asks for new events instead.*

---

## 🔧 Push vs Pull

| Mode | How It Works | Pros | Cons |
|------|-------------|------|------|
| **Push** | Broker delivers to subscriber's endpoint | Low latency, no polling | Subscriber must be always reachable; broker controls rate |
| **Pull** | Subscriber polls broker for messages | Subscriber controls rate; easier backpressure | Slightly higher latency; need polling loop |

**AWS SNS** → push only (HTTP, Lambda, SQS)
**Kafka** → pull only (consumers poll)
**Google Pub/Sub** → both push and pull supported
**Redis Pub/Sub** → push only (fire-and-forget, no durability)

---

## 🔧 Kafka vs Traditional Pub/Sub

Kafka deserves special mention because it blurs the line between queue and pub/sub:

| Feature | Traditional Pub/Sub (SNS, Redis) | Kafka |
|---------|----------------------------------|-------|
| Retention | Events deleted after delivery | Events retained (days, weeks, forever) |
| Replay | ❌ No | ✅ Yes — consumers can rewind to any offset |
| Ordering | Per-topic (sometimes) | Per-partition (strict) |
| Scale | Millions of topics | Millions of messages/sec per topic |
| Consumer groups | One copy per subscriber | Multiple groups; each group reads independently |
| Use case | Notification fan-out | Stream processing, [event sourcing](../../Level-05-Architecture-Patterns/03-CQRS-and-Event-Sourcing/README.md), audit logs |

Kafka is covered in depth at [Level 7 Stream Processing](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md).

---

## 🔧 Types / Platforms

| Platform | Type | Durability | Best For |
|----------|------|-----------|---------|
| **Apache Kafka** | Distributed log | ✅ Persistent | High-throughput streams, replay, event sourcing |
| **Google Pub/Sub** | Managed pub/sub | ✅ Persistent | GCP workloads, push + pull, global scale |
| **AWS SNS** | Managed fan-out | ⚠️ No replay on standard topics — retries delivery, then drops or dead-letters | Fan-out to SQS queues, Lambda, HTTP |
| **AWS SNS + SQS** | Fan-out + queue | ✅ Via SQS | Fan-out with per-subscriber durability |
| **Redis Pub/Sub** | In-memory | ❌ None | Real-time notifications, chat (not critical data) |
| **NATS** | Lightweight broker | Optional (JetStream) | Low-latency IoT, cloud-native |

### SNS + SQS Fan-Out Pattern

The most common AWS pattern: SNS fans out to multiple SQS queues (one per subscriber). Each service gets its own durable queue with retry:

```mermaid
graph TD
    Pub[Publisher] --> SNS[SNS Topic]
    SNS --> Q1[SQS Queue<br/>Inventory]
    SNS --> Q2[SQS Queue<br/>Email]
    SNS --> Q3[SQS Queue<br/>Fraud]
    Q1 --> Inv[Inventory Service]
    Q2 --> Em[Email Service]
    Q3 --> Fr[Fraud Service]

    style Pub fill:#d4edda,color:#000
    style SNS fill:#d1ecf1,color:#000
    style Q1 fill:#fff3cd,color:#000
    style Q2 fill:#fff3cd,color:#000
    style Q3 fill:#fff3cd,color:#000
```

*Caption: SNS copies each event into one queue per subscriber, so a slow or failing service falls behind on its own queue without affecting the others.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: One Event, Several Subscribers

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/05-Pub-Sub/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Who gets the event?** A customer has placed order 789. Three services have subscribed to the topic order.placed.

1. **The event is published.** The order service publishes one event. The topic stores it and sends a confirmation, called ACK. For the order service the work is done.
2. **The topic delivers.** Each subscriber gets its own copy, all at about the same time. This is called fan-out.
3. **Each one confirms.** Every subscriber confirms its own copy when it is done. If one ACK is missing, only that copy is delivered again.
4. **Analytics joins.** A fourth service wants to know about orders too. It subscribes to the topic.
5. **The next order.** The order service does the same as before. The topic now makes four copies.

*Why does the order service not call the other services directly?* It would have to know every one of them, and each new listener would mean a change in the order service. It would also have to handle the case that one of them is slow or down. With a topic in between it knows one address and is done after one ACK.

**A topic without storage.** Some topics store nothing. Redis Pub/Sub, for example, passes each event on and keeps no copy. Right now the email service is being restarted.

1. **An order comes in.** Inventory and Fraud get their copies. The email service is offline and cannot receive anything.
2. **Email is back.** Nothing arrives. The customer of order 789 never gets a confirmation, and no service has noticed a problem.
3. **The next order arrives.** From now on everything looks normal again. Only the gap remains.

*When is a topic that stores nothing still a good choice?* When an old event has no value. Someone who opens a live chat or a price display needs what happens now, and a missed update is soon replaced by the next. Without storage such a topic is very fast. An order is different: it has to arrive.

**A queue for each service.** Now every subscriber gets a queue of its own. In Amazon’s cloud AWS, the service SNS provides the topic and SQS provides the queues.

1. **A copy in every queue.** The topic pushes one copy into each queue. There the copy waits until its service has dealt with it, by default for up to 4 days.
2. **The services fetch it.** Each service asks its own queue for work. Once it reports that it is done, the copy is deleted.
3. **Email goes offline.** The email service stops. Two more orders come in, and the topic puts copies into both queues as before.
4. **What about Inventory?** Inventory empties its queue as usual. The two orders for Email wait in the other queue.
5. **Email catches up.** The email service comes back and finds both orders in its queue. The confirmations are late, but none is missing.

*Why does each service need its own queue, instead of one queue for all of them?* In a shared queue one consumer takes a message, and then it is gone for the others. With a queue each, every service gets every event and works at its own speed. A slow or broken one falls behind only in its own queue.

</details>

<!-- flow:end -->

---

## 🏢 Real-World Examples

**LinkedIn** — Kafka was built at LinkedIn (open-sourced in 2011) to handle the activity stream (profile views, connection requests, messages). Now processes trillions of messages per day.

**Netflix** — Uses Kafka to fan out play events, viewing history, and recommendation triggers to 30+ downstream services.

**Uber** — Pub/Sub for driver location updates (high-frequency, fan-out to dispatch, mapping, and ETA services simultaneously).

**Airbnb** — SNS + SQS fan-out pattern for booking events touching payments, calendars, and notifications.

**Spotify** — Kafka for music play events feeding recommendation models, royalty calculations, and analytics.

---

## ⚖️ Trade-offs

| Concern | Pub/Sub | Message Queue |
|---------|---------|--------------|
| Fan-out (1 → N) | ✅ Native | ❌ Need to send N times |
| Work distribution | ❌ All subscribers get all events | ✅ One worker per message |
| Ordering | Varies by platform | Strict (FIFO queue) |
| Replay | Depends on the platform (Kafka yes, Google Pub/Sub if retention is switched on, Redis Pub/Sub no) | ❌ Not typical |
| Complexity | ❌ More: topics, subscriptions, consumer groups | Simpler |
| Coupling | ✅ Publisher ignores subscribers | Moderate (knows queue name) |

---

## ✅ When to Use Pub/Sub / ❌ When NOT to Use

**Use Pub/Sub when:**
- One event must trigger **multiple independent actions** (fan-out)
- You want **loose coupling** — new subscribers shouldn't require publisher changes
- Building an **event-driven architecture** where services react to facts
- You need **event replay** (Kafka) for new services to catch up on history

**Don't use Pub/Sub when:**
- You need exactly one service to handle each message → message queue
- You need **synchronous response** (user waiting) → RPC/REST
- The system is simple and fan-out isn't needed → direct calls are fine
- **Fire-and-forget with no durability** (Redis Pub/Sub) is insufficient for critical data

---

## ⚠️ Common Pitfalls

1. **Redis Pub/Sub for critical events** — Redis Pub/Sub has no persistence; if a subscriber is down when the event fires, it's gone. Use Kafka or Google Pub/Sub for durability.
2. **No subscriber isolation** — slow subscribers shouldn't slow down others; each subscriber should have its own queue/offset
3. **Schema-less events** — as the event system grows, add a [schema registry](../09-Data-Serialization-and-Schema-Evolution/README.md) (Confluent Schema Registry for Kafka); breaking changes in event shape break all subscribers silently
4. **Thundering herd** — a single high-traffic event triggers 20 subscribers simultaneously, all hammering the same database; use [rate limiting](../07-Rate-Limiting/README.md) at the subscriber level
5. **Runaway consumer lag** — monitor consumer group lag in Kafka; a lagging consumer may eventually OOM trying to catch up
6. **Not [idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md) subscribers** — at-least-once delivery applies here too; subscribers must handle duplicate events

---

## 🎤 Interview Tips

- **"Design a notification system"** — publisher pushes events to an SNS topic; SQS queues fan out to email, SMS, push notification workers
- **"What's the difference between a queue and pub/sub?"** — queue: one consumer per message; pub/sub: all subscribers per message (fan-out)
- **"Why use Kafka instead of RabbitMQ?"** — Kafka retains events for replay, handles much higher throughput, and supports consumer groups reading independently
- **"How does a new service catch up on past events?"** — Kafka lets consumers seek to any offset; impossible with traditional queues
- **"What happens if a subscriber is slow?"** — in pull model (Kafka), it falls behind but doesn't affect others; in push model, backpressure must be managed

---

## 📝 TL;DR

- Pub/Sub = publisher → topic → all subscribers (fan-out, each gets a copy)
- Message Queue = producer → queue → one consumer (work distribution)
- Use pub/sub for event-driven architectures where one event triggers many services
- Kafka = durable, replayable log; SNS/Google Pub/Sub = managed fan-out; Redis = in-memory fire-and-forget
- SNS + SQS is the standard AWS fan-out pattern (SNS fans out, SQS makes it durable)
- Subscribers must be idempotent; monitor consumer lag; use a schema registry for large systems

---

## 🧪 Test Yourself

1. You publish an `OrderPlaced` event. Five services need to react. Why is pub/sub better than calling each service directly?
2. What is the key difference between a message queue and pub/sub?
3. Redis Pub/Sub vs Kafka — when would you choose each?
4. What is consumer lag in Kafka, and why does it matter?
5. Your inventory service is deployed and needs to process all historical `OrderPlaced` events from the past 7 days. Which platform supports this, and why?
6. Why is the SNS + SQS combination popular on AWS?

---

## 📚 Further Reading

- [Apache Kafka Documentation](https://kafka.apache.org/documentation/)
- [Google Cloud Pub/Sub Overview](https://cloud.google.com/pubsub/docs/overview)
- [AWS SNS + SQS Fan-Out Pattern](https://docs.aws.amazon.com/sns/latest/dg/sns-sqs-as-subscriber.html)
- [The Log — Jay Kreps (LinkedIn)](https://www.linkedin.com/blog/engineering/distributed-systems/log-what-every-software-engineer-should-know-about-real-time-datas-unifying)
- [Kafka Deep Dive → Level 7](../../Level-07-Big-Data-and-Specialized/02-Stream-Processing/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [Message Queues](../04-Message-Queues/README.md) · 🏠 [Level 3 — Communication](../README.md) · ➡️ **Next:** [WebSockets and Real-Time Communication](../06-WebSockets-and-Realtime/README.md)

🧩 **See it applied in:** [06 · Twitter/X News Feed](../../Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md) · [25 · Live Streaming (Twitch / YouTube Live)](../../Bonus-Real-World-Architectures/25-Live-Streaming/README.md) · [29 · Nearby Friends / Proximity](../../Bonus-Real-World-Architectures/29-Nearby-Friends-Proximity/README.md)

<!-- nav:end -->
