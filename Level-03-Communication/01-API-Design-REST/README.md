# API Design & REST

> REST (Representational State Transfer) is an architectural style that uses HTTP to expose resources via a uniform interface, making web APIs predictable, scalable, and easy to consume.

**Level:** 3 · **Topic:** 1 · **Prerequisites:** [HTTP & HTTPS](../../Level-00-Foundations/06-HTTP-and-HTTPS/README.md)

---

## 🎯 The Problem

You've built a backend service. Now a mobile app, a web frontend, and a third-party partner all need to talk to it — over the internet, from different languages, on different devices. You need a contract: a way to say "send *this*, get *that* back, every time." Without a standard, every team invents its own wire format and chaos follows.

---

## 🌍 Real-World Analogy

Think of a **restaurant menu**. The menu (API) lists exactly what you can order (endpoints), what information you must give the waiter (request parameters), and what you'll receive in return (response body). The kitchen (server) handles the cooking internally — you never need to know how. The waiter (HTTP) carries messages back and forth. REST is the menu standard that every restaurant agrees to follow.

---

## 🧠 Core Idea

REST was defined by Roy Fielding in his 2000 PhD dissertation. It is **not a protocol** — it is a set of constraints on top of HTTP:

1. **Client–Server** — UI and data storage are separated
2. **Stateless** — every request contains all the info the server needs; no session stored server-side
3. **Cacheable** — responses declare whether they can be cached
4. **Uniform Interface** — resources, standard verbs, self-descriptive messages
5. **Layered System** — client can't tell if it's talking to a CDN, load balancer, or origin
6. **Code on Demand** *(optional)* — server can send executable code (e.g., JavaScript)

The key insight: **treat everything as a resource** (noun), identified by a URL, and manipulate it with standard HTTP verbs (verb).

---

## 📊 How It Works

### HTTP Verbs → CRUD Mapping

| Verb | CRUD | Idempotent? | Safe? | Typical Use |
|------|------|-------------|-------|-------------|
| GET | Read | ✅ Yes | ✅ Yes | Fetch resource |
| POST | Create | ❌ No | ❌ No | Create new resource |
| PUT | Replace | ✅ Yes | ❌ No | Full update (replace) |
| PATCH | Modify | ⚠️ Not guaranteed | ❌ No | Partial update ("set email" is [idempotent](../../Level-04-Distributed-Systems/07-Idempotency-and-Exactly-Once/README.md), "append item" is not) |
| DELETE | Delete | ✅ Yes | ❌ No | Remove resource |

> **Idempotent** = calling it N times gives the same result as calling it once. **Safe** = no side effects (read-only).

### Request / Response Flow

```mermaid
sequenceDiagram
    participant C as Client (App)
    participant LB as Load Balancer
    participant S as API Server
    participant DB as Database

    C->>LB: GET /v1/users/42<br/>Authorization: Bearer <token>
    LB->>S: Forward request
    S->>DB: SELECT * FROM users WHERE id=42
    DB-->>S: Row data
    S-->>LB: 200 OK<br/>Content-Type: application/json<br/>{"id":42,"name":"Alice",...}
    LB-->>C: 200 OK + JSON body
```

*Caption: Notice that the auth token travels with the request itself, so any stateless API server behind the load balancer can handle it.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Send It Once, Send It Twice

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/01-API-Design-REST/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**One GET request.** Alice opens her profile. The app needs user 42, and two API servers are ready to answer.

1. **The app asks.** GET is the verb, /users/42 names the resource. Alice’s token travels inside the request and says who is asking.
2. **One server takes it.** The load balancer picks server 1. The server checks the token and then reads the row from the database.
3. **200 OK and JSON.** The reply goes back the same way. The code 200 says that it worked, and the body holds Alice’s data as JSON.
4. **Server 1 crashes.** Server 1 goes down. The app does not notice and sends its next request to the load balancer as usual.
5. **Server 2 takes over.** Server 2 finds the token in the request, reads the row and answers. Alice notices nothing.

*Why do the servers keep no memory of Alice between two requests?* This is what REST calls stateless. If server 1 kept her session, only server 1 could serve her, and a crash would log her out. Now every server is as good as any other, and you can add or remove servers at any time.

**PUT, reply lost.** Alice changes her email address. The app sends a PUT request with the complete new version of user 42.

1. **Replace user 42.** PUT means: replace this resource with what I send. The row of user 42 now has the new email address.
2. **The reply gets lost.** The network drops the reply. The app cannot know whether the change was made or not.
3. **The app tries again.** The server replaces row 42 once more with the same data. There is still one user 42, and it has the new email.

*What makes this PUT request safe to repeat?* It describes the result, not a change: user 42 shall look like this. Such a request is called idempotent. DELETE works the same way, because after one call or five calls the resource is gone. A client may repeat both when a reply is missing.

**POST, reply lost.** Alice places an order. The app sends a POST request, and the server creates a new order from it.

1. **Create an order.** POST means: create something new. The server picks the number, and the database now holds order 7.
2. **The reply gets lost.** The server answers with 201 Created, but the reply never arrives. To the app this looks like a failure.
3. **The app tries again.** The server creates order 8. Alice wanted one order and now has two, and she may have to pay for both.

*Why can the server not see that the second POST is a repeat?* Two equal orders can both be meant seriously, for example the same book for two friends. The body alone does not tell a repeat from a new wish. The client has to say so, and that is what an idempotency key is for.

**POST with a key.** Alice places an order with POST. This time the app makes up a random idempotency key, a mark for this one order, and sends it along as a header.

1. **The key goes along.** The server creates order 7 and stores the key k1 together with the result.
2. **The reply gets lost.** The server answers, but the reply never arrives. The app keeps the key, because it still wants the same order.
3. **The same key again.** The server knows this key. It creates nothing and sends the stored result once more.

*Why does the client choose the key, and not the server?* Only the client knows whether it repeats an old request or starts a new one. A key from the server would travel in the reply, and the reply is exactly what got lost. Stripe uses this method, so that a retry does not charge a customer twice.

</details>

<!-- flow:end -->

---

## 🔧 URL Design

### Resource Naming Rules

```
✅ Good                          ❌ Bad
/users                           /getUsers
/users/42                        /user/get?id=42
/users/42/orders                 /getUserOrders?userId=42
/users/42/orders/7               /get_order_by_id
/products?category=shoes         /fetchProductsByCategory
```

**Rules:**
- Use **nouns**, not verbs — the verb is the HTTP method
- Use **plural** nouns (`/users`, not `/user`)
- Use **lowercase + hyphens** for multi-word paths (`/order-items`)
- Nest for **ownership** (max 2–3 levels deep)
- Use **query params** for filtering, sorting, pagination

### Common HTTP Status Codes

| Code | Meaning | When to Use |
|------|---------|-------------|
| 200 | OK | Successful GET, PUT, PATCH |
| 201 | Created | Successful POST that created a resource |
| 204 | No Content | Successful DELETE (no body needed) |
| 400 | Bad Request | Invalid input / validation error |
| 401 | Unauthorized | Missing or invalid auth token |
| 403 | Forbidden | Authenticated but not permitted |
| 404 | Not Found | Resource doesn't exist |
| 409 | Conflict | Duplicate create, version conflict |
| 422 | Unprocessable Entity | Semantic validation failure |
| 429 | Too Many Requests | Rate limit hit |
| 500 | Internal Server Error | Unexpected server failure |
| 503 | Service Unavailable | Downstream dependency down |

---

## 📊 API Versioning Strategies

| Strategy | Example | Pros | Cons |
|----------|---------|------|------|
| **URL path** | `/v1/users` | Simple, visible, easy to route | URL "dirtied" |
| **Header** | `API-Version: 2` | Clean URLs | Harder to test in browser |
| **Query param** | `/users?version=2` | Easy for exploration | Can be missed |
| **Content negotiation** | `Accept: application/vnd.api.v2+json` | RESTful-purist | Complex for clients |

**Recommendation:** URL path versioning (`/v1/`, `/v2/`) is the most practical. Stripe and Twilio both use it.

---

## 📊 Pagination

### Offset Pagination

```
GET /users?limit=20&offset=40   → items 41–60
```

- Simple to implement and understand
- **Problem:** if items are inserted/deleted between pages, you get duplicates or gaps
- **Problem:** `OFFSET 10000` on a large table is slow (database still scans 10 000 rows)

### Cursor Pagination

```
GET /users?limit=20&after=eyJpZCI6NDB9   → stable, efficient
```

- Server returns an opaque cursor pointing to the last seen item
- No duplicates even if data changes; scales to millions of rows
- **Problem:** can't jump to page 50 directly

**Use offset for admin panels / small datasets; cursor for infinite scroll / large datasets.**

```mermaid
flowchart LR
    subgraph OFF["Offset: LIMIT 20 OFFSET 100000"]
        direction TB
        O1["Database reads and discards<br/>100,000 rows"] --> O2["returns the next 20"]
    end
    subgraph CUR["Cursor: WHERE id > last_seen_id LIMIT 20"]
        direction TB
        K1["Index jumps straight<br/>to last_seen_id"] --> K2["returns the next 20"]
    end

    style OFF fill:#fee2e2,color:#000
    style CUR fill:#dcfce7,color:#000
```

*Caption: Offset pagination gets slower the deeper you page, because the skipped rows are still read. A cursor seeks through the index, so page 5,000 costs the same as page 1.*

---

## 📊 Richardson Maturity Model

A scale for "how RESTful is your API":

```mermaid
graph TD
    L0["Level 0<br/>'Swamp of POX'<br/>Single endpoint, all POST<br/>/api → do everything"] --> L1
    L1["Level 1<br/>Resources<br/>/users, /orders — separate URLs"] --> L2
    L2["Level 2<br/>HTTP Verbs<br/>GET /users, POST /users, DELETE /users/42"] --> L3
    L3["Level 3<br/>Hypermedia (HATEOAS)<br/>Responses include links to next actions"]

    style L0 fill:#f8d7da,color:#000
    style L1 fill:#fff3cd,color:#000
    style L2 fill:#d4edda,color:#000
    style L3 fill:#d1ecf1,color:#000
```

*Caption: The Richardson Maturity Model: each level adds one REST idea, from a single do-everything endpoint up to responses that link to the next possible actions.*

Most production APIs live at **Level 2**. Level 3 (HATEOAS) is theoretically pure REST but rarely adopted in practice.

---

## 🏢 Real-World Examples

**GitHub REST API** (`api.github.com`)
- `GET /repos/{owner}/{repo}` → repo details
- `POST /repos/{owner}/{repo}/issues` → create issue
- Paginates through a `Link` response header (`rel="next"`): page numbers on most endpoints, opaque cursors on newer ones
- Returns `X-RateLimit-Remaining` headers

**Stripe API** (`api.stripe.com/v1`)
- Idempotency keys via `Idempotency-Key` header on POST
- Versioned by date (`Stripe-Version: 2023-10-16`)
- Consistent error format: `{"error": {"type": "...", "message": "..."}}`
- Cursor pagination with `starting_after` / `ending_before`

**Twilio, SendGrid, Shopify** — all follow the same URL + verb + status code playbook

---

## ⚖️ Trade-offs

| Concern | REST Strength | REST Weakness |
|---------|--------------|---------------|
| Simplicity | Very easy to learn and debug | — |
| Tooling | Ubiquitous (curl, Postman, browsers) | — |
| Over-fetching | — | Returns whole object; client may need 2 fields |
| Under-fetching | — | May require multiple round-trips |
| Real-time | — | Request/response only; need [WebSockets](../06-WebSockets-and-Realtime/README.md) or SSE |
| Type safety | — | No built-in schema enforcement on wire |
| Performance | Good for public APIs | Binary protocols (gRPC) are faster internally |

---

## ✅ When to Use REST / ❌ When NOT to Use

**Use REST when:**
- Building a **public API** consumed by unknown clients
- The team values **simplicity and debuggability**
- Operations map cleanly to CRUD
- Clients need to be able to **bookmark or share URLs**

**Don't use REST when:**
- You have deeply nested, relationship-heavy queries → consider **GraphQL**
- Internal microservices need high-throughput, low-latency → consider **gRPC**
- You need real-time push → consider **WebSockets / SSE**
- You need long-running async work → consider **[Message Queues](../04-Message-Queues/README.md)**

---

## ⚠️ Common Pitfalls

1. **Verbs in URLs** — `/createUser` defeats the purpose; use `POST /users`
2. **Wrong status codes** — returning `200 OK` with `{"success": false}` in the body
3. **No versioning from day 1** — breaking changes force clients to update immediately
4. **Inconsistent naming** — mixing `camelCase` and `snake_case` in the same API
5. **Forgetting idempotency** — `POST /orders` called twice should not double-charge; use idempotency keys
6. **No pagination** — `GET /users` returning 1 million rows crashes clients and servers
7. **Swallowing errors** — returning 500 for a 404-level problem confuses clients

---

## 🎤 Interview Tips

- **"Design a REST API for X"** — start with: what are the **resources**? Then list endpoints, verbs, and status codes. Mention versioning and pagination.
- **"Is REST stateless?"** — yes; auth token goes in every request header, server holds no session
- **"Difference between PUT and PATCH?"** — PUT replaces the whole resource; PATCH applies partial changes
- **"How would you handle errors?"** — consistent JSON error body: `{"error": {"code": "...", "message": "..."}}` + correct HTTP status code
- **"How do you version an API?"** — URL path (`/v1/`) for simplicity; mention date-based versioning (Stripe style) as an alternative

---

## 📝 TL;DR

- REST = resources (nouns) + HTTP verbs + stateless requests + standard status codes
- URL design: plural nouns, no verbs, nest for ownership (`/users/42/orders`)
- GET/HEAD are safe + idempotent; PUT/DELETE are idempotent; POST is neither
- Version from day 1 (`/v1/`) and add pagination before you need it
- Use cursor pagination for large or changing datasets; offset for small, stable ones
- Most APIs live at Richardson Level 2; HATEOAS (Level 3) is academic in practice

---

## 🧪 Test Yourself

1. Which HTTP verb should you use to partially update a user's email address?
2. What status code do you return when a client is authenticated but lacks permission?
3. Why is `GET /getAllUsers` not RESTful?
4. A client calls `DELETE /users/99` twice. What should both responses return, and why?
5. You have 10 million users. The client requests page 500 with offset pagination. What goes wrong?
6. Stripe wants to ensure a retry of a payment creation doesn't charge the customer twice. What mechanism do they use?

---

## 📚 Further Reading

- [REST Dissertation — Roy Fielding (2000)](https://www.ics.uci.edu/~fielding/pubs/dissertation/rest_arch_style.htm)
- [GitHub REST API Docs](https://docs.github.com/en/rest)
- [Stripe API Reference](https://stripe.com/docs/api)
- [Richardson Maturity Model — Martin Fowler](https://martinfowler.com/articles/richardsonMaturityModel.html)

---

<!-- nav:start -->

⬅️ **Previous:** [Level 3 — Communication (overview)](../README.md) · ➡️ **Next:** [GraphQL](../02-GraphQL/README.md)

🧩 **See it applied in:** [03 · Rate Limiter](../../Bonus-Real-World-Architectures/03-Rate-Limiter/README.md)

<!-- nav:end -->
