---
type: chapter
chapter: 11
part: "III - The Edge & The Network"
title: "DNS, Anycast & Service Discovery"
slug: dns-anycast-discovery
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [life-of-a-request, load-balancing]
---

# Chapter 11 - DNS, Anycast & Service Discovery

> **The one-line promise:** After this chapter you'll understand how a name becomes an IP, how
> DNS doubles as a global traffic director (GeoDNS + anycast), how services find each other inside
> a dynamic cluster, and why "it's always DNS" is both a meme and a real operational hazard.

---

## 1. Why this matters

DNS is the most-overlooked critical system in your stack. It runs before your TCP handshake, before
TLS, before a single byte of your application code — it's stage 2 of
[Chapter 4](../01-foundations/ch04-life-of-a-request.md)'s request path — and if it fails, your
perfectly healthy servers are *unreachable*. In 2016 a DDoS against the **Dyn** DNS provider took
Twitter, Reddit, Spotify, GitHub, and Netflix offline simultaneously without touching any of their
servers; the *names* just stopped resolving. The ops world's weary catchphrase — **"it's always
DNS"** — exists because DNS misconfiguration (wrong record, expired domain, TTL set too low or too
high, a forgotten propagation delay) is behind a startling share of outages.

But DNS is also a superpower. The same system that maps `example.com → 93.184.x.x` is, at scale, a
**global load balancer**: it can hand different users different IPs based on geography, health, and
policy, steering traffic to the nearest or healthiest datacenter before a connection even forms.
And *inside* your cluster, where containers come and go every few seconds, **service discovery** is
the dynamic cousin of DNS that lets services find each other without hard-coded addresses. This
chapter covers all three: name resolution, DNS-as-traffic-director, and internal discovery.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Trace a **DNS resolution** through the recursive/authoritative hierarchy and the caching layers.
- [ ] Explain **record types** (A, AAAA, CNAME, NS, MX, TXT) and the role of **TTL**.
- [ ] Describe how **GeoDNS** and **anycast** route users to the nearest/healthiest endpoint.
- [ ] Use **DNS-based load balancing** and explain its limits vs an L4/L7 load balancer.
- [ ] Explain **service discovery** (client-side vs server-side) and tools like DNS-SD, Consul, and Kubernetes DNS.
- [ ] Avoid the classic DNS failure modes: TTL traps, propagation delays, and DNS as a SPOF.

## 3. Core concepts

- **Resolver (recursive)** — the server (your ISP's, or 8.8.8.8 / 1.1.1.1) that does the legwork of
  resolving a name on your behalf, caching results.
- **Authoritative server** — the server that holds the *real* records for a domain (where you
  configure them, e.g. Route 53, Cloudflare DNS).
- **Record types** — **A** (name→IPv4), **AAAA** (name→IPv6), **CNAME** (alias→another name),
  **NS** (which servers are authoritative), **MX** (mail), **TXT** (arbitrary text: SPF, domain
  verification), **SOA** (zone metadata).
- **TTL (time to live)** — how long a record may be cached, in seconds. The central DNS tuning knob:
  low = fast changes/failover but more lookups; high = efficient but slow to change.
- **Anycast** — advertising the *same* IP address from *many* locations; the network (BGP) routes
  each user to the topologically nearest one. One IP, many physical servers worldwide.
- **GeoDNS** — an authoritative server that returns *different* answers based on the resolver's
  (approximate) location, steering users to a nearby region.
- **Service discovery** — the mechanism by which services locate each other's current network
  addresses in a dynamic environment where instances constantly appear and disappear.
- **Service registry** — the source of truth for "which instances of service X are alive and where"
  (Consul, etcd, Eureka, the Kubernetes control plane).

## 4. Deep dive

### 4.1 How a name resolves (the hierarchy + caching)

```mermaid
flowchart TB
    APP["App: resolve api.example.com"] --> BC{browser/OS cache?}
    BC -- hit --> DONE[Return cached IP ~0ms]
    BC -- miss --> R["Recursive resolver<br/>(ISP / 1.1.1.1)"]
    R --> ROOT["Root servers<br/>'ask the .com TLD servers'"]
    ROOT --> TLD[".com TLD servers<br/>'ask example.com's NS'"]
    TLD --> AUTH["Authoritative server<br/>(Route 53 / Cloudflare)<br/>'api = 93.184.x.x'"]
    AUTH --> R
    R --> DONE2["Cache (per TTL) + return IP"]
```

The key insight: **almost every lookup is served from a cache.** A cold walk of the full hierarchy
(root → TLD → authoritative) costs ~20–120 ms; a cached answer is ~0. Caches stack — browser → OS
→ router → recursive resolver — and each honors (mostly) the record's **TTL**. This caching is what
makes DNS scale to trillions of queries; it's also the source of its most painful behavior:
**changes don't take effect until caches expire.**

### 4.2 TTL: the knob that giveth and taketh away

TTL trades agility for efficiency:

| Low TTL (e.g. 30–60 s) | High TTL (e.g. 1–24 h) |
|------------------------|------------------------|
| Fast failover / fast changes | Slow to change (must wait for caches to expire) |
| More queries (load on resolvers/authoritative) | Fewer queries, cheaper, more resilient to DNS outages |
| Good for failover targets, blue-green cutover | Good for stable records |
| Resolvers may *ignore* very low TTLs (clamp upward) | — |

**The migration trap:** before changing an IP, you lower the TTL *well in advance* so caches turn
over quickly at cutover; then change the record; then (optionally) raise the TTL again. Forget to
lower it ahead of time and your "instant" failover takes hours because the old IP is cached
everywhere. And critically — **you do not control client/resolver caches**; some ignore TTLs, OS
resolvers and JVMs have historically cached aggressively (even "forever"), so DNS is a *soft*,
eventually-consistent control, never an instant switch.

### 4.3 DNS as a global load balancer

At scale, DNS isn't just a phone book — it's the **first tier of load balancing**
([Ch 8](../02-scaling-compute/ch08-load-balancing.md), global tier), steering users to a
datacenter *before* any connection forms. Three techniques, often combined:

**1. Multiple A records (round-robin DNS).** Return several IPs for one name; clients pick (often
the first, or randomly). Crude load spreading, but no health awareness — a dead IP keeps getting
handed out until you remove it.

**2. GeoDNS (latency/geo routing).** The authoritative server inspects the resolver's location and
returns the nearest region's IP. A user in Tokyo gets the Tokyo datacenter; a user in Frankfurt gets
Frankfurt. Modern managed DNS adds **health checks** and **latency-based** and **weighted** routing
policies (great for canary/blue-green and failover).

**3. Anycast.** The most elegant: advertise *one* IP from many locations and let **BGP** route each
user to the nearest. The user "connects to 1.1.1.1" and the internet itself delivers them to the
closest of dozens of sites.

```
GeoDNS:  different users get DIFFERENT IPs (resolved by name → region)
Anycast: all users get the SAME IP, the NETWORK routes them to the nearest site
```

Anycast underpins CDNs ([Ch 12](ch12-cdn-and-edge.md)) and public DNS resolvers; it also gives
"free" DDoS absorption (attack traffic is spread across all sites) and instant failover (withdraw a
site's BGP route and traffic reroutes). GeoDNS is easier to operate and more granular by policy;
many architectures layer GeoDNS over anycast.

**The limits of DNS load balancing** (why it's the *first* tier, not the only one): it's coarse
(per-name, cached, no per-request control), failover is bounded by TTL/cache behavior (slow), and it
can't see request content. So DNS gets the user to the right *region*; an L4/L7 load balancer
([Ch 8](../02-scaling-compute/ch08-load-balancing.md)) does the fast, fine-grained, health-aware
distribution *within* it.

### 4.4 Service discovery: DNS for a world that won't hold still

Inside a modern cluster, instances are ephemeral — containers scale up/down and get new IPs
constantly. Hard-coding addresses is impossible; even normal DNS (with its caching and TTLs) is too
slow and static. **Service discovery** solves "where is service X *right now*?"

The pieces:
- A **service registry** (Consul, etcd, ZooKeeper, Eureka, or the Kubernetes control plane) is the
  live source of truth.
- Instances **register** on startup and **deregister**/expire on shutdown; **health checks** keep
  the registry honest (unhealthy instances are removed).
- Clients **discover** healthy instances via the registry.

Two models:

```mermaid
flowchart LR
    subgraph CS["Client-side discovery"]
      C1[Client] --> REG1[(Registry)]
      C1 --> I1[Instance] & I2[Instance]
    end
    subgraph SS["Server-side discovery"]
      C2[Client] --> LB2[LB / proxy] --> REG2[(Registry)]
      LB2 --> I3[Instance] & I4[Instance]
    end
```

- **Client-side discovery:** the client queries the registry and load-balances itself (e.g. Netflix
  Eureka + Ribbon). Fewer hops; smarter clients; logic duplicated across languages.
- **Server-side discovery:** the client just calls a stable endpoint (a load balancer / proxy / mesh
  sidecar) that consults the registry. Simpler clients; the platform owns routing. **Kubernetes**
  does this: a `Service` gives you a stable virtual IP + internal DNS name
  (`my-svc.my-namespace.svc.cluster.local`), and kube-proxy/the mesh routes to live pods. This is
  also where the **service mesh** ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md))
  takes over east-west traffic.

So there are really *two DNS worlds*: **public DNS** (name → region/edge, cached, eventually
consistent, the front door) and **internal service discovery** (fast, health-aware, dynamic, the
cluster's nervous system).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | A single A record → your one server's IP, via a managed DNS provider. Set a sane TTL. That's it. | The single IP is a SPOF; a TTL set wrong makes a future IP change painfully slow. |
| 🟡 **Growth** | 100s–1,000s req/s | Managed DNS with health checks; A records pointing at your load balancer (not individual servers). Lower TTLs before planned changes. | One region only; DNS can't do fine-grained or fast failover; manual address config between services gets brittle. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ/region | GeoDNS/latency routing + health-check failover to send users to the nearest healthy region; internal **service discovery** (Consul/K8s DNS) for dynamic instances. | DNS caching limits failover speed; registry becomes critical infrastructure; cross-region routing policy grows complex. |
| 🔴 **Hyperscale** | global, millions QPS | **Anycast** entry points (often via CDN) + GeoDNS policy; globally distributed authoritative DNS; service mesh + discovery for millions of internal endpoints; automated, health-driven global traffic steering. | DNS/registry are themselves massive distributed systems; the limits are propagation physics and registry consistency at scale. |

## 6. Trade-offs & decision guide

- **TTL: agility vs efficiency/resilience.** Low TTL = fast failover but more queries and reliance
  on resolvers honoring it; high TTL = efficient and outage-resilient but slow to change. Lower it
  *before* planned changes; don't rely on it for instant control.
- **GeoDNS vs anycast.** GeoDNS is policy-rich and granular but you operate the logic and it's
  cache-limited; anycast is elegant, gives DDoS spread and fast failover, but needs BGP/network
  capability (usually bought via a CDN/cloud). Large systems combine them.
- **DNS load balancing vs L4/L7.** DNS steers to the right region cheaply and globally but is coarse
  and slow to react; real, health-aware, per-request balancing happens at the L4/L7 LB inside the
  region. Use DNS for *geo/region*, LB for *within region*.
- **Client-side vs server-side discovery.** Client-side = fewer hops, smarter (and more duplicated)
  clients; server-side (K8s/mesh) = simple clients, platform-owned routing, an extra hop. Most teams
  on Kubernetes get server-side discovery for free and should use it.
- **DNS as a SPOF.** It's in *every* request's critical path. Use a reputable, redundant managed
  provider — and consider **secondary DNS** (a second independent provider) so one provider's outage
  doesn't black you out (the Dyn lesson).

**Decision guide:**
1. Single region, simple? → managed DNS, A record → your LB, sane TTL, done.
2. Global users? → **GeoDNS/anycast** (usually via your CDN/cloud) to route to the nearest region.
3. Dynamic internal services (containers)? → **service discovery** (K8s DNS / Consul), not hardcoded
   IPs.
4. Care about DNS outages? → reputable provider + **secondary DNS** + don't set absurd TTLs.

## 7. Failure modes & war stories

- **The Dyn DNS DDoS (2016).** A massive botnet attack on a single DNS provider knocked dozens of
  major sites offline — their servers were fine; their *names wouldn't resolve*. Lesson: DNS is
  critical infrastructure; redundancy (secondary DNS across providers) is a real availability lever
  ([Ch 2](../01-foundations/ch02-requirements-and-slos.md): a SPOF in the critical path caps your
  availability).
- **The TTL-86400 failover.** A team needed an emergency IP change during an incident but the record
  had a 24-hour TTL cached everywhere; the "switch" took most of a day to fully propagate while
  users hit the dead IP. Always pre-lower TTL before planned cutovers, and don't depend on DNS for
  fast failover.
- **The expired domain.** A company's domain registration lapsed (billing email went to an
  ex-employee); the whole product vanished overnight, nothing to do with the servers. Auto-renew and
  monitor domain/cert expiry like the production dependency it is.
- **CNAME at the apex (and the dangling CNAME).** Pointing the root domain at a CNAME (often
  invalid) broke resolution; separately, a CNAME left pointing at a deprovisioned cloud resource was
  **subdomain-hijacked** by an attacker who claimed that resource. Clean up dangling DNS records.
- **Client caching beyond the TTL.** A JVM service cached a DNS answer effectively forever (legacy
  default), so after a database endpoint's IP changed, the app kept dialing the *old* IP long after
  the TTL expired. You don't fully control client caches — design failover to not depend on prompt
  client re-resolution.
- **Stale service registry.** Instances crashed without deregistering and health checks were too
  lax; the registry kept advertising dead endpoints and a slice of requests black-holed. Discovery
  is only as good as its health checking ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)).

## 8. Summary & cheat sheet

- DNS turns **names → IPs** via a cached hierarchy (resolver → root → TLD → authoritative); **almost
  everything is served from cache**, governed by **TTL**.
- **TTL** is the core knob: **low = agile but chatty/cache-honoring-dependent; high = efficient but
  slow to change.** Lower it *before* planned changes; never treat DNS as an instant switch.
- DNS is also a **global load balancer**: **GeoDNS** (different users → different IPs by location) +
  **anycast** (one IP, network routes to nearest site). It steers to the right *region*; an L4/L7 LB
  balances *within* it.
- **Service discovery** is dynamic DNS for ephemeral instances: a **registry** + health checks +
  **client-side** or **server-side** discovery (Kubernetes/mesh = server-side, common default).
- **"It's always DNS":** it's in every request's path → use redundant/managed providers, consider
  **secondary DNS**, monitor domain/cert expiry, and respect propagation/cache realities.

### Quick card

```
resolve = browser→OS→resolver→(root→TLD→authoritative), cached per TTL
records: A/AAAA (→IP) · CNAME (alias) · NS (authority) · MX (mail) · TXT (verify/SPF)
TTL low = fast failover, more queries | high = efficient, slow change. Lower BEFORE cutover.
GeoDNS = different IP per location  ·  Anycast = same IP, network routes to nearest
DNS LB = pick region (coarse, cached)  ·  L4/L7 LB = within region (fast, health-aware)
service discovery = registry + health checks; K8s/mesh = server-side; Consul/Eureka
DNS is a SPOF → redundant/secondary DNS, watch domain & cert expiry. It's always DNS.
```

## 9. Further reading

- Cricket Liu & Paul Albitz, *DNS and BIND* — the definitive DNS reference.
- Julia Evans, *"How DNS works"* zine — the clearest short mental model.
- Cloudflare Learning Center — "What is anycast?" and "What is GeoDNS?" explainers.
- Dyn 2016 DDoS post-incident write-ups — DNS as critical infrastructure.
- HashiCorp Consul / Kubernetes DNS docs — service discovery in practice.
- Next: [Ch 12 — CDNs & Edge Compute](ch12-cdn-and-edge.md), which is anycast + caching applied to
  content delivery.

---
_Part: III - The Edge & The Network | Prev: [Ch 10 — Concurrency Models & Connection Handling](../02-scaling-compute/ch10-concurrency-models.md) | Next: [Ch 12 — CDNs & Edge Compute](ch12-cdn-and-edge.md) | [Index](../../README.md)_
