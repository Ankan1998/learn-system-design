# CDN (Content Delivery Network)

> A **CDN** is a geographically distributed network of servers (edge nodes) that caches your content close to your users so they get it faster, and your origin server gets much less traffic.

**Level:** 1 · **Topic:** 6 · **Prerequisites:** [Caching](../03-Caching/README.md) · [Proxies](../05-Proxies/README.md) · [DNS](../../Level-00-Foundations/05-DNS/README.md)

---

## 🎯 The Problem

Your web server is in Virginia, USA. A user in Tokyo requests your 2MB product image. The round-trip latency between Tokyo and Virginia is ~150ms. Every image, CSS file, and JavaScript bundle travels halfway around the world. Your homepage takes 4 seconds to load.

Meanwhile, another user in London requests the same image 1 second later — the image travels the Atlantic and back again. You're serving the same bytes from the same server to thousands of users worldwide, all of whom are far away.

The fix: **put copies of your content on servers in every major city in the world.**

---

## 🌍 Real-World Analogy

Imagine you're a popular author. If you print all books at one factory in New York and ship worldwide, readers in Tokyo wait weeks. Instead, you license local printers in 200 cities. When someone in Tokyo orders the book, the local Tokyo printer makes a copy and delivers it in an hour. Your New York factory only prints the first copy that a city's printer needs — after that, that city handles itself.

Your "factory" is the origin server. The local printers are CDN edge nodes (also called **Points of Presence** or **PoPs**).

---

## 🧠 Core Idea

### Edge Nodes and PoPs

A CDN operator (Cloudflare, Akamai, CloudFront, Fastly) runs **hundreds of data centers** strategically placed:
- Major internet exchange points (New York, London, Frankfurt, Tokyo, Singapore, São Paulo...)
- As close to end users as possible — sometimes inside ISPs themselves

Each data center has servers called **edge nodes** that cache your content. When a user requests content, DNS routes them to the nearest edge node.

### How a Request Flows

1. User requests `https://cdn.example.com/image.jpg`
2. DNS resolves `cdn.example.com` to the **nearest edge node's IP** (via anycast or geoDNS)
3. Edge node checks its cache:
    - **Cache HIT:** Returns the file immediately from local disk (~5–50ms)
    - **Cache MISS:** Fetches from your **origin server**, caches it, returns it (~150–400ms for first user in that region)
4. Second user in same city hits the same edge → instant cache hit (~5ms)

The first user in a region pays the origin fetch cost. Every user after that gets the cached copy.

---

## 📊 How It Works

### Global Edge Network

```mermaid
flowchart TB
    Origin["Origin Server<br/>Virginia, USA<br/>your-app.com<br/>Only hit on cache miss"]

    subgraph NA["North America"]
        NA1[New York<br/>Edge Node]
        NA2[Los Angeles<br/>Edge Node]
        NA3[Toronto<br/>Edge Node]
    end

    subgraph EU["Europe"]
        EU1[London<br/>Edge Node]
        EU2[Frankfurt<br/>Edge Node]
        EU3[Paris<br/>Edge Node]
    end

    subgraph APAC["Asia Pacific"]
        AP1[Tokyo<br/>Edge Node]
        AP2[Singapore<br/>Edge Node]
        AP3[Sydney<br/>Edge Node]
    end

    AP1 -.->|Cache miss in Tokyo:<br/>Tokyo alone fetches the file| Origin

    UserNA[User: New York] -->|2ms| NA1
    UserEU[User: London] -->|5ms| EU1
    UserAP[User: Tokyo] -->|8ms| AP1

    style Origin fill:#ffe0b2,color:#000
    style NA1 fill:#c8e6c9,color:#000
    style NA2 fill:#c8e6c9,color:#000
    style NA3 fill:#c8e6c9,color:#000
    style EU1 fill:#b3e5fc,color:#000
    style EU2 fill:#b3e5fc,color:#000
    style EU3 fill:#b3e5fc,color:#000
    style AP1 fill:#e1bee7,color:#000
    style AP2 fill:#e1bee7,color:#000
    style AP3 fill:#e1bee7,color:#000
```

*Caption: Each user is routed to the nearest edge PoP. The origin is only contacted on a cache miss — typically the first request from that region. After that, all users in the region are served locally. Here Tokyo has a miss and fetches the file for itself; New York and London already have their copies.*

---

### Cache Miss → Origin Fetch → Cache Fill

```mermaid
sequenceDiagram
    participant U1 as User 1 (Tokyo)
    participant E as Tokyo Edge Node
    participant O as Origin (Virginia)
    participant U2 as User 2 (Tokyo)

    U1->>E: GET /hero-image.jpg
    E->>E: Cache miss (not stored yet)
    E->>O: GET /hero-image.jpg (150ms RTT)
    O-->>E: 200 OK + image data
    E->>E: Store in local cache<br/>TTL from Cache-Control header
    E-->>U1: 200 OK (158ms total for User 1)

    Note over E: Image now cached at Tokyo PoP

    U2->>E: GET /hero-image.jpg
    E->>E: Cache HIT!
    E-->>U2: 200 OK (8ms total for User 2 ✓)
```

*Caption: User 1 pays the origin latency cost. All subsequent users in Tokyo get it from the edge in milliseconds.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: How Far Does the Image Travel?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-01-Building-Blocks/06-CDN/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Two users in Tokyo.** The website’s own server, the origin, is in Virginia. The CDN (content delivery network) has a server in Tokyo, called an edge. Its cache is still empty.

1. **User 1 wants an image.** DNS has sent user 1 to the nearest edge. The edge has no copy yet. This is a cache miss.
2. **The long way to Virginia.** The edge fetches the image from the origin. The trip to Virginia and back takes 150 ms.
3. **The edge keeps a copy.** User 1 gets the image after 158 ms: 150 for the long trip and 8 for the short one. The copy stays in Tokyo.
4. **User 2 wants the same.** The copy is there, which is called a cache hit. User 2 waits 8 ms, and the origin has nothing to do.

*Why can a faster server in Virginia not do the same?* The time is lost on the way, not in the server. Even in a cable light needs time to cross half the world, and no server can change that. What helps is a shorter way, so the content has to be close to the users.

**A user in London.** An edge is a CDN server that keeps copies. The Tokyo edge got the image from the origin earlier. Now user 3 in London asks the London edge for it.

1. **London starts from zero.** Every edge has its own cache. The copy in Tokyo does not help here, so London asks the origin too.
2. **A copy for London.** User 3 has to wait for the long trip, like every first visitor in a city. From now on London has its own copy.
3. **Many more visitors.** Both cities are served from nearby. However many visitors come from these two cities, the origin is not asked for this image again until the copies expire.

*Why does the origin not send the image to all cities right away?* In many cities nobody may ever ask for it. Fetching on the first request stores only what is needed, and it is easy to set up. If a big launch is coming, a push CDN does it the other way round: you upload the files to the edges in advance.

**The image changes.** The Tokyo edge has a copy of image.jpg and may keep it for one day. Now the team wants to show a new picture.

1. **A new picture in Virginia.** The team puts the new picture on the origin, under the same name as before.
2. **Tokyo shows the old one.** The copy in Tokyo is still valid, so the edge does not ask the origin. Users can see the old picture for up to a day.
3. **A new name.** Now the team names the picture image.v2.jpg and changes the page. The edge has never seen this name, so it must ask the origin.
4. **Tokyo has the new picture.** The user sees the new picture, and the edge keeps it for the next visitors. The old copy is not used any more and expires later.

*Why not tell all edges to delete the old copy?* That works too and is called a purge. But it takes seconds or minutes to reach hundreds of edges, and it does not reach the copies in people’s browsers. A new name has no old copies anywhere, so it works as soon as the page uses it.

</details>

<!-- flow:end -->

---

### Pull CDN vs Push CDN

```mermaid
flowchart LR
    subgraph Pull["Pull CDN (default for most)"]
        direction TB
        U_p[User Request] --> E_p[Edge Node<br/>Cache miss]
        E_p -->|Fetches on demand| O_p[Origin]
        O_p --> E_p
        E_p --> U_p
        Note_p[CDN pulls from origin<br/>on first request per region]
    end

    subgraph Push["Push CDN"]
        direction TB
        Dev[Developer / CI/CD] -->|Pre-upload| E_push[Edge Nodes<br/>All regions<br/>pre-populated]
        U_push[User Request] -->|Always hits| E_push
        Note_push[You push content<br/>before any user requests it]
    end

    style Pull fill:#e8f5e9,color:#000
    style Push fill:#e3f2fd,color:#000
```

*Caption: Pull CDN is simpler — just point your CDN at your origin and it handles the rest. Push CDN gives you control but requires explicit upload workflows.*

---

## 🔧 Types / Variations / Strategies

### Pull vs Push CDN

| | Pull CDN | Push CDN |
|--|----------|----------|
| **How content gets to edge** | Edge fetches from origin on first miss | You upload content proactively |
| **Operational complexity** | Low — just configure origin URL | Higher — upload pipeline required |
| **First-request latency** | High (origin fetch) | None — always pre-populated |
| **Best for** | Large, frequently accessed assets | Rarely changing content; time-critical launches |
| **Examples** | CloudFront, Cloudflare, Fastly (all pull by default) | Akamai NetStorage; Netflix Open Connect (fills its caches overnight, before anyone presses play) |

### Cache-Control Headers

The CDN respects HTTP cache headers from your origin. These headers control CDN behavior:

| Header | Example | What It Does |
|--------|---------|-------------|
| `Cache-Control: max-age=86400` | `max-age=86400` | CDN caches for 86,400 seconds (1 day) |
| `Cache-Control: s-maxage=3600` | `s-maxage=3600` | CDN caches for 1 hour (overrides max-age for CDN only) |
| `Cache-Control: no-cache` | — | CDN revalidates with origin on every request |
| `Cache-Control: no-store` | — | CDN must not cache at all |
| `Cache-Control: public` | — | Explicitly cacheable by shared caches (even if the request had an `Authorization` header) |
| `Cache-Control: private` | — | CDN must not cache — only browser may |
| `Vary: Accept-Encoding` | — | Cache separate copies per encoding (gzip vs br) |
| `ETag: "abc123"` | — | Enables conditional GET revalidation |
| `Surrogate-Key: product-42` | — | Tag-based purge (Fastly/Varnish) |

### Cache Invalidation / Purge

When you update content, old versions may sit cached at hundreds of edge nodes:

| Strategy | How | Latency to Propagate |
|----------|-----|---------------------|
| **TTL expiry** | Wait for `max-age` to expire | Minutes to hours |
| **Cache purge by URL** | API call to CDN: DELETE specific URLs | Seconds to minutes |
| **Surrogate-key purge** | Tag groups of assets, purge by tag | Seconds (Fastly, Varnish) |
| **Cache-busting** | Change the URL (e.g., `image.v2.jpg` or `image.jpg?v=2`) | Instant — new URL = no cache |

Cache-busting by URL is the most reliable and commonly used technique for versioned assets (JS bundles, CSS files).

### Origin Shielding

Without origin shielding, if you have 200 edge nodes and a cache expires, up to 200 simultaneous requests may hit your origin at once. **Origin shielding** adds a layer:

```
Edge Nodes → Shield Node (one per region) → Origin
```

Only the shield node talks to the origin. Edge nodes in the same region miss to the shield first. This dramatically reduces origin load (from 200 to ~10 simultaneous origin requests).

### Dynamic Content at the Edge

CDNs were originally for static files. Modern CDNs now handle dynamic content:
- **Edge functions / [serverless](../../Level-05-Architecture-Patterns/08-Serverless-Architecture/README.md) at edge:** Cloudflare Workers, Lambda@Edge — run code within milliseconds of every user
- **Edge-side includes (ESI):** Assemble HTML at the edge by combining static parts (cached) with dynamic fragments
- **Smart caching of API responses:** Cache `/api/products` for 60 seconds — the DB never sees individual user requests
- **A/B testing at edge:** Route a percentage of traffic to variant B without origin involvement

---

## 🏢 Real-World Examples

### Cloudflare

Cloudflare operates **300+ PoPs** in 100+ countries. It handles more internet traffic than most hyperscalers. Key features:
- **Anycast routing:** All Cloudflare PoPs share the same IP address space. BGP routing automatically sends traffic to the nearest PoP.
- **DDoS mitigation:** Absorbs multi-terabit attacks at the edge before they reach your origin
- **Cloudflare Workers:** V8-based edge functions run on every PoP — an isolate starts in about 5ms and is usually pre-warmed during the TLS handshake, so users see no cold start (compared to 100ms to 1s+ for container-based serverless)

### Amazon CloudFront

CloudFront is AWS's CDN, tightly integrated with S3, EC2, and [API Gateway](../../Level-05-Architecture-Patterns/05-API-Gateway/README.md):
- 600+ edge locations worldwide
- Supports Lambda@Edge and CloudFront Functions for edge compute
- Used by Amazon Prime Video, Amazon.com static assets, and millions of AWS customers
- Cache hit rates of 80–95% are typical for well-configured static asset delivery

### Akamai

Akamai is the oldest CDN (founded 1998) and still serves a significant portion of global internet traffic:
- **Hundreds of thousands** of edge servers in 4,000+ locations, many embedded inside ISP networks — closer to users than anyone
- Handles streaming for major media companies (NFL, Disney+, BBCSport)
- Specializes in video delivery, large file distribution, and enterprise security
- Netflix historically used Akamai before building its own CDN (Open Connect)

### Netflix Open Connect

Netflix outgrew public CDNs and built **Open Connect** — its own CDN with ~17,000 servers embedded directly inside ISPs and internet exchanges worldwide. Netflix ships physical appliances to ISPs, pre-loaded with popular content during off-peak hours. During peak evenings, a typical city's Netflix traffic never leaves the ISP's network. Netflix estimates this saves hundreds of millions in bandwidth costs annually.

---

## ⚖️ Trade-offs

| | Pros | Cons |
|--|------|------|
| **CDN in general** | Dramatically lower latency for users worldwide; reduces origin load; absorbs traffic spikes | Cost (per-GB transfer fees); cache invalidation complexity; another vendor dependency |
| **Pull CDN** | Simple setup; no operational overhead | First user per region pays origin latency; origin still handles cache refreshes |
| **Push CDN** | Predictable; no origin hits | Upload pipeline required; easy to forget to invalidate |
| **Long TTLs** | Maximum cache efficiency; lowest origin load | Stale content until TTL expires; invalidation required on every update |
| **Short TTLs** | Always fresh content | More origin requests; defeats caching purpose |
| **Cache-busting** | Instant propagation of new assets | Requires build pipeline to version file names; old URLs keep serving stale |

---

## ✅ When to Use / ❌ When NOT to Use

**Use a CDN When:**
- Your users are geographically distributed (any public-facing website)
- You serve static assets: images, CSS, JS, videos, fonts, PDFs
- You need to absorb traffic spikes or DDoS protection
- You want to offload origin bandwidth costs

**CDN Helps With:**
- API responses that are the same for all users and can be cached briefly (product listings, news feeds)
- Video streaming — CDN is essentially mandatory for large-scale video delivery

**Do NOT Cache With CDN:**
- Personalized content (user-specific dashboards, account pages) — unless you segment by cookie
- Real-time data that changes every second
- Content with authentication required per request (use `Cache-Control: private`)

---

## ⚠️ Common Pitfalls

1. **Caching private content:** If your CDN caches a page with `Set-Cookie: session_id=...` without `Cache-Control: private`, the next user may receive the previous user's session. Always set proper cache headers on authenticated responses.

2. **Forgetting to purge on deploy:** After deploying new HTML, your CDN may still serve the old version. Either use short TTLs for HTML (60 seconds), implement purge-on-deploy in your CI/CD pipeline, or use cache-busting URLs.

3. **Vary header explosion:** `Vary: User-Agent` tells the CDN to cache a separate copy per user agent string. There are thousands of unique user agent strings. This defeats caching. Only use `Vary: Accept-Encoding` (for gzip vs brotli) unless you have very specific needs.

4. **Not using origin shielding:** Without origin shielding, a cache expiration across 200 PoPs can send 200 simultaneous requests to your origin. Enable origin shielding for expensive-to-compute responses.

5. **Assuming CDN = infinite scale:** A CDN drastically reduces origin load, but your origin still needs to handle cache misses and dynamic requests. If your origin can't handle the miss load, a CDN's traffic spike protection is incomplete.

---

## 🎤 Interview Tips

- **State the core benefit clearly:** "CDN puts content at the edge — near users — so round-trip time drops from 150ms to 5ms for static assets, and origin servers see dramatically less traffic."
- **Distinguish static vs dynamic:** Show you know CDNs are evolving beyond static files — edge functions, API caching, A/B testing at edge.
- **Bring up cache-busting:** It's the practical solution to "how do you deploy new code immediately?" Answer: content-hashed filenames in your build pipeline.
- **Origin shielding shows depth:** Most candidates just say "CDN caches stuff." Mentioning origin shielding (the shield tier between edges and origin) signals production experience.
- **Compare CDN to a reverse proxy:** "A CDN is fundamentally a globally distributed reverse proxy + cache. Cloudflare is essentially a reverse proxy running in 300+ PoPs worldwide."

---

## 📝 TL;DR

- A CDN caches your content at **edge nodes** near users worldwide, cutting latency from 150ms+ to under 20ms for returning requests.
- **Pull CDN** fetches from origin on the first miss per region; **push CDN** requires you to upload content proactively.
- **Cache-Control headers** control TTL; **cache purge** or **URL cache-busting** handles invalidation on deploy.
- **Origin shielding** adds a regional tier to prevent thundering herd from hitting your origin on cache expiry.
- Modern CDNs support **edge compute** (Cloudflare Workers, Lambda@Edge) — run logic within milliseconds of every user.

---

## 🧪 Test Yourself

1. A user in Singapore requests an image from your origin server in Frankfurt. What happens on the first request vs the tenth request to the same CDN edge node?
2. You deploy a new version of your JS bundle. How do you ensure users receive the new version immediately without setting a 0-second TTL on every request?
3. What does `Cache-Control: s-maxage=3600, max-age=0` mean for a CDN vs a browser?
4. What is origin shielding and why is it important?
5. Your product page shows the user's account balance. Should this page be cached by a CDN? How would you handle it?

---

## 📚 Further Reading

- [Cloudflare Learning: What is a CDN?](https://www.cloudflare.com/learning/cdn/what-is-a-cdn/)
- [AWS CloudFront Developer Guide](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html)
- [HTTP Caching (MDN)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Caching)
- [Netflix Open Connect](https://openconnect.netflix.com/en/)
- [Fastly Surrogate Keys (Tag-based Purge)](https://www.fastly.com/blog/surrogate-keys-part-1/)

---

<!-- nav:start -->

⬅️ **Previous:** [Proxies](../05-Proxies/README.md) · 🏠 [Level 1 — Building Blocks](../README.md) · ➡️ **Next:** [Stateless vs Stateful](../07-Stateless-vs-Stateful/README.md)

🧩 **See it applied in:** [01 · URL Shortener](../../Bonus-Real-World-Architectures/01-URL-Shortener/README.md) · [09 · YouTube / Netflix](../../Bonus-Real-World-Architectures/09-YouTube-Netflix-Streaming/README.md) · [14 · Google Drive / Dropbox](../../Bonus-Real-World-Architectures/14-Google-Drive-Dropbox/README.md) · [15 · Google Maps](../../Bonus-Real-World-Architectures/15-Google-Maps/README.md) · [22 · Google Search](../../Bonus-Real-World-Architectures/22-Google-Search/README.md) · [25 · Live Streaming (Twitch / YouTube Live)](../../Bonus-Real-World-Architectures/25-Live-Streaming/README.md) · [33 · Content Delivery Network (CDN)](../../Bonus-Real-World-Architectures/33-Content-Delivery-Network/README.md)

<!-- nav:end -->
