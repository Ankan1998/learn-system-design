# WebSockets and Real-Time Communication

> WebSockets provide a persistent, full-duplex communication channel over a single TCP connection, enabling servers to push data to clients instantly without repeated HTTP requests.

**Level:** 3 · **Topic:** 6 · **Prerequisites:** [API Design & REST](../01-API-Design-REST/README.md), [HTTP & HTTPS](../../Level-00-Foundations/06-HTTP-and-HTTPS/README.md)

---

## 🎯 The Problem

HTTP is fundamentally request/response: the **client always speaks first**, the server only answers when asked. But modern apps need data delivered the moment it changes:

- A Slack message arrives from a colleague
- A stock price ticks to $142.37
- A chess opponent makes their move
- A Google Doc collaborator types "Hello"

Polling every second technically works, but wastes bandwidth, adds latency, and hammers servers. You need a way for the **server to push data to the client** when something happens.

---

## 🌍 Real-World Analogy

**Polling** is like calling your friend every 5 minutes to ask "did the pizza arrive?" You're burning time and their patience.

**Long polling** is like calling and staying on hold until the pizza arrives — better, but the line is still awkward.

**WebSockets** is like setting up a walkie-talkie. Once you've established the connection, either side can talk whenever they have something to say, instantly, without redialing.

---

## 🧠 Core Idea — The Real-Time Spectrum

There is a spectrum of techniques, from simplest to most capable:

| Technique | Direction | Protocol | Latency | Complexity |
|-----------|-----------|----------|---------|------------|
| **Short Polling** | Client → Server (repeated) | HTTP | High (~poll interval) | Low |
| **Long Polling** | Client → Server (blocked) | HTTP | Medium | Low–Medium |
| **Server-Sent Events (SSE)** | Server → Client only | HTTP | Low | Low |
| **WebSockets** | Full-duplex (both ways) | WS/WSS | Very low | Medium |

---

## 📊 How Each Technique Works

### Short Polling

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: GET /messages (t=0s)
    S-->>C: [] (no new messages)
    Note over C: wait 5s
    C->>S: GET /messages (t=5s)
    S-->>C: [] (no new messages)
    Note over C: wait 5s
    C->>S: GET /messages (t=10s)
    S-->>C: [] (no new messages)
    Note over S: Message arrives at t=12s
    Note over C: wait 5s
    C->>S: GET /messages (t=15s)
    S-->>C: [{msg: "Hello!"}]
```

*Caption: Notice that most polls come back empty, and a new message can wait up to a full polling interval before the client sees it. This one arrives at 12 s and is seen at 15 s.*

- Simple to implement — just `setInterval(() => fetch('/messages'), 5000)`
- Wasted requests (99% return empty)
- Up to 5s delay for new messages

### Long Polling

```mermaid
sequenceDiagram
    participant C as Client
    participant S as Server
    C->>S: GET /messages?wait=30s
    Note over S: Hold connection<br/>open, wait for a<br/>message...
    Note over S: Message arrives at t=12s
    S-->>C: [{msg: "Hello!"}]
    C->>S: GET /messages?wait=30s (immediately reconnects)
```

*Caption: The server holds the request open until a message arrives, answers at once (the same message is now seen at 12 s, not 15 s), and the client immediately opens the next waiting request.*

- Lower latency than polling
- Server must hold many open connections (expensive on threads-per-connection servers)
- Works everywhere; was the technique behind early Gmail chat

### Server-Sent Events (SSE)

A persistent HTTP response where the server keeps streaming `data:` lines. Client uses the `EventSource` API.

```
GET /stream HTTP/1.1
# Server response:
Content-Type: text/event-stream

data: {"price": 142.37}

data: {"price": 142.41}

data: {"price": 141.98}
```

- **Server → client only** (no client-to-server messages over same connection)
- Automatic reconnection built into the browser `EventSource` API
- Works over HTTP/1.1 and HTTP/2; proxies/CDNs handle it well
- Perfect for: live dashboards, news feeds, score updates

### WebSockets — Full Duplex

The WebSocket **handshake** starts as an HTTP request and upgrades:

```mermaid
sequenceDiagram
    participant C as Client (Browser)
    participant S as WebSocket Server

    C->>S: GET /chat HTTP/1.1<br/>Upgrade: websocket<br/>Connection: Upgrade<br/>Sec-WebSocket-Key: dGhl...

    S-->>C: HTTP/1.1 101 Switching Protocols<br/>Upgrade: websocket<br/>Sec-WebSocket-Accept: s3pPL...

    Note over C,S: TCP connection stays open — now it's a WebSocket

    C->>S: {"type":"message","text":"Hello!"}
    S->>C: {"type":"message","user":"Alice","text":"Hi!"}
    S->>C: {"type":"typing","user":"Bob"}
    C->>S: {"type":"ping"}
    S-->>C: {"type":"pong"}

    Note over C,S: Either side can send at any time
```

*Caption: One HTTP request upgrades the connection, and after the 101 response the same TCP connection carries messages in both directions for as long as it stays open.*

- **Both sides can send at any time** without the other initiating
- Binary or text frames (JSON, MessagePack, [Protobuf](../09-Data-Serialization-and-Schema-Evolution/README.md))
- Latency: typically 5–50 ms (only the message, no HTTP overhead after handshake)
- URL scheme: `ws://` (plain) or `wss://` (TLS)

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: When Does the Message Arrive?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/06-WebSockets-and-Realtime/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Short polling.** In plain HTTP only the client can start. So B’s browser asks the server for new messages every 5 seconds.

1. **Anything new?** B asks for messages. There are none, so the reply is an empty list. Now B waits 5 seconds.
2. **Two more questions.** B asks after 5 seconds and again after 10. Both replies are empty. Most polls cost effort and bring nothing.
3. **A writes “Hello!”.** After 12 seconds A sends a message to B. The server has it now.
4. **B asks again.** The fourth poll finally brings the message, 3 seconds late. With bad luck it could have been almost 5.

*Why not poll every second?* The delay would shrink to at most 1 second, but the number of requests grows five times, and nearly all of them come back empty. With many users the server is busy saying “nothing new”. Polling always trades delay against wasted requests.

**Long polling.** In plain HTTP B’s browser has to ask first. But here it tells the server: if there is nothing new, you may take up to 30 seconds.

1. **The server holds the request.** There is no new message. The server does not answer yet and keeps the request open.
2. **A writes “Hello!”.** After 12 seconds A sends a message to B. B’s request is still open.
3. **The held request pays off.** The server uses the open request and answers it now. B sees the message almost at once, after a single request.
4. **B asks again at once.** An answer ends the request. So B opens the next one immediately, and the waiting starts again.

*What does the server pay for this?* It holds one open request for every waiting user, even when nothing happens. That is expensive for servers that keep a thread busy per connection. And every message still costs a complete new request, which adds up in a lively chat.

**WebSocket.** A WebSocket is a connection that stays open. A already has one to the chat server, and now B’s browser opens one too.

1. **One request to upgrade.** It starts as a normal HTTP request that asks for an upgrade. The server agrees with 101 Switching Protocols, and the connection stays open.
2. **A writes “Hello!”.** After 12 seconds A sends a message. The server passes it on at once, without a request from B.
3. **B answers.** B writes back on the same connection. Both sides may send at any time, and no new HTTP request is needed.

*Would Server-Sent Events (SSE) do the job here as well?* Half of it. With SSE the server can push messages to B at once, over plain HTTP. But B’s own messages would need separate requests. SSE fits one-way streams such as prices or scores, a WebSocket fits when both sides talk a lot.

**Two servers.** The chat has grown and runs on two servers. A’s WebSocket ends at server 1, B’s WebSocket ends at server 2.

1. **The message is stuck.** Server 1 has the message but no connection to B. It does not know where B is, so B sees nothing.
2. **A link between the servers.** Both servers now connect to Redis Pub/Sub, a service that passes messages on. Each one subscribes to messages for its own users. This link is called a backplane.
3. **A tries again.** Server 1 still has no connection to B. But now it can publish the message to Redis.
4. **The last stretch.** Redis passes the message to server 2, and server 2 pushes it to B through B’s WebSocket.

*Why does this problem not exist with short polling?* With polling, B can ask any server, and that server can look into the shared database. Nothing ties B to one machine. A WebSocket is an open connection to one particular server. That is state, and it has to be managed when you add servers.

</details>

<!-- flow:end -->

---

## 🔧 Comparison Table

| Feature | Short Poll | Long Poll | SSE | WebSocket |
|---------|-----------|-----------|-----|-----------|
| Direction | Client→Server | Client→Server | Server→Client | Full-duplex |
| HTTP overhead | Every request | Per reconnect | One connection | Handshake only |
| Server push | ❌ | Simulated | ✅ | ✅ |
| Client→Server on same connection | N/A | N/A | ❌ | ✅ |
| Browser support | ✅ All | ✅ All | ✅ All | ✅ All modern |
| CDN/proxy friendly | ✅ | ✅ | ✅ Usually | ❌ Needs WS-aware LB |
| Auto-reconnect | Manual | Manual | ✅ Built-in | Manual |
| Best for | Simple, low-frequency | Moderate frequency | One-way streams | Chat, games, collab |

---

## 🔧 Scaling WebSocket Connections

WebSocket connections are **stateful**: a user's connection is tied to a specific server. This breaks horizontal scaling.

### Problem

```
User A connects to Server 1
User B connects to Server 2
User A sends a message to User B
Server 1 doesn't know where User B is!
```

### Solution: Sticky Sessions + Pub/Sub Backplane

```mermaid
graph TD
    U1[User A<br/>Browser] -->|WebSocket| LB[Load Balancer<br/>Sticky Session]
    U2[User B<br/>Browser] -->|WebSocket| LB
    LB -->|User A routes here| S1[WebSocket Server 1]
    LB -->|User B routes here| S2[WebSocket Server 2]
    S1 <-->|Pub/Sub backplane| R[(Redis Pub/Sub)]
    S2 <-->|Pub/Sub backplane| R

    Note1["Server 1 publishes msg to Redis<br/>Server 2 receives from Redis<br/>Server 2 delivers to User B"] -.-> R

    style U1 fill:#d4edda,color:#000
    style U2 fill:#d4edda,color:#000
    style LB fill:#fff3cd,color:#000
    style S1 fill:#d1ecf1,color:#000
    style S2 fill:#d1ecf1,color:#000
    style R fill:#fde8d8,color:#000
```

*Caption: Users A and B sit on different servers, so the Redis backplane is the only path a message can take between them.*

**Sticky sessions** (IP hash or cookie) route the same user to the same server.
**Redis Pub/Sub backplane** lets servers broadcast messages to each other: when Server 1 receives a message for User B, it publishes to Redis; Server 2 is subscribed and pushes to User B.

Real-world pattern used by **Socket.IO** (the `socket.io-redis` adapter), **Phoenix Channels** (Elixir), and **SignalR** (.NET).

### Connection Limits

A single server can hold ~10,000–100,000 concurrent WebSocket connections (depends on memory and OS file descriptor limits). Node.js / Elixir handle this well (async/event-loop); Java (NIO) and Go ([goroutines](../../Level-01-Building-Blocks/08-Concurrency-and-Async-IO/README.md)) also scale well.

---

## 🏢 Real-World Examples

**Slack** — WebSockets for message delivery and presence (typing indicators, online status). Each client maintains a persistent WS connection. Fall back to long polling for restrictive networks.

**Discord** — WebSockets for chat, voice signaling, and guild member lists. Uses Gateway bots (WebSocket-based) for third-party integrations.

**Figma** — WebSockets for collaborative design editing. Real-time cursor positions and edits flow through a WebSocket connection, merged by a server-authoritative, CRDT-inspired scheme (Figma deliberately avoided operational transforms).

**Robinhood / Interactive Brokers** — WebSockets for real-time stock price quotes and order status updates.

**Google Docs** — A reminder that WebSockets are optional: its collaboration channel has long run over plain HTTP, with a long-lived streaming response for server → client and ordinary XHR posts for client → server. That combination passes through corporate proxies that break WebSockets.

---

## ⚖️ Trade-offs

| Concern | WebSockets | SSE | REST + Polling |
|---------|-----------|-----|----------------|
| Latency | ✅ Lowest | ✅ Low | ❌ High |
| Simplicity | ❌ More complex | ✅ Simple | ✅ Simplest |
| CDN/proxy support | ❌ Limited | ✅ Good | ✅ Full |
| Horizontal scaling | ❌ Sticky sessions + backplane | ❌ Sticky sessions | ✅ Stateless |
| Full-duplex | ✅ Yes | ❌ Server→client only | ❌ Request/response |
| Mobile battery | ❌ Persistent connection drains battery | ❌ Same | ✅ Best |
| Firewall compatibility | ❌ Sometimes blocked | ✅ HTTP-based | ✅ Full |

---

## ✅ When to Use WebSockets / ❌ When NOT to Use

**Use WebSockets when:**
- **Both sides need to send messages** at any time (chat, multiplayer games, collaborative editing)
- Sub-second latency is required (trading, live scores)
- Bi-directional data flow is heavy and continuous

**Use SSE when:**
- Server pushes updates to clients, but clients don't need to reply on the same connection
- Live dashboards, news tickers, progress indicators
- You want simplicity and good CDN compatibility

**Use polling when:**
- Updates are infrequent (a few times per minute)
- Simplicity matters more than latency
- You don't control the server (third-party API)

**Avoid WebSockets when:**
- Data changes rarely — unnecessary persistent connection overhead
- CDN caching is critical (WebSocket responses aren't cacheable)
- Simple REST + webhook pattern suffices

---

## ⚠️ Common Pitfalls

1. **Not handling disconnections** — networks are flaky; always implement reconnect logic with exponential backoff
2. **No heartbeat / ping-pong** — idle connections are dropped by proxies and NAT routers; send a ping every 30s
3. **Scaling without a backplane** — multiple servers without a Redis adapter means messages don't cross servers
4. **Sending too much data** — WebSocket ≠ license to stream megabytes; send only diffs (delta updates)
5. **Authentication on upgrade** — validate auth tokens at the handshake; don't rely on cookies for WS connections in APIs
6. **No rate limiting on WS messages** — a malicious client can flood the server with messages; rate-limit at the message level too
7. **Browser limits** — browsers cap total WebSocket connections (e.g., ~255 in Chrome) and SSE over HTTP/1.1 shares the ~6-connections-per-origin limit; design to share one connection per tab

---

## 🎤 Interview Tips

- **"Design a chat system"** — clients connect via WebSocket to a server; server routes messages via Redis Pub/Sub backplane to the correct server holding the recipient's connection
- **"What's the difference between WebSockets and SSE?"** — WS is full-duplex (both send); SSE is server→client only but simpler, HTTP-native
- **"How do you scale WebSocket servers?"** — sticky sessions at the load balancer + Redis Pub/Sub backplane between servers
- **"Why not just poll every second?"** — wastes bandwidth, hammers servers, and a message can still wait up to 1s for the next poll
- **"When would you use SSE instead of WebSockets?"** — live dashboards, score feeds — server pushes, client never sends (simpler and CDN-friendly)

---

## 📝 TL;DR

- HTTP is request/response only; WebSockets add full-duplex server push over a single persistent TCP connection
- Spectrum: Short Poll → Long Poll → SSE (server→client) → WebSocket (full-duplex)
- WebSocket handshake = HTTP Upgrade request; after that, it's a raw WS frame protocol
- Scaling challenge: connections are stateful → use sticky sessions + Redis Pub/Sub backplane
- SSE is often underrated: simpler, CDN-friendly, built-in auto-reconnect — use it for one-way streams
- Real apps (Slack, Discord, Figma) use WS for bi-directional, latency-sensitive communication

---

## 🧪 Test Yourself

1. What is "head-of-line blocking" in HTTP/1.1, and why doesn't it affect WebSockets?
2. A user connects to Server A; another user to Server B. User A sends a message to User B. How is it delivered?
3. When would you use SSE instead of WebSockets?
4. What is the WebSocket handshake, and which HTTP status code signals a successful upgrade?
5. Why do idle WebSocket connections sometimes drop, and how do you prevent it?
6. Design the real-time layer for a collaborative whiteboard app. What techniques would you use?

---

## 📚 Further Reading

- [WebSocket RFC 6455](https://datatracker.ietf.org/doc/html/rfc6455)
- [MDN WebSockets API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
- [Server-Sent Events — MDN](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [Socket.IO Scaling with Redis Adapter](https://socket.io/docs/v4/redis-adapter/)
- [How Discord Scaled to Millions](https://discord.com/blog/how-discord-scaled-elixir-to-5-000-000-concurrent-users)

---

<!-- nav:start -->

⬅️ **Previous:** [Pub/Sub (Publish/Subscribe)](../05-Pub-Sub/README.md) · 🏠 [Level 3 — Communication](../README.md) · ➡️ **Next:** [Rate Limiting](../07-Rate-Limiting/README.md)

🧩 **See it applied in:** [11 · Uber Ride-Sharing](../../Bonus-Real-World-Architectures/11-Uber-Ride-Sharing/README.md) · [25 · Live Streaming (Twitch / YouTube Live)](../../Bonus-Real-World-Architectures/25-Live-Streaming/README.md) · [28 · Google Docs Collaborative Editing](../../Bonus-Real-World-Architectures/28-Google-Docs-Collaborative-Editing/README.md) · [29 · Nearby Friends / Proximity](../../Bonus-Real-World-Architectures/29-Nearby-Friends-Proximity/README.md) · [30 · Video Conferencing (Zoom / Google Meet)](../../Bonus-Real-World-Architectures/30-Video-Conferencing/README.md) · [38 · LLM Chat Service (ChatGPT)](../../Bonus-Real-World-Architectures/38-LLM-Chat-Service/README.md) · [08 · WhatsApp](../../Bonus-Real-World-Architectures/08-WhatsApp-Chat/README.md) · [35 · Gaming Leaderboard](../../Bonus-Real-World-Architectures/35-Gaming-Leaderboard/README.md) · …and 2 more in the [designs index](../../Bonus-Real-World-Architectures/README.md)

<!-- nav:end -->
