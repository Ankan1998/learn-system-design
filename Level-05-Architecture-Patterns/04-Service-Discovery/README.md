# Service Discovery

> **Service Discovery** is the mechanism by which services in a distributed system find and communicate with each other, even when service instances are constantly starting, stopping, and moving to new IP addresses.

**Level:** 5 · **Topic:** 4 · **Prerequisites:** [Monolith vs Microservices](../01-Monolith-vs-Microservices/README.md) · [Load Balancing](../../Level-01-Building-Blocks/02-Load-Balancing/README.md)

---

## 🎯 The Problem

In a microservices architecture, services run as multiple instances across many machines. Unlike a traditional setup where you point your app at `db.company.com:5432` and that IP never changes, in a containerized world:

- The Payment Service might have 10 instances running on different machines
- Every time [Kubernetes](../../Level-06-Scale-and-Reliability/07-Containers-and-Orchestration/README.md) restarts a pod, it gets a new IP address
- Instances scale up and down based on load — you don't know how many will exist
- A hardcoded IP list in your config file is impossible to maintain

**How does Service A find Service B when B has 10 instances, all with dynamic IPs, that change constantly?**

---

## 🌍 Real-World Analogy

Imagine you need a plumber. You don't call every plumber in the city directly (you don't have all their numbers). Instead, you call a **directory service** — Yelp, Angi, or a local union — and ask "give me an available plumber near me." The directory knows who's registered, who's available (health checks), and can route you to the right one.

That's a **service registry**: a phonebook that services register with when they start, deregister from when they stop, and that clients (or load balancers) query to find healthy instances.

---

## 🧠 Core Idea

Service discovery has two main responsibilities:

1. **Registration:** Services announce themselves ("I'm the Payment Service, my IP is 10.0.1.42, port 8080, I'm healthy")
2. **Lookup:** Clients or infrastructure find the right service ("Give me a healthy Payment Service instance")

There are two ways to split this responsibility: **client-side** and **server-side** discovery.

---

## 📊 How It Works

### Client-Side Discovery

```mermaid
sequenceDiagram
    participant OS as Order Service (client)
    participant SR as Service Registry<br/>(Consul/Eureka)
    participant PSI as Payment Instance<br/>(10.0.1.42)

    PSI->>SR: Register {name: "payment-svc", ip: "10.0.1.42", port: 8080}
    PSI->>SR: Heartbeat (every 10s)
    Note over SR: A second instance, 10.0.1.55, has registered too

    OS->>SR: Query "payment-svc"
    SR-->>OS: [{ip: "10.0.1.42", port: 8080}, {ip: "10.0.1.55", port: 8080}]

    OS->>OS: Client-side load balance: pick instance
    OS->>PSI: POST /payments (to 10.0.1.42:8080)
    PSI-->>OS: 200 OK
```

*Caption: In client-side discovery, the service client queries the registry and chooses an instance itself. Netflix's Ribbon library is the classic example. Your Order Service contains the load-balancing logic.*

---

### Server-Side Discovery

```mermaid
sequenceDiagram
    participant OS as Order Service (client)
    participant LB as Load Balancer / Router<br/>(AWS ALB, Kubernetes Service)
    participant SR as Service Registry
    participant PSI as Payment Instance

    loop In the background, not per request
        LB->>SR: Query "payment-svc"
        SR-->>LB: [{ip: "10.0.1.42"}, {ip: "10.0.1.55"}]
    end

    OS->>LB: POST /payments (no IP needed, just service name)
    LB->>PSI: Forward request to 10.0.1.42:8080
    PSI-->>LB: 200 OK
    LB-->>OS: 200 OK
```

*Caption: In server-side discovery, the client just calls a well-known endpoint. The load balancer or service mesh handles registry lookups and routing. Clients stay simple; the infrastructure does the work.*

---

### Self-Registration vs Third-Party Registration

```mermaid
graph TD
    subgraph "Self-Registration"
        SVC1[Service Instance] -->|on startup: register<br/>on shutdown: deregister| REG1[(Service Registry)]
        SVC1 -->|periodic heartbeat| REG1
    end

    subgraph "Third-Party Registration"
        SVC2[Service Instance]
        ORCH[Orchestrator<br/>e.g. Kubernetes] -->|watches pod lifecycle| SVC2
        ORCH -->|register/deregister on behalf| REG2[(Service Registry)]
    end

    style REG1 fill:#fff3cd,color:#000
    style REG2 fill:#fff3cd,color:#000
    style ORCH fill:#d4edda,color:#000
```

*Caption: With self-registration, services manage their own lifecycle in the registry. With third-party registration (more common in Kubernetes), the platform registers services automatically based on pod events.*

---

### Health Checks

```mermaid
graph LR
    SR[(Service Registry)] -->|HTTP GET /health<br/>every 10s| I1[Instance 1<br/>✅ healthy]
    SR -->|HTTP GET /health<br/>every 10s| I2[Instance 2<br/>✅ healthy]
    SR -->|HTTP GET /health<br/>every 10s| I3[Instance 3<br/>❌ timeout]

    I3 -.->|"no answer: registry<br/>deletes the entry"| SR

    Client([Client Query]) --> SR
    SR -->|return only healthy| Pool["[Instance 1, Instance 2]"]

    style SR fill:#fff3cd,color:#000
    style I1 fill:#d4edda,color:#000
    style I2 fill:#d4edda,color:#000
    style I3 fill:#f8d7da,color:#000
    style Pool fill:#d4edda,color:#000
```

*Caption: The registry periodically probes each registered instance. This is the alternative to the heartbeats above: either the registry asks, or the instances report in. Unhealthy instances are removed from the pool automatically, preventing clients from routing to dead services.*

<!-- flow:start -->

<a id="watch"></a>

### 🎬 Watch It Move: Who Is Running, and Where?

▶️ **[Play the animation on the website](https://ankan1998.github.io/learn-system-design/Level-05-Architecture-Patterns/04-Service-Discovery/#watch)** and step through it one message at a time.

<details>
<summary>The same steps as text</summary>

**Ask the registry.** The Order Service needs the Payment Service. Two instances of it are starting, and nobody knows their addresses yet.

1. **The instances register.** Each instance tells the registry its name and address. After that it sends a heartbeat every 10 seconds, a short “still here”.
2. **Look up the addresses.** The Order Service asks by name and gets both addresses. It keeps a copy, so it does not have to ask every time.
3. **Pick one and call it.** The Order Service picks an instance itself and calls it directly. This is client-side discovery.

*Why not write the two addresses into a config file?* Because they change all the time. A restarted instance usually has a new address, and under load more instances appear. A file would soon be wrong. The registry is kept up to date by the instances themselves.

**An instance crashes.** A registry lists the running instances. Each one sends it a heartbeat every 10 seconds, a short “still here”. After 30 seconds without one, its entry expires.

1. **Payment 1 crashes.** Payment 1 is gone without saying goodbye. Only Payment 2 still sends heartbeats.
2. **The next payment.** Both lists still contain the dead instance, so the Order Service calls it. No answer comes, and the request fails.
3. **Try the other one.** The Order Service tries again with the second address, and that works. Discovery alone would not have saved this request.
4. **The entry expires.** For 30 seconds no heartbeat has come from Payment 1. The registry deletes its entry.
5. **The copy is refreshed.** The Order Service asks again, as it does from time to time. From now on it no longer calls the dead instance.

*Why does the registry not delete an entry after the first missing heartbeat?* One heartbeat can get lost, or an instance can be slow for a moment. Deleting healthy instances too early would push their load onto the others. So there is always a gap, typically 30 to 90 seconds, and callers need timeouts, retries and circuit breakers for it.

**A balancer in front.** Between the Order Service and the payment instances stands a load balancer. It finds them in a registry, the list of running instances. This is server-side discovery.

1. **The balancer keeps a list.** The load balancer copies the list from the registry in the background, again and again. No request has to wait for that.
2. **Two payments come in.** The Order Service calls one fixed address. The load balancer picks an instance for each payment and passes the answers back.
3. **A third instance starts.** Payment 3 registers. With its next update the load balancer knows about it.
4. **The next payment.** The Order Service does the same as before. It never learns which instance did the work.

*Which way is better, with a balancer or without?* It depends. With a balancer the services stay simple, in any programming language, but each request takes one more hop. Without it the request goes straight to the instance, but every service needs the code for looking up, choosing and trying again.

</details>

<!-- flow:end -->

---

### DNS-Based Discovery (Kubernetes CoreDNS)

```mermaid
graph TD
    POD[Service Client Pod] -->|"DNS lookup:<br/>payment-svc.default.svc.cluster.local"| DNS[CoreDNS]
    DNS -->|"returns ClusterIP:<br/>10.96.0.42"| POD
    POD -->|"TCP to 10.96.0.42:8080"| KS["Kubernetes Service<br/>(virtual IP)"]
    KS -->|"kube-proxy picks one pod<br/>for this connection"| P1[Pod 10.0.1.10]
    KS -.->|"other connections"| P2[Pod 10.0.1.11]
    KS -.->|"other connections"| P3[Pod 10.0.1.12]

    style DNS fill:#d4edda,color:#000
    style KS fill:#fff3cd,color:#000
    style P1 fill:#d4e0f7,color:#000
    style P2 fill:#d4e0f7,color:#000
    style P3 fill:#d4e0f7,color:#000
```

*Caption: Kubernetes provides DNS-based discovery out of the box. Each Service gets a stable DNS name. CoreDNS resolves it to the Service's ClusterIP (a virtual IP), which kube-proxy forwards to healthy pods via iptables rules.*

---

## 🔧 Types / Variations / Strategies

### Discovery Style Comparison

| | Client-Side Discovery | Server-Side Discovery |
|--|----------------------|----------------------|
| **Who queries registry?** | The client service | Load balancer / router |
| **Load balancing logic** | In the client | In the infrastructure |
| **Client complexity** | Higher (client needs SDK) | Lower (client calls one endpoint) |
| **Language flexibility** | Lower (SDK per language) | Higher (any client works) |
| **Examples** | Netflix Eureka + Ribbon | Kubernetes, AWS ALB, Consul + Envoy |
| **Latency** | One less hop | One extra hop (LB) |

### Registration Style Comparison

| | Self-Registration | Third-Party Registration |
|--|------------------|-------------------------|
| **Who registers?** | The service itself | External orchestrator |
| **Coupling** | Service code knows about registry | Service code is unaware of registry |
| **Deregistration on crash** | TTL/heartbeat expiry | Orchestrator event-driven |
| **Best with** | Traditional VMs, bare-metal | Kubernetes, ECS, Nomad |

### Service Discovery Tools

| Tool | Type | Key Features | Best For |
|------|------|-------------|----------|
| **Consul** (HashiCorp) | Full-featured | DNS + HTTP API, health checks, KV store, multi-DC | Multi-cloud, VM + container |
| **Eureka** (Netflix) | Client-side | Simple, Java-native, AP system | Java microservices on VMs |
| **etcd** | Distributed KV | Strong consistency (CP), used by Kubernetes internally | Kubernetes control plane |
| **Kubernetes Services** | Platform-native | DNS-based, kube-proxy routing, free with K8s | Any K8s workload |
| **CoreDNS** | DNS server | Kubernetes DNS, plugin-based | Kubernetes service discovery |
| **AWS Cloud Map** | Managed | Native AWS integration, health checks | AWS ECS/EKS workloads |
| **Zookeeper** | Coordination | Strong consistency, complex ops | Legacy Hadoop ecosystems |

---

## 🏢 Real-World Examples

**Netflix (Eureka):** Netflix open-sourced Eureka as their service registry. Every service registers itself with Eureka on startup. Client services (Order, Recommendation, etc.) use Netflix Ribbon, a client-side load balancer, which periodically fetches the Eureka registry and caches it locally. This means service discovery survives Eureka being temporarily unavailable — clients use their cached registry copy. Netflix chose AP consistency for Eureka: availability over strict consistency.

**Kubernetes (CoreDNS + kube-proxy):** Kubernetes provides service discovery out of the box. When you create a `Service` object, Kubernetes assigns it a stable DNS name (`<name>.<namespace>.svc.cluster.local`) and a virtual ClusterIP. CoreDNS resolves the name; kube-proxy handles the load balancing via iptables rules on every node. Third-party registration is automatic — Kubernetes registers pods when they become ready and deregisters them on termination.

**HashiCorp Consul at Scale:** Consul is used by companies like Cloudflare, Stripe, and Cisco. It supports multiple datacenters, provides health checks (HTTP, TCP, script-based), and integrates with service meshes (Consul Connect). At Cloudflare, Consul manages discovery across thousands of services running in their global network.

---

## ⚖️ Trade-offs

| Pros | Cons |
|------|------|
| Dynamic routing to healthy instances | Registry becomes a critical dependency (SPOF if not HA) |
| Automatic removal of unhealthy instances | Stale registry data during failure modes |
| Enables zero-downtime deployments | Added operational complexity |
| Works with auto-scaling | Network overhead of health checks |
| Decouples callers from instance IPs | Cache invalidation timing (clients cache registry) |

---

## ✅ When to Use / ❌ When NOT to Use

**Use service discovery when:**
- You have more than 3–5 services
- Services run as multiple instances (for load or availability)
- You use containers/Kubernetes (it's usually built in)
- Services scale up and down dynamically
- You need zero-downtime rolling deployments

**You might not need explicit service discovery when:**
- You have 1–2 services with static IPs (just hardcode them + use a load balancer)
- You're using a managed platform that handles it (AWS ECS with service connect, Google Cloud Run)
- You have a monolith

---

## ⚠️ Common Pitfalls

**Stale registry cache:** Clients cache the registry for performance. If an instance crashes and the client's cache hasn't refreshed, it may still try to route to the dead instance. Always combine service discovery with proper retry and circuit breaker logic. See [Resilience Patterns](../06-Resilience-Patterns/README.md).

**Health check mismatch:** A health check that only pings "is the process alive?" is insufficient. An instance can be alive but unable to connect to its database. Deep health checks that verify downstream dependencies give a more accurate picture of instance health.

**Registry as a single point of failure:** If your registry goes down, no new service lookups can occur. Run the registry as a cluster (Consul uses [Raft](../../Level-04-Distributed-Systems/03-Consensus-Paxos-Raft/README.md) consensus, Eureka runs in AP mode). Cache the registry client-side so existing connections survive registry downtime.

**Slow deregistration after crash:** If a service crashes without gracefully deregistering, clients may route to it until the TTL expires (typically 30–90 seconds). During this window, requests fail. Combine with circuit breakers to fail fast.

**Not using namespacing:** In large systems, different teams' services need isolation. Use namespaces (Kubernetes namespaces, Consul namespaces) to prevent naming collisions and enforce network policies.

---

## 🎤 Interview Tips

- Open with the problem: "In microservices, service instances have dynamic IPs. Service discovery solves how services find each other."
- Compare **client-side** (client queries registry, handles LB itself — Netflix Eureka + Ribbon) vs **server-side** (load balancer queries registry — Kubernetes Services, AWS ALB).
- Mention **health checks** as the key to automatic failure routing — the registry removes unhealthy instances.
- For Kubernetes interviews: know that `Service` objects + CoreDNS handle discovery, and kube-proxy handles packet routing via iptables.
- Mention that **service discovery is a building block**: it doesn't solve failures. You still need timeouts, retries, and circuit breakers.
- For large-scale design, mention that clients should **cache the registry** to avoid the registry being a bottleneck and to survive registry downtime.

---

## 📝 TL;DR

- **Service Discovery** solves the problem of finding service instances with dynamic IPs at runtime
- **Client-side discovery:** client queries registry, does its own load balancing (Netflix Eureka + Ribbon)
- **Server-side discovery:** client calls a fixed endpoint; load balancer handles registry lookups (Kubernetes, AWS ALB)
- **Self-registration:** service registers itself on startup; **third-party:** platform (Kubernetes) registers it
- **Health checks** keep the registry accurate by removing unhealthy instances
- **Tools:** Consul (versatile), Eureka (Java/Netflix), Kubernetes Services (built-in), CoreDNS
- Service discovery doesn't replace circuit breakers — use both

---

## 🧪 Test Yourself

1. Your Order Service needs to call the Payment Service. Describe how client-side service discovery works in this scenario, step by step.
2. What happens when a Payment Service instance crashes abruptly (process killed, no graceful shutdown) in a system using Consul? How do clients eventually stop routing to it?
3. In Kubernetes, what is the role of a `Service` object vs `CoreDNS` vs `kube-proxy`?
4. Why might a service registry choose AP consistency (like Eureka) over CP consistency (like etcd/Zookeeper)?
5. Your service registry is down for 2 minutes. How can you design your client-side discovery to continue routing traffic during the outage?

---

## 📚 Further Reading

- [Consul by HashiCorp — Documentation](https://developer.hashicorp.com/consul/docs) — full-featured service discovery
- [Netflix Eureka — GitHub](https://github.com/Netflix/eureka) — the Netflix approach
- [Kubernetes Services Documentation](https://kubernetes.io/docs/concepts/services-networking/service/) — built-in K8s discovery
- [Chris Richardson — Service Discovery Pattern](https://microservices.io/patterns/client-side-discovery.html) — patterns reference
- Related: [API Gateway](../05-API-Gateway/README.md) · [Resilience Patterns](../06-Resilience-Patterns/README.md)

---

<!-- nav:start -->

⬅️ **Previous:** [CQRS and Event Sourcing](../03-CQRS-and-Event-Sourcing/README.md) · 🏠 [Level 5 — Architecture Patterns](../README.md) · ➡️ **Next:** [API Gateway](../05-API-Gateway/README.md)

<!-- nav:end -->
