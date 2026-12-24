# Message Queues

> A message queue is a durable, asynchronous communication channel that decouples producers (senders) from consumers (receivers), letting each operate at its own pace.

**Level:** 3 · **Topic:** 4 · **Prerequisites:** [API Design & REST](../01-API-Design-REST/README.md), [gRPC and RPC](../03-gRPC-and-RPC/README.md)

---

## 🎯 The Problem

Your e-commerce service processes orders. On Black Friday, 50,000 orders arrive per second. Your payment service can only handle 5,000 per second. With direct synchronous calls:
- The order service times out waiting for payment
- Payment service crashes under load
- Orders are lost

You need a **buffer**: store the work, process it at the rate the consumer can handle, and never lose a message even if the consumer is temporarily down.

---

## 🌍 Real-World Analogy

Think of a **ticket queue at a government office**. Citizens (producers) take a number and sit down. The desk clerks (consumers) call numbers one at a time. Citizens don't need to wait at the counter; they can browse their phone. If a clerk goes on break, the queue holds the numbers — no work is lost. New desks can open (scale out) without changing how citizens take numbers. This is exactly what a message queue does for services.

---

## 🧠 Core Idea

A message queue sits between two services:

```
Producer → [Message Queue] → Consumer
```

The producer **pushes** messages to the queue and immediately returns. The consumer **pulls** messages when it's ready. Neither service knows about the other's timing, language, or implementation.

Key properties:
- **Decoupling** — producer and consumer are independent; either can restart without losing messages
- **Buffering** — absorbs traffic spikes; consumer processes at a sustainable rate
- **Durability** — messages are stored on disk; survive crashes
- **Retry / resilience** — failed processing → message goes back to queue for retry

---

## 📊 How It Works

### Basic Async Flow

```mermaid
sequenceDiagram
    participant P as Producer<br/>(Order Service)
    participant Q as Message Queue<br/>(RabbitMQ / SQS)
    participant C1 as Consumer 1<br/>(Payment Worker)
    participant C2 as Consumer 2<br/>(Payment Worker)
    participant DLQ as Dead-Letter Queue

    P->>Q: send(order_id=789, amount=49.99)<br/>[returns immediately — async]
    Note over P: Producer is free to handle next request

    C1->>Q: poll() → receives order 789
    Note over Q: Message hidden<br/>from C2 (visibility<br/>timeout: 30s)
    C1->>C1: process payment...
    alt Success
        C1->>Q: acknowledge (delete message)
    else Failure (retry 3×)
        C1-->>Q: nack / timeout expires
        Q->>DLQ: move to Dead-Letter Queue
        Note over DLQ: Alert the on-call engineer
    end

    C2->>Q: poll() → receives order 790
    C2->>C2: process payment...
```

*Caption: Notice that the producer returns immediately, a received message is hidden from other consumers until it is acknowledged or its timeout runs out, and repeated failures divert it to the dead-letter queue.*

### Visibility Timeout

When a consumer receives a message, the queue **hides** it from other consumers for a configurable period (e.g., 30 seconds). This prevents double-processing. If the consumer doesn't acknowledge within the timeout (crash/slow), the message becomes visible again for another consumer to pick up.

```
[Message Visible] → Consumer polls → [Message Hidden: 30s]
                                            ↓
                     ACK received → [Deleted]     OR     Timeout → [Visible again]
```

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: A Worker Crashes, the Order Survives

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/04-Message-Queues/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**All goes well.** Two orders need to be paid. The order service puts them into a queue and moves on.

1. **Send order 789.** The order service puts order 789 into the queue and is done. It does not wait for the payment.
2. **Send order 790.** It is already free for the next order. The messages wait safely in the queue.
3. **Worker 1 takes 789.** Worker 1 asks for work and gets order 789. The queue hides that message from everyone else for 30 seconds, but does not delete it.
4. **Worker 2 takes 790.** Worker 2 asks and gets the other one. Each message goes to one worker at a time, so more workers get more done.
5. **789 is acknowledged.** The payment went through, so worker 1 sends an acknowledgement. Only now is the message deleted.
6. **790 is acknowledged.** The same for order 790. The queue is empty again.

*Why does the queue wait for an acknowledgement before it deletes a message?* Handing a message over does not mean that the work is done. Until the worker confirms it, the queue keeps the message and only hides it. If the worker dies halfway, the message is still there for another one.

**A worker crashes.** One order is waiting. The worker that picks it up will not finish it.

1. **Worker 1 takes 789.** Worker 1 asks for work and gets order 789. The queue hides the message and starts a 30 second timer.
2. **Worker 1 crashes.** Halfway through, worker 1 dies. Its acknowledgement will never arrive.
3. **The 30 seconds run out.** The queue has waited 30 seconds and heard nothing. It makes the message visible again.
4. **Worker 2 takes over.** Worker 2 asks for work and gets the same message. The timer starts again.
5. **789 is acknowledged.** Order 789 is paid, although the first worker died. Only now is the message deleted.

*Worker 1 may have charged the card just before it died. Why does that force you to make the handler idempotent?* The queue cannot see how far a dead worker got, so it delivers the message again to be safe. That is at-least-once delivery: nothing gets lost, but something may be done twice. An idempotent handler makes the second run harmless. Here it sends the order id to the payment provider as an idempotency key, and a second charge with the same key is ignored.

**A message keeps failing.** This order has a defect: every worker that touches it fails.

1. **The first try fails.** Worker 1 cannot process order 789 and hands it back.
2. **Retry 1 fails.** The message is available again. Worker 2 gets it, tries and fails too.
3. **Retries 2 and 3 fail.** Two more retries, two more failures. Each one costs a worker time that healthy orders need.
4. **Set it aside.** After three retries the message moves to the dead-letter queue, and everything else keeps flowing.
5. **Raise an alert.** An alert goes to the engineer on call, who can look at the message, fix the cause and replay it.

*Why is a message that always fails a danger to all the healthy ones?* Without a limit it returns to the queue after every failure, forever. Workers keep picking it up and get nothing done with it, while healthy orders wait. Moving it aside after a few tries keeps the queue flowing, and the alert makes sure that somebody looks at it.

</details>

<!-- flow:end -->

---

## 🔧 Delivery Guarantees

| Guarantee | What It Means | Risk | Use Case |
|-----------|--------------|------|---------|
| **At-most-once** | Delivered 0 or 1 times | Messages can be lost | Metrics, telemetry |
| **At-least-once** | Delivered 1+ times | Duplicate messages possible | Most business logic (make idempotent) |
| **Exactly-once** | Delivered exactly 1 time | Complex, expensive | Financial transactions |

**Reality:** Most queues give you at-least-once. Design your consumers to be **idempotent** (processing the same message twice has the same effect as once). Example: use `order_id` as the database primary key — inserting twice is a no-op.

```mermaid
sequenceDiagram
    participant Q as Queue
    participant C as Consumer

    Note over Q,C: At-most-once: acknowledge first, then process
    Q->>C: message
    C->>Q: ack
    Note over C: crashes while processing, the message is gone

    Note over Q,C: At-least-once: process first, then acknowledge
    Q->>C: message
    Note over C: crashes before sending the ack
    Q->>C: same message again (redelivery)
    C->>Q: ack after processing
    Note over C: handled twice, harmless only if the handler is idempotent
```

*Caption: The only difference between the two guarantees is when the consumer acknowledges: before doing the work (it may be lost) or after (it may be repeated).*

See also: [Level 4 Idempotency and Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)

---

## 🔧 Ordering

| Queue Type | Ordering Guarantee | Notes |
|-----------|-------------------|-------|
| **Standard** (AWS SQS default) | Best-effort (not strict) | Higher throughput, may reorder |
| **FIFO** (AWS SQS FIFO, RabbitMQ with single consumer) | Strict FIFO | Lower throughput (SQS FIFO: 300 msg/s, 3,000 with batching, unless high-throughput mode) |
| **Partitioned** (Kafka) | Per-partition order | Scale + order; same key → same partition |

---

## 🔧 Competing Consumers Pattern

Multiple consumers read from the **same queue** — each message goes to exactly one consumer. This is horizontal scaling of workers:

```mermaid
graph LR
    P[Producer] --> Q[(Queue)]
    Q --> C1[Consumer 1]
    Q --> C2[Consumer 2]
    Q --> C3[Consumer 3]

    style P fill:#d4edda,color:#000
    style Q fill:#d1ecf1,color:#000
    style C1 fill:#fff3cd,color:#000
    style C2 fill:#fff3cd,color:#000
    style C3 fill:#fff3cd,color:#000
```

*Caption: Competing consumers: each message is delivered to exactly one of the workers, so adding workers raises throughput without changing the producer.*

Add more consumers during a spike, remove them when load drops. The queue doesn't care how many consumers are running.

---

## 🔧 Dead-Letter Queue (DLQ)

A DLQ captures messages that repeatedly fail processing (e.g., after 3 retries). Instead of retrying forever (or losing the message), you:
1. Move it to DLQ
2. Alert the on-call engineer
3. Inspect and replay manually or with a fix

Without a DLQ, a "poison message" (one that always causes a crash) loops forever and blocks the queue.

---

## 🏢 Real-World Examples

**RabbitMQ** — open-source AMQP broker. Used by companies like Instagram (early architecture), Reddit, and many fintech firms. Supports complex routing (topic exchanges, fanout, direct).

**AWS SQS (Simple Queue Service)** — fully managed, infinite scale, per-message pricing. Used by Amazon's own order pipeline. Standard (best-effort) and FIFO variants. Visibility timeout: 0–12 hours.

**Azure Service Bus** — Microsoft's managed queue with sessions (ordered delivery per group), dead-lettering, and scheduled delivery.

**Celery + Redis/RabbitMQ** — popular task queue for Python web apps. Django/Flask push background jobs (email, image resize) to Celery workers.

---

## ⚖️ Trade-offs

| Concern | Message Queue | Direct (Sync) RPC |
|---------|--------------|-------------------|
| Coupling | ✅ Loose (producer doesn't know consumer) | ❌ Tight (must be up at same time) |
| Latency | ❌ Higher (async, not instant) | ✅ Lower (direct call) |
| Throughput | ✅ Smooths spikes | ❌ Consumer must keep up |
| Reliability | ✅ Durable, retry built-in | ❌ Caller must implement retries |
| Complexity | ❌ Extra infrastructure to run | ✅ Simple function call |
| Ordering | ❌ Hard in distributed queues | ✅ Inherent in single call chain |
| [Observability](../../Level-06-Scale-and-Reliability/01-Observability/README.md) | ❌ Need to trace across systems | ✅ Single call stack |

---

## ✅ When to Use Message Queues / ❌ When NOT to Use

**Use message queues when:**
- Work is **time-consuming** and the caller doesn't need an immediate result (image processing, email, report generation)
- You need to **smooth traffic spikes** without scaling the consumer to peak capacity
- Two services are **independently deployable** and you want them to stay decoupled
- You need **retry semantics** without building that logic yourself
- The consumer might be **temporarily unavailable** (maintenance, crash)

**Don't use message queues when:**
- You need a **synchronous response** (user waiting for a search result)
- **Fan-out to many subscribers** is the goal → use Pub/Sub ([05-Pub-Sub](../05-Pub-Sub/README.md))
- The workload is tiny and latency matters more than resilience

---

## ⚠️ Common Pitfalls

1. **Non-idempotent consumers** — at-least-once delivery means duplicates happen; always design for idempotency
2. **Ignoring the DLQ** — messages silently fail forever without a DLQ and alerting
3. **Visibility timeout too short** — if processing takes 45s and timeout is 30s, the message is re-delivered while still being processed → duplicate
4. **Message too large** — SQS limit is 1 MiB (256 KB before August 2025); store large payloads in S3 and put the S3 key in the message
5. **No backpressure awareness** — if producers outpace consumers indefinitely, the queue grows unboundedly; set queue depth alarms
6. **Ordering assumptions** — standard queues don't guarantee order; don't assume FIFO without a FIFO queue
7. **Not monitoring queue depth** — a growing queue is the first sign of consumer slowness; alert on it

---

## 🎤 Interview Tips

- **"How do you handle a payment service that's temporarily down?"** — buffer orders in a message queue; payment service pulls when it's back up; no orders lost
- **"What is a Dead-Letter Queue?"** — captures messages that fail repeatedly; prevents poison messages from looping; used for alerting and manual inspection
- **"Difference between at-least-once and exactly-once?"** — at-least-once may replay duplicates; exactly-once requires distributed coordination (expensive); design consumers to be idempotent instead
- **"How do you scale message processing?"** — add more consumers (competing consumers pattern); queue distributes work automatically
- **"Queue vs Pub/Sub?"** — queue: one consumer gets each message; pub/sub: all subscribers get each message (fan-out)

---

## 📝 TL;DR

- Message queues decouple producers from consumers via an async, durable buffer
- Producer sends and forgets; consumer pulls when ready — neither depends on the other being live
- At-least-once is the practical standard; design consumers to be **idempotent**
- Visibility timeout keeps two workers from handling a message at the same time; DLQ captures permanently failing messages
- Competing consumers = horizontal scaling of workers; each message goes to one worker
- Use queues for async work, spike absorption, and resilience; use Pub/Sub for fan-out to many receivers

---

## 🧪 Test Yourself

1. On Black Friday, orders arrive 10× faster than the payment service can process them. How does a message queue help?
2. What is a visibility timeout and why does it exist?
3. A message causes the consumer to crash every time. What happens without a DLQ? What happens with one?
4. Your consumer sends a confirmation email on each message. The queue delivers the same message twice due to a retry. What problem arises, and how do you fix it?
5. How does the competing consumers pattern enable horizontal scaling?
6. When would you choose pub/sub over a message queue?

---

## 📚 Further Reading

- [AWS SQS Documentation](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html)
- [RabbitMQ Tutorials](https://www.rabbitmq.com/tutorials)
- [Enterprise Integration Patterns — Messaging](https://www.enterpriseintegrationpatterns.com/patterns/messaging/MessagingChannelsIntro.html)
- [Idempotency and Exactly-Once](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [gRPC and RPC](../03-gRPC-and-RPC/README.md) · 🏠 [Level 3 — Communication](../README.md) · ➡️ **Next:** [Pub/Sub (Publish/Subscribe)](../05-Pub-Sub/README.md)

🧩 **See it applied in:** [04 · Notification Service](../../Bonus-Real-World-Architectures/04-Notification-Service/README.md) · [05 · Web Crawler](../../Bonus-Real-World-Architectures/05-Web-Crawler/README.md) · [06 · Twitter/X News Feed](../../Bonus-Real-World-Architectures/06-News-Feed-Twitter/README.md) · [08 · WhatsApp](../../Bonus-Real-World-Architectures/08-WhatsApp-Chat/README.md) · [12 · Food Delivery (DoorDash / Swiggy)](../../Bonus-Real-World-Architectures/12-Food-Delivery/README.md) · [19 · Distributed Message Queue](../../Bonus-Real-World-Architectures/19-Distributed-Message-Queue/README.md) · [21 · Distributed Job Scheduler](../../Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md) · [24 · Stock Exchange](../../Bonus-Real-World-Architectures/24-Stock-Exchange/README.md) · …and 3 more in the [designs index](../../Bonus-Real-World-Architectures/README.md)

<!-- nav:end -->
