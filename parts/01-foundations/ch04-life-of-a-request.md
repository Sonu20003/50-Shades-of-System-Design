---
type: chapter
chapter: 4
part: "I - Foundations & Mental Models"
title: "The Life of a Request: DNS to Response"
slug: life-of-a-request
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-20
prerequisites: [estimation-and-capacity]
---

# Chapter 4 - The Life of a Request: DNS to Response

> **The one-line promise:** After this chapter you'll be able to trace a single HTTP request from
> a user typing a URL all the way to bytes coming back — naming every hop, knowing roughly what
> each costs, and therefore knowing *where* to look when something is slow or broken.

---

## 1. Why this matters

"The app is slow" — where do you even start? Between the user's finger and your database there
are a dozen distinct stages, each able to add latency or fail independently: DNS resolution, the
TCP handshake, the TLS handshake, the CDN, the load balancer, the reverse proxy, your app, the
cache, the database, and the whole journey back. If you don't have a mental map of these stages,
debugging is flailing. If you *do*, you can bisect: "TTFB is 800 ms but the server says it
handled the request in 30 ms — so the 770 ms is in the network/TLS/DNS layer, not my code."

This chapter is the **map of the territory** for the entire book. Almost every later chapter zooms
into one box on this diagram: load balancing ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)),
CDNs ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)), DNS
([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)), protocols
([Ch 13](../03-edge-and-network/ch13-web-protocols.md)), TLS
([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)), caching
([Ch 23](../05-caching/ch23-caching-fundamentals.md)), databases (Part IV). Understanding the
whole pipeline first means you'll know how the pieces connect when we dissect them.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] List, in order, the stages a request passes through from URL to rendered response.
- [ ] Explain what **DNS resolution**, the **TCP handshake**, and the **TLS handshake** each do and roughly cost.
- [ ] Describe the role of each server-side hop: **CDN → load balancer → reverse proxy → app → cache → database**.
- [ ] Distinguish **connection setup cost** from **per-request cost** and explain why connection reuse matters so much.
- [ ] Use the map to **localize** a latency or failure problem to a specific stage.

## 3. Core concepts

- **Resolver / DNS** — the system that turns a human name (`example.com`) into an IP address.
- **TCP handshake** — the 3-way (SYN, SYN-ACK, ACK) exchange that establishes a reliable
  connection; costs **one round-trip** before any data flows.
- **TLS handshake** — the negotiation that establishes encryption keys; costs **one round-trip**
  in TLS 1.3 (two in TLS 1.2) on top of TCP.
- **TTFB (Time To First Byte)** — time from request sent to first response byte received; a key
  diagnostic that separates "network + server think time" from "content download time."
- **CDN (Content Delivery Network)** — geographically distributed caches that serve content from
  *near* the user, cutting the physics of distance.
- **Load balancer** — distributes incoming requests across many backend servers
  ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)).
- **Reverse proxy** — a server (nginx, Envoy) that fronts your app: terminates TLS, routes,
  buffers, applies policy ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)).
- **Keep-alive / connection reuse** — keeping a TCP+TLS connection open to amortize its setup cost
  across many requests.

## 4. Deep dive

### 4.1 The whole journey, at a glance

```mermaid
flowchart TB
    subgraph Client
      U["1. Browser parses URL"]
      DNS["2. DNS resolution<br/>name → IP"]
      TCP["3. TCP handshake<br/>(SYN/SYN-ACK/ACK)"]
      TLS["4. TLS handshake<br/>(keys negotiated)"]
    end
    U --> DNS --> TCP --> TLS --> HTTP
    HTTP["5. HTTP request sent"]
    HTTP --> CDN["6. CDN edge (POP)<br/>cache hit? → return"]
    CDN -->|miss / dynamic| LB["7. Load balancer<br/>pick a healthy server"]
    LB --> RP["8. Reverse proxy / API gateway<br/>TLS term, routing, auth, rate limit"]
    RP --> APP["9. Application server<br/>business logic"]
    APP --> CACHE["10. Cache (Redis)<br/>hit? → skip DB"]
    APP --> DB["11. Database<br/>on cache miss"]
    DB --> APP
    CACHE --> APP
    APP --> RP --> LB --> CDN --> RESP["12. Response travels back,<br/>browser renders"]
```

### 4.2 Stage by stage (with rough costs)

Costs assume a user some distance from the origin; orders of magnitude matter more than exact
figures. Recall from [Ch 3](ch03-estimation-and-capacity.md): a same-region round-trip ≈ 0.5 ms;
cross-continent ≈ 100–150 ms. **Each handshake costs round-trips, and round-trips are where the
distance tax is paid.**

**1–2. URL parse + DNS resolution.**
The browser breaks the URL into scheme/host/path, then must resolve the host to an IP. It checks
caches in order — browser cache → OS cache → router → ISP resolver — and only on a miss walks the
DNS hierarchy (root → TLD → authoritative). A cold lookup can be **20–120 ms**; a cached one is
~0. DNS responses carry a **TTL** controlling how long they're cached — a knob that trades
failover speed against lookup cost ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)).
*Failure here = "server not found," and it's surprisingly often the real cause of "the site is
down."*

**3. TCP handshake.**
SYN → SYN-ACK → ACK: **one full round-trip** before a single byte of your data moves. To a
nearby CDN edge that's ~1 ms; to a distant origin it's ~100 ms — *just to say hello*. This is the
first reason CDNs win: they put the handshake endpoint close to the user.

**4. TLS handshake.**
On top of TCP, TLS negotiates cipher and keys. **TLS 1.3 needs one round-trip** (1-RTT), TLS 1.2
needed two. So a fresh HTTPS connection to a distant origin costs roughly: 1 RTT (TCP) + 1 RTT
(TLS) + 1 RTT (HTTP request/response) ≈ **3 round-trips** before content. At 100 ms/RTT that's
~300 ms of *pure setup*. **This is why connection reuse is one of the highest-leverage
optimizations in the stack** — amortize that 3-RTT cost across hundreds of requests. (QUIC/HTTP3
folds transport + TLS into 1 RTT, and 0-RTT for resumed connections — [Ch 13](../03-edge-and-network/ch13-web-protocols.md).)

**5–6. HTTP request → CDN edge.**
The request first hits the nearest CDN **Point of Presence**. For static/cacheable content (JS,
CSS, images, and increasingly cacheable API responses), the CDN returns it directly — the request
*never reaches your origin*. A CDN hit might be **10–30 ms**; the equivalent origin fetch could be
**150 ms+**. This is the single biggest latency lever for global apps, and it offloads enormous
traffic from your servers ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

**7. Load balancer.**
For dynamic requests (or CDN misses), traffic reaches your infrastructure at a load balancer,
which picks a healthy backend by some algorithm (round-robin, least-connections, etc.), runs
health checks to avoid dead servers, and may terminate TLS. It's the front door that makes
"horizontal scaling" possible ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)).

**8. Reverse proxy / API gateway.**
Often co-located with or behind the LB: terminates TLS, routes by path/host, enforces
authentication, rate limiting ([Ch 42](../09-resilience/ch42-rate-limiting.md)), request
buffering, and compression — keeping that cross-cutting work *out* of your app code
([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)).

**9. Application server.**
Finally, *your* code runs: parse request, authn/authz, business logic. A well-behaved handler is
often **single-digit milliseconds of CPU** — the rest of its wall-clock time is spent *waiting* on
the cache and database (which is why concurrency models matter,
[Ch 10](../02-scaling-compute/ch10-concurrency-models.md)).

**10. Cache.**
Before hitting the database, the app checks an in-memory cache (Redis/Memcached). A hit is
**~0.5–1 ms**; it avoids a slower, more contended database query. Cache strategy and the hit
ratio dominate read-path performance (Part V).

**11. Database.**
On a cache miss, the app queries the database — **~1–10 ms** for an indexed query on warm data,
much more for a bad query, a cold cache, or a contended lock. This is usually the system's
scarcest, most contended resource, which is why so much of this book is about protecting it
(replicas, sharding, caching, queues).

**12. The return trip.**
The response retraces the path — app → proxy → LB → CDN → user — and is rendered. Every byte
travels back over the same distance, so **response size × distance** is its own latency budget
(compress! paginate! — [Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)).

### 4.3 Where the time actually goes

A crucial realization: for a typical request to a *distant* origin, **network and connection
setup often dwarf the server's own processing.** Your app might spend 30 ms doing real work while
the user waited 400 ms — most of it in DNS, handshakes, and the round-trips imposed by distance.
This reframes optimization:

```
Total user-perceived latency ≈
    DNS (if uncached)
  + TCP handshake (1 RTT)
  + TLS handshake (1 RTT)        ← collapse these with keep-alive / HTTP3
  + request/response (≥1 RTT)
  + CDN-or-origin processing     ← only THIS is "your server's time"
  + content download (size/bandwidth)
```

The highest-leverage moves are therefore often **not** "make my code faster" but: **reuse
connections, move content to the edge (CDN), reduce round-trips (HTTP/2/3), and shrink payloads.**
Server optimization matters too, but only after you've stopped paying the distance tax repeatedly.

### 4.4 The diagnostic mindset

When something is slow, walk the map and bisect:

- **TTFB high, server-reported time low?** → the time is in DNS/TCP/TLS/network or queueing
  *before* your app. Check connection reuse, CDN hit ratio, region/distance.
- **TTFB high *and* server time high?** → it's your app/cache/DB. Check the cache hit ratio first,
  then the slow query.
- **First request slow, subsequent fast?** → connection setup (handshakes) or cold caches; reuse
  connections and warm caches.
- **Slow only for some users?** → geography (distance/CDN coverage) or a specific region/AZ.
- **TTFB fine but page slow?** → content download size or client-side rendering, not the backend.

Distributed tracing ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)) is literally
this map, instrumented — a trace is the life of *one real request* with a timing on every hop.

## 5. The Scale Ladder 🪜

How the request path itself grows.

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | The "path" is short: DNS → one server (which is also the proxy, app, and DB). Maybe TLS via a managed cert. Few hops, easy to reason about. | The single box is the whole path *and* the single point of failure; no CDN means distant users are slow. |
| 🟡 **Growth** | 100s–1,000s req/s | Insert the real hops: a CDN for static assets, a load balancer in front of 2–3 app servers, a cache before the DB. TTFB and cache hit ratio become tracked metrics. | Connection setup overhead and origin round-trips for dynamic content; DB becomes the contended tail of every request. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Multiple LBs, reverse proxies/API gateway tier, CDN for dynamic content too, read replicas behind the cache, requests fan out to many services. Tracing spans the whole path. | Cross-service fan-out makes one user request a *tree* of internal requests; tail latency compounds across hops. |
| 🔴 **Hyperscale** | global, millions QPS | The path is regionalized and replicated worldwide; anycast routes users to the nearest entry; edge compute runs logic at the POP; the origin is the last resort. Every RTT is engineered away. | The remaining latency is physics (speed of light) and fan-out depth; further wins require moving compute/data ever closer to users. |

## 6. Trade-offs & decision guide

- **Connection reuse (keep-alive) vs resource use.** Reusing connections eliminates repeated
  handshakes (huge latency win) but holds server resources open; tune keep-alive timeouts and
  pool sizes ([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)).
- **DNS TTL: fast failover vs cache efficiency.** Low TTLs let you reroute traffic quickly during
  an incident but cause more lookups (and lean on resolvers honoring them, which they don't always);
  high TTLs are efficient but slow to change ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)).
- **CDN everything vs dynamic freshness.** Caching at the edge is the biggest latency lever, but
  not all responses are cacheable; the art is maximizing what *is* (Part V).
- **More hops = more features, more failure modes.** Each box (LB, proxy, gateway, mesh) adds
  capability *and* latency *and* a thing that can break. Add hops deliberately, per Chapter 1's
  earns-its-keep test.

**Decision guide for cutting latency, in order of leverage:**
1. **Eliminate round-trips:** reuse connections, enable HTTP/2 or HTTP/3.
2. **Move content closer:** CDN for static *and* cacheable dynamic responses.
3. **Avoid the slow tail of the path:** cache before the DB; keep the DB query indexed and small.
4. **Shrink the payload:** compression, pagination, field selection.
5. *Only then* micro-optimize server CPU.

## 7. Failure modes & war stories

- **"It's DNS." (It's always DNS.)** A near-universal ops meme because it's true: misconfigured
  records, expired domains, low/zero TTL hammering resolvers, or a DNS provider outage take down
  apps whose servers are perfectly healthy. The 2016 **Dyn DNS DDoS** knocked Twitter, Reddit,
  Spotify, and others offline without touching their servers — because the *name resolution* hop
  failed. DNS is a hop; treat it as critical infrastructure.
- **The handshake tax on a chatty client.** A mobile app opened a fresh HTTPS connection for every
  API call; on a high-latency cellular link, the 3-RTT setup dominated and the app felt sluggish
  despite a fast backend. Switching to connection reuse / HTTP/2 multiplexing cut perceived
  latency dramatically without changing a line of server code.
- **No CDN for a global audience.** A US-hosted app served users in Asia directly from origin;
  every asset paid ~200 ms of distance, and page loads crawled. A CDN fixed it overnight — the
  *server* was never the problem; the *map* was.
- **Health checks that lie.** A load balancer's health check pinged `/` (a static page) while the
  app's database connection was dead; it kept routing real traffic to broken servers because the
  check tested the wrong hop. Health-check the *actual* dependency path
  ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)).
- **TTFB blamed on the backend.** A team spent a sprint optimizing query performance because TTFB
  was high — but tracing showed the server handled requests in 20 ms and the other 600 ms was TLS
  renegotiation and a distant origin. They optimized the wrong box because they hadn't read the
  map.

## 8. Summary & cheat sheet

- A request is a **pipeline of hops:** URL → DNS → TCP → TLS → HTTP → CDN → LB → reverse proxy →
  app → cache → DB → and all the way back.
- **Handshakes cost round-trips.** A fresh HTTPS request to a distant origin ≈ 3 RTTs of setup
  *before* content — so **connection reuse and edge proximity are top-tier optimizations.**
- For distant users, **network + setup time often dwarfs server processing.** Optimize the path,
  not just the code.
- **TTFB** separates "network/setup" from "server think time" — your first diagnostic split.
- Highest-leverage latency wins: **cut round-trips → move to the edge → cache before the DB →
  shrink payloads → then optimize CPU.**
- Almost every later chapter is a **zoom-in on one hop** of this map; tracing is this map made
  real for a single request.

### The map, compressed

```
USER ──DNS──► ──TCP(1RTT)──► ──TLS(1RTT)──► ──HTTP──►
   CDN edge ─(hit)─► back to user
        └─(miss/dynamic)─► LB ─► reverse proxy ─► APP ─► cache ─(hit)─► back
                                                       └─(miss)─► DB ─► back
   Setup ≈ 3 RTTs. Reuse connections. Cache early. Edge beats origin. It's probably DNS.
```

## 9. Further reading

- Ilya Grigorik, *High Performance Browser Networking* (O'Reilly, free online) — the definitive,
  detailed walk through every networking hop.
- *Designing Data-Intensive Applications*, Kleppmann — for the server-side hops in depth.
- Cloudflare / Fastly engineering blogs — "what a CDN does" and edge-compute explainers.
- Julia Evans, *"How DNS works"* zine — an approachable mental model of the DNS hop.
- Chapters [8](../02-scaling-compute/ch08-load-balancing.md),
  [11–14](../03-edge-and-network/ch11-dns-anycast-discovery.md), and Part V of this book —
  each zooms into a single stage of this journey.

---
_Part: I - Foundations & Mental Models | Prev: [Ch 3 — Estimation & Capacity Planning](ch03-estimation-and-capacity.md) | Next: [Ch 5 — A Repeatable Design Framework](ch05-design-framework.md) | [Index](../../README.md)_
