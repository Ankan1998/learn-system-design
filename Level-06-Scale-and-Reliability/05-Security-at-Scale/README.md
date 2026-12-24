# Security at Scale

> Security at scale means layering authentication, authorization, encryption, and threat mitigation so that your system stays safe even when attackers have unlimited time, money, and bots.

**Level:** 6 · **Topic:** 5 · **Prerequisites:** [Observability](../01-Observability/README.md), [Deployment Strategies](../04-Deployment-Strategies/README.md)

---

## 🎯 The Problem

Once your API is public, it is hammered — constantly. Bots probe for weak passwords. Scrapers hit every endpoint. Credential-stuffing tools replay billions of leaked username/password pairs. A single misconfigured S3 bucket exposes millions of records and earns you a front-page headline.

At small scale you can get away with a single lock on the door. At scale you cannot:

- A 3.8 Tbps DDoS (Cloudflare, 2024) overwhelms any single firewall.
- A stolen [JWT](../../Level-03-Communication/08-Authentication-and-Authorization/README.md) that never expires gives an attacker permanent access.
- One overly-permissive IAM role can let a compromised Lambda drain your entire database.

Security at scale is not one thing — it is a system of overlapping defenses that assumes every layer will eventually be breached.

---

## 🌍 Real-World Analogy

Think of a modern international airport. There is no single lock on the front door. Instead you pass through:

1. **Check-in** — identity verified against a passport (authentication).
2. **Ticket scan** — are you allowed on *this* flight? (authorization).
3. **Security screening** — bags X-rayed, liquids checked (input validation / WAF).
4. **Boarding gate** — ticket checked a second time (defense in depth).
5. **In-flight** — crew monitors behavior (anomaly detection / observability).

Each checkpoint is independent. Bypassing one does not grant access to the rest. That is defense in depth.

---

## 🧠 Core Idea

**Defense in depth** — never rely on a single control. Assume the outer layer will be compromised and make sure the next layer still holds.

**Authentication vs Authorization**

| Concept | Question it answers | Example |
|---|---|---|
| Authentication (AuthN) | Who are you? | Username + password, TOTP, passkey |
| Authorization (AuthZ) | What are you allowed to do? | RBAC roles, IAM policies, OAuth scopes |

You cannot authorize a user you have not authenticated. But authentication alone is not enough — a valid user should still only reach resources they are permitted to touch.

**Zero-trust architecture** — "never trust, always verify." Every request — even from inside the VPC — must carry a valid, short-lived credential. There is no trusted network perimeter. Google's BeyondCorp model (started ~2011, paper published 2014) pioneered this: Googlers access internal apps from coffee shops the same way they access them from the office.

*Defense in depth as a request path. Each layer assumes the one before it has already been breached.*

```mermaid
flowchart LR
    NET["Internet"]
    EDGE["Edge: CDN + WAF<br/>absorbs DDoS, blocks SQLi and XSS patterns,<br/>rate limits per IP"]
    GW["API gateway<br/>TLS termination, authentication,<br/>per-user rate limits, authorization"]
    MESH["Services on a mesh<br/>mTLS between services,<br/>least-privilege service identities"]
    DATA["Data layer<br/>encryption at rest, KMS-held keys,<br/>row-level security, no raw card numbers"]
    AUDIT["Audit and detection<br/>immutable logs, anomaly alerts,<br/>break-glass access reviews"]

    NET --> EDGE --> GW --> MESH --> DATA
    EDGE -.-> AUDIT
    GW -.-> AUDIT
    MESH -.-> AUDIT
    DATA -.-> AUDIT

    style EDGE fill:#fef9c3,color:#000
    style GW fill:#dbeafe,color:#000
    style MESH fill:#dbeafe,color:#000
    style DATA fill:#bbf7d0,color:#000
    style AUDIT fill:#e5e7eb,color:#000
```

*Caption: Zero trust means the mesh and data layers don't relax just because a request came through the gateway. Every layer verifies; every layer logs.*

---

## 📊 How It Works

### OAuth 2.0 / OIDC Authorization Code Flow

```mermaid
sequenceDiagram
    actor User
    participant CA as Client App
    participant AS as Authorization Server
    participant RS as Resource Server (API)

    User->>CA: Click "Sign in with Google"
    CA-->>User: Redirect to the authorization server (client_id, scope, redirect_uri, state)
    User->>AS: The browser follows the redirect
    AS-->>User: Show login and consent screen
    User->>AS: Log in and grant consent
    AS-->>User: Redirect back to the app with authorization_code and state
    User->>CA: The browser delivers code and state
    CA->>AS: POST /token (code + client_secret), server to server
    AS->>CA: access_token (JWT, 1 h TTL) + refresh_token
    CA->>RS: GET /api/data (Authorization: Bearer <access_token>)
    RS->>RS: Verify JWT signature & expiry
    RS->>CA: 200 OK — protected data
```

*Caption: The user's password never reaches the client app. Both redirects pass through the user's browser, so only a short-lived authorization code travels that way; the app swaps it for tokens in a separate server-to-server call. The API only verifies the JWT signature and expiry.*

### Key Concepts

**Sessions vs JWT tokens**

- **Sessions**: server stores state (Redis, DB). Token is an opaque ID. Easy to revoke — just delete the session. Requires sticky storage or a shared session store.
- **JWT (JSON Web Token)**: server is stateless — the token carries all claims, signed with a secret or private key. No DB lookup on every request. *Downside*: cannot be revoked before expiry. Mitigate with short TTLs (15 min access token, 7-day refresh token).

**TLS in transit** — All traffic must use TLS 1.2+. TLS 1.3 is preferred (fewer round-trips, forward secrecy by default). Never transmit credentials over HTTP, even internally.

**Encryption at rest** — Databases, S3 buckets, and disk volumes should be encrypted (AES-256). GCP Cloud SQL and Azure SQL encrypt by default, and S3 has encrypted every new object since 2023. On AWS RDS and EBS it is a setting chosen at creation time, so enforce it account-wide rather than trusting each team to tick the box.

**Secrets management** — Never store secrets in code or environment variables committed to git. Use:
- **HashiCorp Vault** — dynamic secrets, auto-rotation, audit logs.
- **AWS Secrets Manager** — native AWS integration, automatic rotation for RDS credentials.
- **GCP Secret Manager / Azure Key Vault** — cloud-native equivalents.

The rule: a secret that has never touched a `.env` file checked into git is a secret that has never leaked.

---

## 🔧 Types / Variations / Strategies

### Common Attacks

| Attack | How it works | Defense |
|---|---|---|
| **DDoS** | Flood the server with traffic from thousands of IPs until it falls over | CDN-level absorption (Cloudflare, AWS Shield), [rate limiting](../../Level-03-Communication/07-Rate-Limiting/README.md), anycast routing |
| **SQL Injection** | Inject SQL via user input: `' OR 1=1 --` | Parameterized queries / prepared statements; ORM; input validation |
| **XSS (Cross-Site Scripting)** | Inject JavaScript into a page that other users view | Content-Security-Policy header; output encoding; framework escaping (React, Angular do this by default) |
| **CSRF (Cross-Site Request Forgery)** | Trick a logged-in user's browser into making a request they did not intend | CSRF tokens (double-submit cookie pattern); `SameSite=Strict` cookies |
| **Credential Stuffing** | Replay billions of leaked username/password pairs from data breaches | MFA; breached-password detection (HaveIBeenPwned API); account lockout + CAPTCHA |

*Where each defense lives. Attacks are caught at the layer that can see them — floods at the edge, malformed input in the app, weak credentials at the identity provider.*

```mermaid
flowchart TD
    REQ["Incoming request"]
    E{"Edge and WAF"}
    G{"Gateway and identity provider"}
    A{"Application code"}
    D{"Database"}
    OK["Request served"]

    REQ --> E
    E -->|"volumetric flood"| DDOS["DDoS: absorbed by CDN capacity,<br/>anycast, rate limits"]
    E -->|"known attack signature"| WAFB["SQLi or XSS payload: blocked by WAF rules"]
    E -->|"clean"| G
    G -->|"millions of login attempts"| STUFF["Credential stuffing: throttling,<br/>breached-password checks, MFA step-up"]
    G -->|"authenticated"| A
    A -->|"untrusted input"| SQLI["SQL injection: parameterized queries"]
    A -->|"rendering user content"| XSS["XSS: output encoding, CSP header"]
    A -->|"state-changing form"| CSRF["CSRF: SameSite cookies, CSRF tokens"]
    A -->|"validated"| D
    D -->|"least privilege, encrypted"| OK

    style E fill:#fef9c3,color:#000
    style G fill:#dbeafe,color:#000
    style A fill:#dbeafe,color:#000
    style D fill:#bbf7d0,color:#000
    style DDOS fill:#fecaca,color:#000
    style WAFB fill:#fecaca,color:#000
    style STUFF fill:#fecaca,color:#000
    style SQLI fill:#fecaca,color:#000
    style XSS fill:#fecaca,color:#000
    style CSRF fill:#fecaca,color:#000
    style OK fill:#bbf7d0,color:#000
```

*Caption: A WAF catches the obvious payloads, but parameterized queries and output encoding in the application are the real fix — the WAF is a net under the net.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Which Layer Stops the Attack?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-06-Scale-and-Reliability/05-Security-at-Scale/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**An honest request.** A customer searches her own orders for “shoes”. The request passes one layer after the other.

1. **The edge looks first.** The edge holds back floods. Its web application firewall (WAF) blocks known attack patterns. This request looks normal.
2. **Who is asking?** The gateway checks the login token. Now the app knows that customer 42 is asking.
3. **Only her own orders.** The app asks only for orders of customer 42. A valid login does not mean that you may see everything.

*The gateway has checked the login. Why does the app look at the customer number again?* They answer two different questions. Authentication asks who you are. Authorization asks what you may do. A customer with a perfectly valid login must still not see the orders of other customers, and only the app knows which order belongs to whom.

**Floods and passwords.** An attacker controls thousands of machines. First comes a flood of requests, then stolen passwords. The first filter is the edge with its web application firewall (WAF).

1. **A flood of requests.** This is a DDoS attack (distributed denial of service). The edge has locations all over the world that share the load and drop the flood.
2. **Stolen passwords.** Now each machine sends only a few login attempts with leaked passwords. Each attempt looks like one of a normal user.
3. **The gateway sees the pattern.** The gateway sees the failed logins of all machines together. It slows them down and refuses most of them.
4. **One password is right.** One leaked password still works. The gateway also asks for a code from the user’s phone, and the attacker does not have it.

*Why not stop all attacks at the edge, before they come in?* The edge sees where traffic comes from and what a request looks like. It does not know which logins fail or whose order is whose. Each layer can only stop what it can see, so each kind of attack needs a guard at the right place.

**SQL in the search box.** An attacker with an ordinary account types a piece of SQL, “OR 1=1”, into the search box. It means “always true” and should return every order.

1. **The firewall knows this one.** This is SQL injection. The pattern is well known, so the web application firewall (WAF) at the edge blocks the request.
2. **The same trick in disguise.** Written in another way, the text fits no known pattern. The login is valid too, so two layers let it pass.
3. **The app treats it as text.** The app sends the command and the user’s text to the database separately. The database looks for an order with this strange name and finds none.

*If the app is safe anyway, what is the firewall good for?* It stops the many simple attempts early, and it helps when one forgotten page is not safe yet. But it only knows patterns, and attackers change them. The real repair is in the app. The firewall is the net under it.

**A careless app.** An attacker types SQL into the search box, written so that the web application firewall (WAF) does not know it. This app glues the user’s text into its own SQL command.

1. **Past the first two layers.** The firewall does not know this spelling, and the login is valid. The text reaches the app.
2. **The text becomes a command.** Now the text is part of the command. The database returns every order, and the attacker reads them all.
3. **The attacker wants more.** The account of this app may read the orders and nothing else. The database refuses. The harm is real, but it has a limit.

*The app was careless. Which decision kept it from getting worse?* Least privilege: every program gets only the rights it needs. With full rights the attacker could have read or deleted every table. Nobody can promise that no layer ever fails, so each one is built as if the layer before it had already been broken.

</details>

<!-- flow:end -->

### Auth Methods

| Method | Stateful? | Best for | Drawback |
|---|---|---|---|
| **Sessions** | Yes (server-side) | Traditional web apps, easy revocation | Requires shared session store at scale; sticky sessions |
| **JWT** | No (client-side) | Stateless microservices, mobile apps | Cannot revoke without a blocklist; token bloat if claims grow |
| **OAuth 2.0** | Depends on impl. | Delegated access (third-party apps acting on behalf of users) | Complex flow; misconfigurations are common (open redirects, PKCE missing) |
| **OIDC** | Depends on impl. | Federated identity (SSO) on top of OAuth 2.0 | Adds ID token on top of OAuth — more to validate correctly |

### Additional Strategies

**Rate limiting** — Limit requests per IP, per user, or per API key. Typical pattern: 100 requests/minute for authenticated users, 10/minute for anonymous. Return `429 Too Many Requests` with a `Retry-After` header. Implement at the gateway layer (Kong, AWS [API Gateway](../../Level-05-Architecture-Patterns/05-API-Gateway/README.md), Nginx) so it happens before your app code runs.

**WAF (Web Application Firewall)** — Sits in front of your app and blocks requests matching known attack patterns (OWASP CRS rule set). AWS WAF, Cloudflare WAF, and ModSecurity can block SQLi and XSS before your code ever sees the request.

**Principle of least privilege** — Every user, service account, and IAM role should have only the permissions it needs and nothing more. An S3-reading Lambda should not have `s3:DeleteObject`. Audit permissions quarterly. AWS IAM Access Analyzer and GCP IAM Recommender will tell you which permissions are unused.

---

## 🏢 Real-World Examples

**Cloudflare — DDoS mitigation at 3.8 Tbps**
In September 2024, Cloudflare mitigated what was then the largest DDoS ever recorded: 3.8 terabits per second, sustained for ~65 seconds. This was possible because Cloudflare's anycast network spans 330+ cities — the attack traffic is absorbed at the edge, never reaching the origin. No single data center sees the full load.

**Google BeyondCorp — zero-trust in production**
Google published the BeyondCorp research paper in 2014 and has been running it internally since around 2011. The model: no corporate VPN. Every request carries a short-lived credential tied to device posture (OS version, disk encryption status) and user identity. Access is granted at the application layer, not the network layer. Google Workspace and GCP's Identity-Aware Proxy (IAP) bring this model to customers.

**AWS IAM — least privilege at cloud scale**
AWS IAM lets you express permissions at the level of individual API actions (`s3:GetObject` vs `s3:*`). Best practice at scale: use IAM roles (not long-lived access keys), enable AWS Organizations SCPs to set guardrails across accounts, and use AWS IAM Access Analyzer to surface policies that allow public access or cross-account access you did not intend.

---

## ⚖️ Trade-offs

| Decision | Upside | Downside |
|---|---|---|
| JWT (stateless) | No DB lookup per request; scales horizontally | Cannot revoke before expiry; must wait out TTL or maintain a blocklist |
| Sessions (stateful) | Instant revocation; small token size | Shared session store is a bottleneck; sticky sessions or Redis required |
| Strict CSP | Prevents XSS effectively | Breaks inline scripts; requires careful policy authoring; harder for legacy apps |
| MFA everywhere | Drastically reduces credential-stuffing success | Adds friction; increases support load (lost authenticator apps) |
| Short JWT TTL (15 min) | Limits damage from leaked tokens | Requires refresh token flow; more round-trips |

Security and user experience pull in opposite directions. Your job is to find a calibration that matches your threat model — a banking app and a recipe blog do not need the same friction.

---

## ✅ When to Use / ❌ When NOT to Use

**Use these patterns when:**
- You have public-facing endpoints (rate limiting and WAF are non-negotiable).
- You handle PII, financial data, or health records (encryption at rest + in transit is required by [GDPR](../09-Data-Privacy-and-Encryption/README.md), PCI-DSS, HIPAA).
- You run microservices with service-to-service communication (mTLS or short-lived service tokens).
- You allow third-party integrations (OAuth 2.0 with scoped tokens).

**You might simplify when:**
- It is an internal tool on a private network with a handful of known users — you might not need OAuth2, but you still need HTTPS and least privilege.
- Early prototype with no real user data — but build the habit early; retrofitting security is expensive.

Never skip: HTTPS/TLS, input validation, and least-privilege IAM. These are baseline everywhere.

---

## ⚠️ Common Pitfalls

**Storing secrets in code or environment variables**
`.env` files get committed. CI logs print env vars. Use a secrets manager. Rotate credentials if they were ever exposed.

**JWTs without expiry (or with a 10-year TTL)**
A JWT with no `exp` claim is a permanent credential. Set `exp` to 15 minutes for access tokens. A stolen token with a 10-year TTL is as bad as a stored plaintext password.

**Overly broad IAM permissions**
`"Action": "*", "Resource": "*"` is a disaster waiting to happen. Scope every policy to the minimum required actions and resources. Regularly prune permissions that have not been used in 90 days.

**No rate limiting**
Without rate limiting, a single script can attempt millions of password guesses or scrape your entire database via your own API. Add rate limiting at the gateway before your first public launch.

**Storing tokens in `localStorage`**
`localStorage` is accessible to any JavaScript on your page. An XSS vulnerability can exfiltrate your access token silently. Store tokens in `HttpOnly` cookies (not accessible to JS) and rely on CSRF protection instead.

**Logging sensitive data**
Request logging that captures Authorization headers, passwords in query strings, or PII in request bodies creates a secondary breach vector. Scrub sensitive fields before logging.

---

## 🎤 Interview Tips

- **Always mention HTTPS/TLS first.** It is the baseline. If you say "the client sends credentials to the server" without mentioning TLS, an interviewer will notice.
- **Distinguish AuthN from AuthZ clearly.** "Authentication is who you are; authorization is what you are allowed to do. They are separate concerns with separate systems."
- **Explain where tokens live.** `HttpOnly` cookie vs `localStorage` is a classic follow-up. The right answer: `HttpOnly` cookie for web apps (not accessible to JS, requires CSRF token); native mobile apps, where XSS is not a threat, use the OS secure store (Keychain / Keystore) instead.
- **Know the JWT trade-off.** Stateless = no revocation without extra infrastructure. If asked "how do you log someone out immediately?" the answer is: maintain a token blocklist (Redis set of revoked JTI claims) checked on every request — which reintroduces statefulness.
- **Mention defense in depth.** Never describe a single control as "the solution." Layer WAF → rate limiting → input validation → least-privilege → encryption.
- **Bring up zero-trust if discussing microservices.** "Inside the VPC is not automatically trusted. Every service authenticates with a short-lived token."

---

## 📝 TL;DR

- Defense in depth: layer multiple controls so one failure does not mean total breach.
- Authentication (who) and authorization (what) are separate — implement both.
- Use HTTPS/TLS everywhere, encrypt data at rest, and store secrets in a secrets manager (never in code).
- JWTs are stateless and fast but cannot be revoked; sessions are revokable but need shared storage.
- Rate limit and WAF at the edge, before your app code runs.
- Least privilege: every identity gets only the permissions it actually needs.
- Zero-trust: verify every request, even from inside your own network.

---

## 🧪 Test Yourself

1. A user's JWT is stolen. The token has a 24-hour TTL and there is no blocklist. What are your options, and what is the architectural lesson?
2. You are designing an API that third-party developers will integrate with. Should you use API keys, OAuth 2.0, or both? When would you use each?
3. Your new service needs to read from an S3 bucket and write to a DynamoDB table. Describe the IAM policy you would attach to its execution role (be specific about actions and resources).
4. A penetration tester reports that your login endpoint has no rate limiting and no CAPTCHA. Walk through how you would fix this at the infrastructure level without changing application code.
5. Explain the difference between XSS and CSRF. What defense works for one but not the other?
6. Your team wants to adopt zero-trust internally. What is the first thing you would change, and what is the hardest migration challenge?

---

## 📚 Further Reading

- [OWASP Top 10](https://owasp.org/www-project-top-ten/) — the canonical list of the ten most critical web application security risks, updated regularly.
- [OAuth 2.0 RFC 6749](https://datatracker.ietf.org/doc/html/rfc6749) — the full specification; worth at least skimming sections 1–4 before any interview at a company that uses OAuth.
- [PKCE RFC 7636](https://datatracker.ietf.org/doc/html/rfc7636) — Proof Key for Code Exchange; required for public clients (SPAs, mobile apps) to prevent authorization code interception.
- [Google BeyondCorp paper](https://research.google/pubs/beyondcorp-a-new-approach-to-enterprise-security/) — the original 2014 paper that defined the zero-trust model most cloud vendors now implement.
- [JWT Best Practices RFC 8725](https://datatracker.ietf.org/doc/html/rfc8725) — what to validate, what algorithms to avoid (`alg: none`), and how to set claims correctly.
- [HashiCorp Vault documentation](https://developer.hashicorp.com/vault/docs) — practical guide to dynamic secrets, secret rotation, and audit logging.
- [Cloudflare DDoS Threat Report](https://radar.cloudflare.com/reports/ddos) — quarterly data on DDoS attack size, duration, and vectors; great for grounding answers in real numbers.

---

<!-- nav:start -->

⬅️ **Previous:** [Deployment Strategies](../04-Deployment-Strategies/README.md) · 🏠 [Level 6 — Scale & Reliability](../README.md) · ➡️ **Next:** [Multi-Region and Geo-Distribution](../06-Multi-Region-and-Geo-Distribution/README.md)

🧩 **See it applied in:** [41 · Online Code Judge (LeetCode / HackerRank)](../../Bonus-Real-World-Architectures/41-Online-Code-Judge/README.md) · [44 · Identity & Access Management Service (Auth0 / Okta)](../../Bonus-Real-World-Architectures/44-Identity-and-Access-Service/README.md)

<!-- nav:end -->
