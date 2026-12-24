# gRPC and RPC

> Remote Procedure Call (RPC) lets you call a function on another machine as if it were local; gRPC is Google's modern, high-performance RPC framework built on Protocol Buffers and HTTP/2.

**Level:** 3 · **Topic:** 3 · **Prerequisites:** [API Design & REST](../01-API-Design-REST/README.md), [GraphQL](../02-GraphQL/README.md)

---

## 🎯 The Problem

You have 50 microservices. Service A needs to call Service B's "calculate shipping cost" function. REST works, but:
- JSON parsing is slow and verbose (human-readable is not machine-optimal)
- REST is request/response only — no streaming
- You have to write HTTP client boilerplate in every language
- No enforced contract between client and server at compile time

You want something **fast, type-safe, and multi-language** with auto-generated client/server code.

---

## 🌍 Real-World Analogy

Imagine calling a colleague at a remote office. With REST, you're sending **formal letters** (text, verbose, one per interaction). With gRPC, you have a **direct phone line** (binary, fast, can stay open for a conversation). You both agree in advance on the topics you'll discuss (the `.proto` schema), so there's no confusion about what you mean.

---

## 🧠 Core Idea

### The RPC Concept

RPC (Remote Procedure Call) is older than the internet. The idea: hide the network. Client code calls `shippingService.Calculate(order)` — it looks like a local function call, but the framework serializes arguments, sends them over the network, and deserializes the result.

### gRPC's Three Key Technologies

| Technology | Role | Why It Matters |
|-----------|------|---------------|
| **[Protocol Buffers](../09-Data-Serialization-and-Schema-Evolution/README.md) (Protobuf)** | Serialization format | Binary, ~3–10× smaller than JSON, schema-enforced |
| **HTTP/2** | Transport | Multiplexing, header compression, full-duplex streams |
| **Code generation** | Client/server stubs | Write `.proto`, generate type-safe code in 10+ languages |

---

## 📊 How It Works

### Protocol Buffers

You define your service in a `.proto` file:

```protobuf
syntax = "proto3";

package shipping;

message OrderRequest {
  string order_id = 1;
  float weight_kg = 2;
  string destination_zip = 3;
}

message ShippingQuote {
  float price_usd = 1;
  int32 estimated_days = 2;
}

service ShippingService {
  rpc CalculateShipping (OrderRequest) returns (ShippingQuote);
  rpc TrackOrder (TrackRequest) returns (stream TrackEvent);    // server streaming
  rpc UploadOrders (stream OrderRequest) returns (Summary);     // client streaming
  rpc Chat (stream Message) returns (stream Message);           // bidirectional
}
```

The `protoc` compiler generates client and server code in Go, Java, Python, C++, Node.js, etc.

```mermaid
flowchart LR
    PROTO["shipping.proto<br/>messages + service definition"] --> PROTOC["protoc compiler<br/>+ language plugins"]
    PROTOC --> GO["Go client stub"]
    PROTOC --> PY["Python client stub"]
    PROTOC --> JAVA["Java server skeleton"]
    GO -->|"binary Protobuf over HTTP/2"| JAVA
    PY -->|"binary Protobuf over HTTP/2"| JAVA

    style PROTO fill:#fef9c3,color:#000
    style PROTOC fill:#e5e7eb,color:#000
    style GO fill:#dbeafe,color:#000
    style PY fill:#dbeafe,color:#000
    style JAVA fill:#dcfce7,color:#000
```

*Caption: One .proto file is the contract. The compiler generates typed client and server code for every language, so services written in different languages cannot drift apart.*

### gRPC Call Flow

```mermaid
sequenceDiagram
    participant C as Client Code (Go)
    participant CS as Client Stub<br/>(generated, Go)
    participant SS as Server Stub<br/>(generated, Java)
    participant S as Handler (Java)

    C->>CS: shippingStub.CalculateShipping(order)
    Note over CS: Serialize to binary<br/>(~60 bytes vs<br/>~200 bytes JSON)
    CS->>SS: HTTP/2 POST /shipping.ShippingService/CalculateShipping<br/>Content-Type: application/grpc<br/>[binary body]
    Note over SS: Deserialize → typed OrderRequest
    SS->>S: calculateShipping(OrderRequest)
    S-->>SS: ShippingQuote
    Note over SS: Serialize response to binary
    SS-->>CS: HTTP/2 response [binary]
    Note over CS: Deserialize → typed ShippingQuote struct
    CS-->>C: ShippingQuote
```

*Caption: Notice that the client calls what looks like a local method, while the generated stubs on both sides do the Protobuf serialization and the HTTP/2 POST to the service/method path behind the scenes.*

### The Four Streaming Modes

```mermaid
graph LR
    subgraph "1 Unary"
        C1[Client] -->|one request| S1[Server]
        S1 -->|one response| C1
    end
    subgraph "2 Server Streaming"
        C2[Client] -->|one request| S2[Server]
        S2 -->|stream of responses| C2
    end
    subgraph "3 Client Streaming"
        C3[Client] -->|stream of requests| S3[Server]
        S3 -->|one response| C3
    end
    subgraph "4 Bidirectional"
        C4[Client] <-->|full-duplex stream| S4[Server]
    end

    style C1 fill:#d4edda,color:#000
    style C2 fill:#d4edda,color:#000
    style C3 fill:#d4edda,color:#000
    style C4 fill:#d4edda,color:#000
    style S1 fill:#d1ecf1,color:#000
    style S2 fill:#d1ecf1,color:#000
    style S3 fill:#d1ecf1,color:#000
    style S4 fill:#d1ecf1,color:#000
```

*Caption: The four modes differ only in which side sends a stream: neither, the server, the client, or both at once over one full-duplex connection.*

| Mode | Proto Syntax | Use Case |
|------|-------------|---------|
| **Unary** | `rpc Get(Req) returns (Resp)` | Standard request/response |
| **Server streaming** | `rpc Get(Req) returns (stream Resp)` | Stock prices, log tailing, ML inference chunks |
| **Client streaming** | `rpc Upload(stream Req) returns (Resp)` | File upload, IoT sensor batches |
| **Bidirectional** | `rpc Chat(stream Req) returns (stream Resp)` | Real-time chat, collaborative editing |

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: A Local Call That Travels

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/03-gRPC-and-RPC/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**One call, one answer.** A Go service wants to know what shipping an order costs. The function that knows it runs in a Java service on another machine.

1. **It looks like a local call.** The Go code calls CalculateShipping(order) on an object called a stub. No URL and no JSON are in sight.
2. **The stub packs the order.** The stub writes the order in Protobuf, a binary format. It takes about 60 bytes, JSON would need about 200.
3. **Over the network.** The bytes cross the network as an HTTP/2 POST. The path contains the names of the service and the method.
4. **Unpacked on the other side.** The server stub turns the bytes into a Java object and calls the handler with it.
5. **The quote travels back.** The Go code receives a typed ShippingQuote with a price and a number of days. One request and one response: this is a unary call.

*Why does nobody write the packing and sending by hand?* It would have to be written once for every language, and each copy could contain its own mistakes. The compiler generates it from the .proto file. If a field has the wrong type, the Go or Java compiler complains before the program ever runs.

**Longer conversations.** A Go client calls a shipping service written in Java. Some of its methods use more than one message per call. We look only at what crosses the network.

1. **Track an order.** The client sends one request: it wants to follow a parcel. The method is declared as “returns (stream TrackEvent)”.
2. **The parcel moves.** The server sends an event whenever something happens. This is server streaming: one request, many responses.
3. **Upload many orders.** Now the other way round. In UploadOrders the client sends one order after another in a single call.
4. **One summary at the end.** When the client is done, the server answers once. This is client streaming: many requests, one response.
5. **Both at once.** In Chat both sides stream. Nobody waits for a turn: each side sends whenever it has something to say.

*What makes it possible that both sides send at the same time?* HTTP/2. It cuts everything into small frames and gives each call its own stream on one shared connection. Frames of many streams and of both directions can be mixed, so many calls can run at once on a single connection.

**The server is silent.** Go code asks a Java handler what shipping costs. Generated stubs on both sides do the sending. This time the handler hangs, for example because its database does not answer.

1. **A call with a deadline.** The Go code sets a deadline, 2 seconds in this example. A local call rarely needs one, a remote call does.
2. **The handler hangs.** The deadline travels with the call. The handler starts, but it does not finish.
3. **The time is up.** The stub ends the call with the status DEADLINE_EXCEEDED. gRPC has its own status codes, they are not HTTP codes.

*The call looks local. Why must you still treat it as a remote one?* A local function usually returns or fails. A remote one can also stay silent, because the network or the other machine is in trouble. Without a deadline the caller waits on, then its own callers wait too, and a whole chain of services can stand still.

</details>

<!-- flow:end -->

---

## 🔧 Why HTTP/2 Matters

HTTP/1.1 (used by most REST APIs) is **head-of-line blocked**: one request at a time per TCP connection. Browsers work around this with 6 parallel connections.

HTTP/2 delivers:
- **Multiplexing** — many streams over one TCP connection, no blocking
- **Header compression** (HPACK) — repeated headers (auth tokens) sent once
- **Binary framing** — more efficient than text HTTP/1.1
- **Full-duplex** — both sides send simultaneously, enabling bidirectional streaming

This is why gRPC handles **many concurrent RPCs** efficiently on a single connection. Each connection usually has a limit on concurrent streams; calls above it wait in a queue in the client.

---

## 🏢 Real-World Examples

**Google** — Invented gRPC (2015). Used internally for nearly all inter-service calls. Powers Google Cloud APIs.

**Netflix** — Uses gRPC for studio-side microservices. Chose it for performance and the ability to generate typed clients in many languages.

**Cloudflare** — Internal [service mesh](../../Level-05-Architecture-Patterns/09-Service-Mesh/README.md) uses gRPC for low-latency, high-throughput control plane communication.

**etcd ([Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md))** — The distributed key-value store underlying Kubernetes uses gRPC for cluster coordination.

**Lyft, Square, Dropbox** — Major gRPC adopters for internal microservice communication.

---

## ⚖️ gRPC vs REST vs GraphQL

| Dimension | REST | GraphQL | gRPC |
|-----------|------|---------|------|
| **Transport** | HTTP/1.1 or HTTP/2 | HTTP/1.1 or HTTP/2 | HTTP/2 only |
| **Format** | JSON (text) | JSON (text) | Protobuf (binary) |
| **Schema** | OpenAPI (optional) | SDL (required) | `.proto` (required) |
| **Code gen** | Optional | Optional | Core feature |
| **Streaming** | ❌ (SSE/WS workaround) | Subscriptions (WS) | ✅ 4 modes built-in |
| **Browser support** | ✅ Native | ✅ Native | ❌ Needs gRPC-Web proxy |
| **Caching** | ✅ HTTP cache | ❌ Hard | ❌ No HTTP cache |
| **Best for** | Public APIs | Multi-client, relational | Internal microservices |
| **Performance** | Good | Good | ✅ Best (binary + H2) |
| **Learning curve** | Low | Medium | Medium–High |

---

## ✅ When to Use gRPC / ❌ When NOT to Use

**Use gRPC when:**
- **Internal microservices** where you control both client and server
- You need **high throughput / low latency** (trading systems, ML serving)
- You want **streaming** (real-time data, file transfer, IoT telemetry)
- You want **multi-language** type-safe clients generated from one source of truth
- Performance matters more than debuggability with curl

**Don't use gRPC when:**
- Building a **public API** — browsers can't call gRPC natively (need gRPC-Web + Envoy proxy)
- Your team needs to **debug with curl / Postman** — binary format is opaque
- Simple CRUD with few performance requirements → REST is simpler
- You need **HTTP caching** — gRPC responses aren't cache-friendly

---

## ⚠️ Common Pitfalls

1. **Forgetting gRPC-Web for browsers** — gRPC uses HTTP/2 trailers that browsers don't support; you need a gRPC-Web proxy such as Envoy, or a REST/JSON facade generated by grpc-gateway
2. **Backward incompatibility** — never change field numbers in `.proto`; add new fields with new numbers only
3. **No load balancer support** — many L4 load balancers don't understand HTTP/2 streams; use L7 proxies (Envoy, Nginx, Istio)
4. **Deadline propagation** — always set and propagate deadlines; otherwise a slow call chain blocks indefinitely
5. **Error codes** — gRPC has its own status codes (NOT HTTP): `OK`, `NOT_FOUND`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`, etc.
6. **Ignoring interceptors** — use interceptors (like middleware) for auth, logging, tracing — don't implement these in every handler

---

## 🎤 Interview Tips

- **"Why use gRPC over REST internally?"** — binary serialization (~5× faster), HTTP/2 multiplexing, streaming, type-safe code generation, schema enforcement
- **"What are Protocol Buffers?"** — a schema language + binary serialization format; smaller and faster than JSON; requires both sides to have the same `.proto`
- **"What streaming modes does gRPC support?"** — unary, server streaming, client streaming, bidirectional streaming
- **"Can a browser call gRPC directly?"** — No, not natively. You need gRPC-Web (a subset) plus an Envoy proxy to translate
- **"How does gRPC handle errors?"** — its own status code enum (e.g., `DEADLINE_EXCEEDED`, `PERMISSION_DENIED`), not HTTP status codes

---

## 📝 TL;DR

- RPC = call remote functions like local; gRPC = Google's modern, HTTP/2-based RPC framework
- Protocol Buffers = binary schema + serialization; ~3–10× smaller than JSON; requires codegen
- Four streaming modes: unary, server-streaming, client-streaming, bidirectional
- HTTP/2 enables multiplexing many calls over one connection with no HTTP-level head-of-line blocking
- gRPC wins for internal microservices; REST wins for public APIs; GraphQL wins for multi-client flexibility
- Browsers can't call gRPC natively — use gRPC-Web + a proxy for browser clients

---

## 🧪 Test Yourself

1. What problem does gRPC solve that plain JSON over HTTP doesn't?
2. Name the four streaming modes in gRPC and a use case for each.
3. Why can't a browser directly call a gRPC service?
4. What happens if you change a field number in a `.proto` file?
5. When would you choose REST over gRPC for a new service?
6. What is the gRPC equivalent of HTTP status codes?

---

## 📚 Further Reading

- [gRPC Official Documentation](https://grpc.io/docs/)
- [Protocol Buffers Language Guide](https://protobuf.dev/programming-guides/proto3/)
- [HTTP/2 Spec (RFC 7540)](https://httpwg.org/specs/rfc7540.html)
- [gRPC vs REST vs GraphQL — thoughtworks](https://www.thoughtworks.com/radar/techniques/grpc)

---

<!-- nav:start -->

⬅️ **Previous:** [GraphQL](../02-GraphQL/README.md) · 🏠 [Level 3 — Communication](../README.md) · ➡️ **Next:** [Message Queues](../04-Message-Queues/README.md)

🧩 **See it applied in:** [08 · WhatsApp](../../Bonus-Real-World-Architectures/08-WhatsApp-Chat/README.md) · [11 · Uber Ride-Sharing](../../Bonus-Real-World-Architectures/11-Uber-Ride-Sharing/README.md) · [14 · Google Drive / Dropbox](../../Bonus-Real-World-Architectures/14-Google-Drive-Dropbox/README.md) · [21 · Distributed Job Scheduler](../../Bonus-Real-World-Architectures/21-Distributed-Job-Scheduler/README.md) · [24 · Stock Exchange](../../Bonus-Real-World-Architectures/24-Stock-Exchange/README.md) · [39 · Distributed Coordination Service (ZooKeeper / etcd)](../../Bonus-Real-World-Architectures/39-Distributed-Coordination-Service/README.md) · [46 · Distributed SQL Database (Spanner / CockroachDB)](../../Bonus-Real-World-Architectures/46-Distributed-SQL-Database/README.md)

<!-- nav:end -->
