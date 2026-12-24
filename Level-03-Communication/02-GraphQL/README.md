# GraphQL

> GraphQL is a query language for APIs and a runtime for executing those queries, letting clients ask for exactly the data they need — nothing more, nothing less.

**Level:** 3 · **Topic:** 2 · **Prerequisites:** [API Design & REST](../01-API-Design-REST/README.md), [HTTP & HTTPS](../../Level-00-Foundations/06-HTTP-and-HTTPS/README.md)

---

## 🎯 The Problem

Imagine you're building a mobile profile screen. You need:
- The user's name and avatar
- Their last 3 posts (title only)
- A count of their followers

With REST you might hit:
1. `GET /users/42` → returns 20 fields (over-fetching)
2. `GET /users/42/posts?limit=3` → second round-trip
3. `GET /users/42/followers/count` → third round-trip

Three requests, slow on mobile, and the first response dumps fields you'll never use.

**Over-fetching:** Server sends more data than the client needs.
**Under-fetching:** One endpoint doesn't return enough; you need multiple calls.

GraphQL solves both with a single, precise query.

*The same profile screen, two ways. Count the round trips.*

```mermaid
flowchart LR
    subgraph REST["REST: three round trips, extra fields"]
        direction TB
        M["Mobile app"]
        E1["GET /users/42<br/>returns 20 fields, you use 2"]
        E2["GET /users/42/posts?limit=3"]
        E3["GET /users/42/followers/count"]
        M <-->|"round trip 1"| E1
        M <-->|"round trip 2"| E2
        M <-->|"round trip 3"| E3
    end

    subgraph GQL["GraphQL: one request, exact shape"]
        direction TB
        M2["Mobile app"]
        Q["POST /graphql<br/>user(id: 42) with name, avatar,<br/>posts(limit: 3) titles, followerCount"]
        R["One response with exactly<br/>name, avatar, 3 titles, count"]
        M2 --> Q --> R
    end

    style REST fill:#fecaca,color:#000
    style GQL fill:#bbf7d0,color:#000
```

*Caption: On a mobile network each round trip can cost 100 ms or more, so three sequential calls are the difference between "instant" and "loading…". The price GraphQL pays for this is on the server side — see the N+1 problem below.*

---

## 🌍 Real-World Analogy

REST is like ordering from a **fixed menu** — you get the full combo whether you want the fries or not. GraphQL is like a **custom sandwich bar**: you walk up and say exactly what you want — sourdough, turkey, no tomato, extra avocado — and that's precisely what you get. The kitchen (server) has all the ingredients; you control the assembly.

---

## 🧠 Core Idea

GraphQL has four pillars:

| Pillar | What it does |
|--------|-------------|
| **Schema** | Defines all types and their relationships — the contract |
| **Query** | Client fetches data (read-only) |
| **Mutation** | Client modifies data (create/update/delete) |
| **Subscription** | Client receives real-time updates over a long-lived connection |

Everything goes through **one endpoint**: `POST /graphql`

The schema is the source of truth. Both client and server are bound by it, enabling strong typing and auto-generated documentation.

---

## 📊 How It Works

### Query Flow: Client → Resolvers → Data Sources

```mermaid
sequenceDiagram
    participant C as Client
    participant G as GraphQL Server
    participant UR as User Resolver
    participant PR as Posts Resolver
    participant FR as Follower Count Resolver
    participant DB as Database

    C->>G: POST /graphql<br/>{ user(id: 42) { name posts(limit:3){ title } followerCount } }
    G->>UR: resolve user(id: 42)
    UR->>DB: SELECT name FROM users WHERE id=42
    DB-->>UR: {name: "Alice"}
    UR-->>G: {name: "Alice"}
    G->>PR: resolve posts(userId: 42, limit: 3)
    PR->>DB: SELECT title FROM posts WHERE user_id=42 LIMIT 3
    DB-->>PR: [{title:...}, ...]
    PR-->>G: [{title:...}, ...]
    G->>FR: resolve followerCount(userId: 42)
    FR->>DB: SELECT COUNT(*) FROM followers WHERE user_id=42
    DB-->>FR: 1042
    FR-->>G: 1042
    G-->>C: { "data": { "user": { "name":"Alice", "posts":[...], "followerCount": 1042 } } }
```

*Caption: Notice that one client request fans out to separate resolvers, each fetching only its own fields, and the server assembles a single response shaped like the query.*

### Schema Definition Language (SDL)

```graphql
type User {
  id: ID!
  name: String!
  email: String!
  posts(limit: Int = 10): [Post!]!
  followerCount: Int!
}

type Post {
  id: ID!
  title: String!
  body: String!
  author: User!
  createdAt: String!
}

type Query {
  user(id: ID!): User
  posts(tag: String): [Post!]!
}

type Mutation {
  createPost(title: String!, body: String!): Post!
  deletePost(id: ID!): Boolean!
}

type Subscription {
  postCreated: Post!
}
```

`!` means non-nullable (required). `[Post!]!` = a non-null list of non-null Posts.

### Example Query & Response

**Request:**
```graphql
query GetProfile {
  user(id: "42") {
    name
    posts(limit: 3) {
      title
    }
    followerCount
  }
}
```

**Response:**
```json
{
  "data": {
    "user": {
      "name": "Alice",
      "posts": [
        { "title": "System Design 101" },
        { "title": "REST vs GraphQL" },
        { "title": "Building Scalable APIs" }
      ],
      "followerCount": 1042
    }
  }
}
```

One request. Exactly the fields you asked for.

---

## 🔧 Types / Variations / Strategies

### Operations

| Operation | HTTP Method | Purpose | Example |
|-----------|------------|---------|---------|
| **Query** | POST | Fetch data | `query { user(id: 1) { name } }` |
| **Mutation** | POST | Modify data | `mutation { createPost(...) { id } }` |
| **Subscription** | [WebSocket](../06-WebSockets-and-Realtime/README.md) | Real-time events | `subscription { postCreated { title } }` |

### Resolvers

Every field in a GraphQL response is produced by a **resolver function**. A resolver is just a function that returns data for its field:

```javascript
const resolvers = {
  Query: {
    user: (_, { id }, context) => context.db.findUser(id),
  },
  User: {
    posts: (user, { limit }, context) =>
      context.db.findPostsByUser(user.id, limit),
    followerCount: (user, _, context) =>
      context.db.countFollowers(user.id),
  },
};
```

---

## ⚠️ The N+1 Problem

This is the #1 GraphQL gotcha in interviews.

**Scenario:** Fetch 10 posts, each with their author's name.

```graphql
query {
  posts(limit: 10) {
    title
    author { name }   # ← this triggers a resolver per post
  }
}
```

Without batching, the server runs:
1. `SELECT * FROM posts LIMIT 10` → 1 query
2. `SELECT name FROM users WHERE id = ?` × 10 → 10 more queries, so 1 + 10 = 11: **N+1 queries**

**Solution: DataLoader**

DataLoader batches and caches resolver calls within a single request tick:

```
Tick 1: collect all user IDs requested → [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
Tick 2: SELECT id, name FROM users WHERE id IN (1,2,...,10)  → 1 query
```

Total queries: **2** instead of 11. DataLoader is a must-know for GraphQL interviews.

*The mechanism step by step: resolvers ask for authors one at a time, DataLoader quietly collects the requests, and one batched query answers them all.*

```mermaid
sequenceDiagram
    participant C as Client
    participant G as GraphQL server
    participant DL as DataLoader
    participant DB as Database

    C->>G: query posts(limit 10) with author name
    G->>DB: SELECT * FROM posts LIMIT 10
    DB-->>G: 10 posts
    loop the author resolver runs once per post, all in the same tick
        G->>DL: load(author_id) returns a promise, the id is queued
    end
    Note over DL: end of the tick: 10 ids collected, duplicates removed
    DL->>DB: SELECT id, name FROM users WHERE id IN (the collected ids)
    DB-->>DL: all authors in one round trip
    DL-->>G: every pending promise resolved with its author
    G-->>C: response, 2 queries total instead of 11
```

*Caption: DataLoader also caches within the request, so if five posts share an author, that author is fetched once. The batching comes from waiting until the end of the event-loop tick, the caching from remembering every id already asked for in this request.*

```mermaid
graph LR
    subgraph "Without DataLoader (N+1)"
        A[Post 1] -->|query| D1[(DB)]
        B[Post 2] -->|query| D2[(DB)]
        C[Post 3] -->|query| D3[(DB)]
    end
    subgraph "With DataLoader (batched)"
        E[Post 1<br/>Post 2<br/>Post 3] -->|single batch query| F[(DB)]
    end

    style D1 fill:#f8d7da,color:#000
    style D2 fill:#f8d7da,color:#000
    style D3 fill:#f8d7da,color:#000
    style F fill:#d4edda,color:#000
```

*Caption: Without DataLoader every post triggers its own database query, while with DataLoader all author lookups collapse into one batched query.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: What One GraphQL Query Sets Off

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-03-Communication/02-GraphQL/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**A profile screen.** The app wants a name, three post titles and a follower count. With REST, where each address returns one kind of data, these would be three requests, one after the other.

1. **One query for the screen.** The app names exactly the fields it needs: name, three post titles and followerCount.
2. **First the user.** Every field has a resolver, a function that fetches its value. The first one looks up user 42.
3. **Then posts and followers.** Two more resolvers fetch the three titles and count the 1,042 followers. Each one sends its own database query.
4. **The app gets its data.** The server puts the results together into one reply with the same shape as the query. Nothing extra is in it.

*Why does this help most on a mobile network?* There, each round trip can cost 100 ms or more. The three database queries stay inside the data center, where the distances are short. So the slow path is used once instead of three times, and no unused fields travel over it.

**Posts with their authors.** The app asks for 10 posts and the name of each author. For the author the server has a resolver, a function that looks up the author of one post. Nothing else helps it.

1. **10 posts, with authors.** The app sends a single query. It looks harmless.
2. **Fetch the posts.** One database query brings all 10 posts. Each post contains only the id of its author, not the name.
3. **Now the names.** The author resolver runs once for every post, and each run sends its own query. That makes 1 + 10 = 11.
4. **The reply is ready.** The app gets one correct reply. It cannot see that the database had to work eleven times for it.
5. **The same with 100 posts.** A request for 100 posts takes 101 queries. This is the N+1 problem: one query for the list, and one more for each of its N entries.

*Why is this problem easy to miss?* The query looks small, the reply is correct, and a test with three posts is fast. The number of database queries grows with the length of the list, so it only hurts with real data. You see it when you count the queries, not when you read the code.

**With DataLoader.** The app asks for 10 posts and the name of each author. A resolver looks up the author of one post. It now goes through DataLoader, a small helper inside the server.

1. **Fetch the posts.** One database query brings 10 posts. Each post contains only the id of its author, not the name.
2. **Ten requests for a name.** The author resolver runs once for each post. Each run hands its author id to DataLoader and waits.
3. **DataLoader asks.** When all resolvers have asked, DataLoader sends one query: SELECT id, name FROM users WHERE id IN (1, 2, … 10).
4. **Everyone gets a name.** The names come back in one trip. DataLoader hands each waiting resolver the author it asked for.
5. **The same reply.** The app gets the same reply as without DataLoader, but after 2 database queries. Without it there would be 1 + 10 = 11.

*Why does DataLoader wait a moment before it asks the database?* A single resolver knows only its own author id. All ten run in the same short moment, a tick, and at the end of it DataLoader has seen every id. It can also drop duplicates: if five posts share an author, that author is fetched once.

</details>

<!-- flow:end -->

---

## 🏢 Real-World Examples

**Meta (Facebook)** — GraphQL's birthplace (2012, open-sourced 2015). Built to solve the mobile news feed's over/under-fetching problem.

**GitHub GraphQL API** (`api.github.com/graphql`) — Lets you fetch repo, commits, issues, and pull requests in a single query. Replaced parts of their REST API.

**Shopify** — Entire storefront API is GraphQL. Merchants query exactly the product fields their frontend needs.

**Twitter/X** — Internal use. The GraphQL schema enforces exactly what mobile clients can request.

**Airbnb, Netflix, PayPal** — All use GraphQL for their client-facing data layer.

---

## ⚖️ Trade-offs

| Concern | GraphQL | REST |
|---------|---------|------|
| Fetching efficiency | ✅ Exact data, single request | ❌ Over/under-fetching common |
| Caching | ❌ Harder (single endpoint, POST) | ✅ HTTP cache by URL |
| Learning curve | ❌ Schema + resolvers + DataLoader | ✅ Simple HTTP |
| Tooling | ✅ GraphiQL, schema introspection | ✅ Curl, Postman, browsers |
| Type safety | ✅ Strong schema contract | ❌ JSON is schemaless by default |
| File uploads | ❌ Awkward (multipart spec) | ✅ Straightforward |
| [Rate limiting](../07-Rate-Limiting/README.md) | ❌ Hard to limit by "cost" | ✅ Limit by endpoint |
| Public APIs | ❌ Exposes schema, complex auth | ✅ Easier to secure and document |

---

## ✅ When to Use GraphQL / ❌ When NOT to Use

**Use GraphQL when:**
- Multiple clients (web, iOS, Android) need **different shapes** of the same data
- You want to **reduce round-trips** on mobile or slow networks
- Your data model has **many relationships** (social graphs, e-commerce, CMSes)
- You want **self-documenting APIs** via schema introspection

**Don't use GraphQL when:**
- Simple CRUD with few relationships → **REST is fine**
- You need **HTTP caching** at the CDN level → REST URLs cache better
- Internal microservices → **gRPC** is faster and leaner
- Team is small and unfamiliar with GraphQL → cognitive overhead not worth it
- You primarily deal with **file uploads or binary data**

---

## ⚠️ Common Pitfalls

1. **Ignoring the N+1 problem** — skipping DataLoader brings a GraphQL API to its knees
2. **No query depth limiting** — a malicious client can nest queries infinitely: `{ user { posts { author { posts { author { ... } } } } } }`
3. **No query complexity scoring** — let clients count "cost" of a query before executing
4. **Over-exposing the schema** — introspection in production leaks your entire data model
5. **Mutations without auth checks** — resolver-level authorization is your responsibility
6. **Treating mutations like REST** — mutations should still be atomic and return the modified object
7. **Subscriptions at scale** — WebSocket connections are stateful; you'll need a pub/sub backplane (Redis) to fan out to many servers

---

## 🎤 Interview Tips

- **"When would you choose GraphQL over REST?"** — multiple clients needing different shapes, reducing round-trips, relationship-heavy data
- **"What is the N+1 problem?"** — 10 posts → 10 separate author queries; solve with DataLoader batching
- **"How does caching work with GraphQL?"** — harder because single POST endpoint; use persisted queries or CDN by operation name
- **"What are subscriptions?"** — real-time updates via WebSocket; the client subscribes to events (e.g., new message in a chat room)
- **"What is schema introspection?"** — clients can query `__schema` to discover all types; disable in production for security

---

## 📝 TL;DR

- GraphQL solves REST's over-fetching and under-fetching with a single, typed query endpoint
- Three operations: **Query** (read), **Mutation** (write), **Subscription** (real-time)
- Every field is resolved by a resolver function; N+1 is the killer performance bug
- **DataLoader** batches N resolver calls into 1 database query per tick
- Better than REST when: multiple clients, relationship-heavy data, mobile bandwidth matters
- Worse than REST when: simple CRUD, CDN caching needed, small team, file uploads

---

## 🧪 Test Yourself

1. What does "over-fetching" mean in the context of REST? How does GraphQL fix it?
2. You fetch 100 blog posts and each resolver fetches the author separately. How many DB queries run without DataLoader? With?
3. What is a GraphQL Subscription used for? What transport does it typically use?
4. A client sends a query 50 levels deep. What could go wrong and how do you prevent it?
5. Why is HTTP caching harder with GraphQL than REST?
6. When would you choose REST over GraphQL for a new public API?

---

## 📚 Further Reading

- [GraphQL Official Spec](https://spec.graphql.org/)
- [GitHub GraphQL API Explorer](https://docs.github.com/en/graphql/overview/explorer)
- [DataLoader (Facebook)](https://github.com/graphql/dataloader)
- [How to GraphQL](https://www.howtographql.com/)

---

<!-- nav:start -->

⬅️ **Previous:** [API Design & REST](../01-API-Design-REST/README.md) · 🏠 [Level 3 — Communication](../README.md) · ➡️ **Next:** [gRPC and RPC](../03-gRPC-and-RPC/README.md)

<!-- nav:end -->
