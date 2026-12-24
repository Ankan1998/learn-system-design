# Load Balancing

> A **load balancer** is a component that sits in front of multiple servers and distributes incoming requests among them so that no single server gets overwhelmed.

**Level:** 1 · **Topic:** 2 · **Prerequisites:** [Scalability](../01-Scalability/README.md) · [Network Protocols](../../Level-00-Foundations/04-Network-Protocols/README.md)

---

## 🎯 The Problem

You've horizontally scaled your app to 5 servers. But how does a user's request know which server to go to? Without a traffic director, all requests might hit Server 1 while Servers 2–5 sit idle. Or worse, if Server 1 crashes, users get errors even though 4 healthy servers are waiting.

You need something to:
1. Distribute traffic evenly (or intelligently)
2. Detect failed servers and stop sending them traffic
3. Present a single address to the outside world

That something is a **load balancer**.

---

## 🌍 Real-World Analogy

Think of a bank with 10 teller windows. A greeter at the door watches which windows are busy and directs each customer to the shortest queue. If a teller goes on break, the greeter stops sending customers there. The customer never needs to know how many tellers are working — they just walk up to the greeter.

The greeter is your load balancer.

---

## 🧠 Core Idea

### What a Load Balancer Does

A load balancer receives requests from clients and forwards them to a pool of backend servers (also called an **upstream** or **server pool**). To the client, it looks like there's only one server — the load balancer's IP. This hides the entire backend fleet.

Core responsibilities:
- **Traffic distribution** — spread requests across healthy servers
- **Health checking** — probe servers periodically; remove unhealthy ones from rotation
- **SSL/TLS termination** — decrypt HTTPS at the LB so backend servers handle plain HTTP (cheaper)
- **Session persistence** — optionally route a user's requests to the same server (sticky sessions)

### Layer 4 vs Layer 7

This is the most important distinction. Load balancers operate at different layers of the network stack:

**Layer 4 (Transport Layer):**
- Routes based on IP address and TCP/UDP port only
- Never looks at request content (HTTP headers, paths, cookies)
- Very fast — minimal CPU overhead; can handle millions of connections
- Can load-balance *any* TCP/UDP protocol (not just HTTP)

**Layer 7 (Application Layer):**
- Understands HTTP/HTTPS — can inspect URL paths, headers, cookies, method
- Enables **content-based routing**: `/api` → API servers, `/images` → static servers
- Enables **A/B testing**: send 10% of traffic to the new version
- Slightly more overhead but far more powerful for web traffic

---

## 📊 How It Works

### Basic Fan-Out

```mermaid
flowchart LR
    C1[Client A] --> LB
    C2[Client B] --> LB
    C3[Client C] --> LB

    LB[Load Balancer<br/>lb.example.com<br/>203.0.113.10]

    LB --> S1[Server 1<br/>10.0.0.1]
    LB --> S2[Server 2<br/>10.0.0.2]
    LB --> S3[Server 3<br/>10.0.0.3]

    S1 & S2 & S3 --> DB[(Shared<br/>Database)]

    style LB fill:#b3e5fc,color:#000
    style S1 fill:#c8e6c9,color:#000
    style S2 fill:#c8e6c9,color:#000
    style S3 fill:#c8e6c9,color:#000
    style DB fill:#ffe0b2,color:#000
```

*Caption: Clients see only the load balancer's IP. Servers share a database and a cache (not shown). Adding Server 4 is transparent to clients.*

---

### Layer 7 Content Routing

```mermaid
flowchart LR
    C[Client Request<br/>GET /api/users] --> LB7

    LB7[L7 Load Balancer<br/>Inspects URL path]

    LB7 -->|path /api/*| API1[API Server 1]
    LB7 -->|path /api/*| API2[API Server 2]
    LB7 -->|path /static/*| ST1[Static Server 1]
    LB7 -->|path /static/*| ST2[Static Server 2]
    LB7 -->|path /ws/*| WS1[WebSocket Server]

    style LB7 fill:#ce93d8,color:#000
    style API1 fill:#c8e6c9,color:#000
    style API2 fill:#c8e6c9,color:#000
    style ST1 fill:#ffe0b2,color:#000
    style ST2 fill:#ffe0b2,color:#000
    style WS1 fill:#b3e5fc,color:#000
```

*Caption: A Layer 7 load balancer can route to different server pools based on URL path, headers, or any HTTP attribute.*

---

### Redundant Load Balancers (Active-Passive)

```mermaid
flowchart TD
    CLIENT[Client] -.->|"1 · asks once for the address"| DNS[DNS<br/>answers with the VIP<br/>203.0.113.10]
    CLIENT -->|"2 · sends requests"| VIP[Virtual IP<br/>203.0.113.10<br/>floating address]

    VIP --> ACTIVE[Active LB<br/>Handles all traffic]
    VIP -. Failover .-> PASSIVE[Passive LB<br/>Monitors active<br/>Ready to take over]

    ACTIVE --> S1[Server 1]
    ACTIVE --> S2[Server 2]
    ACTIVE --> S3[Server 3]

    style ACTIVE fill:#c8e6c9,color:#000
    style PASSIVE fill:#ffe0b2,color:#000
    style VIP fill:#b3e5fc,color:#000
```

*Caption: Active-passive HA. If the Active LB fails, the Passive LB claims the Virtual IP and takes over — typically within 1–3 seconds via VRRP or keepalived.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Taking Turns and Taking Over

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-01-Building-Blocks/02-Load-Balancing/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Taking turns.** Three servers run the same app. This load balancer uses round robin: server 1, 2, 3, and then from the start again.

1. **The first request.** The client only talks to the load balancer. It does not know that server 1 did the work.
2. **The next two.** Request 2 goes to server 2 and request 3 to server 3. Now every server has had one turn.
3. **One slow request.** The turns start again. Request 4 is done quickly, but request 5 is a big report and keeps server 2 busy for a long time.
4. **Requests 6, 7 and 8.** Round robin only counts turns. Request 8 now shares the busy server, while server 1 and server 3 are free.

*When is round robin a good choice, and when not?* It is good when all requests need about the same work, because equal turns then mean equal load. If some take much longer, or connections stay open for hours, “least connections” fits better. It picks the server with the fewest open connections.

**A server crashes.** The load balancer keeps a list of servers it may use. At the moment all three are on it.

1. **Are you healthy?** Every few seconds the load balancer asks each server for its health. All three answer.
2. **One request is lost.** The load balancer does not know about the crash yet. It sends the request to server 2, and the client gets an error.
3. **The health checks fail.** After a few failed checks in a row, the load balancer takes server 2 off its list.
4. **Two servers carry on.** New requests only go to server 1 and server 3. The clients still use the same address and get their answers.
5. **Server 2 comes back.** Server 2 has restarted and passes its checks, so it is on the list again. It is best to begin with a few requests, until it has warmed up.

*Why does one failed check not take a server off the list?* A check can fail by accident, for example when a packet gets lost. Then a healthy server would be missing, and the others would have to do its work. Waiting for more failures is safer, but it also means a few more seconds of errors.

**The balancer fails.** All traffic goes through one load balancer. A second one stands by. The clients know a single address, 203.0.113.10.

1. **One works, one watches.** Balancer 1 handles all traffic. Balancer 2 only watches whether balancer 1 is still alive.
2. **Balancer 1 dies.** Both servers are healthy, but nobody can reach them. Balancer 2 no longer hears from balancer 1.
3. **The address moves.** Balancer 2 takes over 203.0.113.10. This is a virtual IP, an address that can move from one machine to another.
4. **The traffic flows again.** The switch usually takes 1 to 3 seconds. The clients did not have to change anything.

*Why does the address move, instead of a change in DNS?* Browsers and DNS servers remember an address for a while, often for minutes. Until then they would keep calling the dead machine. When the address itself moves, no client has to learn anything new.

</details>

<!-- flow:end -->

---

## 🔧 Types / Variations / Strategies

### Load-Balancing Algorithms

| Algorithm | How It Works | Best For | Watch Out |
|-----------|-------------|----------|-----------|
| **Round Robin** | Requests go to servers 1→2→3→1→2→3... | Uniform request weight | Bad if some requests are 100x heavier |
| **Weighted Round Robin** | Same, but Server 1 gets 2x the requests of Server 2 | Mixed server sizes | Weights need tuning as fleet changes |
| **Least Connections** | Route to the server with the fewest open connections | Long-lived connections (streaming, [WebSocket](../../Level-03-Communication/06-WebSockets-and-Realtime/README.md)) | Slight overhead to track connection counts |
| **Least Response Time** | Route to the server that replies fastest | Latency-sensitive APIs | Adds monitoring overhead |
| **IP Hashing** | Hash client IP → always the same server | Stateful servers (avoid sticky sessions) | Poor distribution if many clients share a NAT IP |
| **[Consistent Hashing](../../Level-02-Data-Layer/08-Consistent-Hashing/README.md)** | Hash a key (user ID, URL) to a point on a ring | Caches, stateful routing, minimal redistribution on resize | More complex to implement |
| **Random** | Pick a random server | Simple, surprisingly effective | No awareness of load |

### L4 vs L7 Comparison

| Feature | L4 (Transport) | L7 (Application) |
|---------|---------------|------------------|
| Inspects | IP + Port | HTTP headers, URL, cookies, body |
| Speed | Very fast | Slightly slower |
| SSL termination | No (passes through) | Yes |
| Content-based routing | No | Yes |
| A/B testing | No | Yes |
| Health check | TCP connect | HTTP GET /health |
| Examples | AWS NLB, HAProxy (TCP mode) | AWS ALB, Nginx, HAProxy (HTTP mode) |

### Sticky Sessions

By default, the same user can hit a different server on each request. **Sticky sessions** (or session affinity) ensure a user always lands on the same server:

- **Cookie-based:** LB injects a cookie (e.g., `AWSALB`) that encodes which server to use
- **IP-based:** Hash the client IP (less reliable — NAT, mobile networks change IPs)

Sticky sessions solve stateful apps without re-architecting them, but they defeat the purpose of load balancing. The better fix: externalize state (see [Stateless vs Stateful](../07-Stateless-vs-Stateful/README.md)).

---

## 🏢 Real-World Examples

### Nginx

Nginx is the world's most popular web server and reverse proxy. As a load balancer it supports:
- Round-robin (default), least-connections, IP hash
- Health checks (Nginx Plus only for active checks; open-source uses passive)
- SSL termination and HTTP/2 support
- Used by Dropbox, Netflix, WordPress.com, GitHub

### HAProxy

HAProxy is purpose-built for high-availability load balancing. At 2M+ HTTP requests per second on a single machine (in its makers' own 2021 benchmark), it's common in financial services and gaming:
- Extremely reliable, low latency
- Supports both L4 and L7
- Used by GitHub, Instagram, Stack Overflow, Reddit

### AWS Elastic Load Balancer

AWS offers three tiers:
- **CLB** (Classic) — legacy, L4+L7, avoid for new projects
- **NLB** (Network LB) — L4, millions of requests/second, ultra-low latency (~100 µs), static IP
- **ALB** (Application LB) — L7, path/header routing, WebSocket, HTTP/2, best for web apps

---

## ⚖️ Trade-offs

| | Pros | Cons |
|--|------|------|
| **Load Balancer in general** | Single entry point, fault tolerance, easy to scale | New component to manage; can itself become a bottleneck or single point of failure |
| **L4** | Extremely fast, protocol-agnostic | No application-level features |
| **L7** | Rich routing rules, A/B, SSL offload | Higher CPU per connection, more to configure |
| **Round Robin** | Dead simple | Uneven if requests vary in cost |
| **Sticky Sessions** | Keeps stateful apps working | Defeats load distribution; can overload one server |
| **Consistent Hashing** | Minimal redistribution when servers change | More complex, potential hot spots |

---

## ✅ When to Use / ❌ When NOT to Use

**Use a Load Balancer When:**
- You have more than one server handling the same service
- You need zero-downtime deployments (drain traffic off one server, update it, add it back)
- You need health checking and automatic failover
- You want SSL termination centralized

**L4 When:**
- You're balancing non-HTTP traffic (databases, game servers, custom TCP protocols)
- You need raw throughput with minimal latency

**L7 When:**
- You want to route `/api`, `/static`, `/ws` to different pools
- You need A/B testing, header-based routing, or request rewriting

**Don't Need a Load Balancer When:**
- You have a single server (you need high availability first)
- Traffic is very low and one server handles it fine — add complexity only when needed

---

## ⚠️ Common Pitfalls

1. **The load balancer as a single point of failure:** A load balancer that isn't itself redundant (active-passive or active-active pair) just moves the SPOF from the app server to the LB. Always deploy LBs in pairs.

2. **Health checks that are too shallow:** A health check that only tests TCP connect (or returns a static `200 OK`) might return success even if the app is in a broken state (DB connections exhausted, deadlock). Use a `/health` endpoint that checks real dependencies.

3. **Sticky sessions hiding state problems:** If you're using sticky sessions because your app is stateful, you've papered over the problem. When that server goes down, those users lose their sessions anyway.

4. **Forgetting the load balancer's own bandwidth ceiling:** A 10 Gbps NIC on your LB limits you to 10 Gbps of total throughput regardless of how many backend servers you add. Plan accordingly.

5. **Thundering herd on server restart:** When a server restarts and rejoins the pool, the LB sends it traffic immediately. If the app takes 30 seconds to warm up (JVM, cache warm-up), those first requests all fail. Use **slow-start** configuration in HAProxy/Nginx.

---

## 🎤 Interview Tips

- **Start with the "why":** "A load balancer lets us scale horizontally and eliminates the app server as a single point of failure."
- **Distinguish L4 vs L7 confidently:** This question is very common. Say "L4 routes by IP/port, never reads HTTP; L7 understands HTTP and can route by path, header, or cookie."
- **Name real algorithms and their trade-offs:** Don't just say "round-robin." Add "...but for WebSocket connections I'd use least-connections because connections are long-lived."
- **Always mention health checks:** A load balancer without health checks is just traffic splitting. Health checks are what make it fault-tolerant.
- **Bring up HA for the LB itself:** Shows you think in systems — the question "but what if the load balancer fails?" is a common follow-up.

---

## 📝 TL;DR

- A load balancer distributes traffic across a fleet of servers and removes unhealthy ones from rotation.
- **L4** is faster and protocol-agnostic; **L7** understands HTTP and enables rich routing.
- Common algorithms: round-robin (simple), least-connections (long connections), consistent hashing (caches/stateful).
- **Sticky sessions** keep stateful apps working but defeat load distribution — prefer externalizing state.
- Always deploy load balancers in an **active-passive** (or active-active) pair — a single LB is a new SPOF.

---

## 🧪 Test Yourself

1. What is the difference between an L4 and an L7 load balancer? Give one thing each can do that the other cannot.
2. You're building a WebSocket chat app. Which load-balancing algorithm would you choose and why?
3. Your app has sticky sessions enabled. One of the four app servers crashes. What happens to users who were pinned to it?
4. What is "slow-start" in the context of load balancing, and when is it needed?
5. You have 3 servers: Server A (8 vCPU) and Servers B, C (2 vCPU each). How would you configure weighted round-robin?

---

## 📚 Further Reading

- [HAProxy — Load Balancing and the Right Distribution Algorithm for You](https://www.haproxy.com/blog/fundamentals-load-balancing-and-the-right-distribution-algorithm-for-you)
- [Nginx Load Balancing Guide](https://docs.nginx.com/nginx/admin-guide/load-balancer/http-load-balancer/)
- [AWS: Choosing a Load Balancer](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/load-balancer-types.html)

---

<!-- nav:start -->

⬅️ **Previous:** [Scalability](../01-Scalability/README.md) · 🏠 [Level 1 — Building Blocks](../README.md) · ➡️ **Next:** [Caching](../03-Caching/README.md)

🧩 **See it applied in:** [01 · URL Shortener](../../Bonus-Real-World-Architectures/01-URL-Shortener/README.md) · [07 · Instagram](../../Bonus-Real-World-Architectures/07-Instagram/README.md) · [08 · WhatsApp](../../Bonus-Real-World-Architectures/08-WhatsApp-Chat/README.md) · [14 · Google Drive / Dropbox](../../Bonus-Real-World-Architectures/14-Google-Drive-Dropbox/README.md) · [15 · Google Maps](../../Bonus-Real-World-Architectures/15-Google-Maps/README.md) · [26 · Unique ID Generator](../../Bonus-Real-World-Architectures/26-Unique-ID-Generator/README.md) · [30 · Video Conferencing (Zoom / Google Meet)](../../Bonus-Real-World-Architectures/30-Video-Conferencing/README.md)

<!-- nav:end -->
