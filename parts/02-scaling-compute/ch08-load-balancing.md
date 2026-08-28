---
type: chapter
chapter: 8
part: "II - Scaling the Compute Tier"
title: "Load Balancing: L4 vs L7, Algorithms, Health Checks"
slug: load-balancing
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [vertical-vs-horizontal, life-of-a-request]
---

# Chapter 8 - Load Balancing: L4 vs L7, Algorithms, Health Checks

> **The one-line promise:** After this chapter you'll be able to choose between L4 and L7 load
> balancing, pick the right distribution algorithm, design health checks that actually detect
> failure, and avoid the classic traps (the LB as a SPOF, health-check stampedes, and uneven load).

---

## 1. Why this matters

You did the work in [Chapter 7](ch07-vertical-vs-horizontal.md): your app is stateless and you're
running a fleet of identical instances. Now — *who decides which instance each request goes to?*
That's the load balancer. It's the component that turns "a pile of servers" into "one service." It
distributes traffic, hides individual server failures from users, lets you deploy and scale without
downtime, and is the literal front door of your system ([Ch 4](../01-foundations/ch04-life-of-a-request.md),
stage 7).

Get it right and a server can die mid-deploy and no user notices. Get it wrong and you create new,
spectacular failure modes: the LB itself becomes the single point of failure you were trying to
eliminate; a broken health check routes everyone to dead servers; or naive round-robin sends a
flood of expensive requests all to one unlucky box while others sit idle. Load balancing looks
simple ("just spread the requests") and is full of subtlety. This chapter covers the subtlety.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain the difference between **L4 (transport)** and **L7 (application)** load balancing and when to use each.
- [ ] Choose among the common **algorithms** (round-robin, least-connections, weighted, hashing, least-response-time, P2C).
- [ ] Design **health checks** (active vs passive) that detect real failure, including the dependency path.
- [ ] Avoid making the load balancer a **single point of failure**.
- [ ] Reason about **sticky sessions**, connection draining, and graceful instance removal.
- [ ] Understand where LBs live: DNS/global, network, and application tiers.

## 3. Core concepts

- **Load balancer (LB)** — a component that distributes incoming requests across multiple backend
  servers ("a pool" / "target group" / "upstream").
- **L4 load balancing** — operates at the **transport layer** (TCP/UDP). It forwards packets/
  connections based on IP and port, *without* looking inside the request. Fast, protocol-agnostic.
- **L7 load balancing** — operates at the **application layer** (HTTP/gRPC). It can read the
  request (path, headers, cookies) and route intelligently. Smarter, slightly more expensive.
- **Algorithm** — the rule for picking a backend (round-robin, least-connections, etc.).
- **Health check** — a probe the LB uses to decide if a backend is alive and should receive
  traffic. **Active** = LB pings the backend; **passive** = LB infers health from real traffic
  errors.
- **Connection draining (graceful removal)** — letting in-flight requests finish on a backend
  before removing it (for deploy/scale-down) instead of cutting them off.
- **Sticky session (affinity)** — pinning a client to one backend (see
  [Ch 7](ch07-vertical-vs-horizontal.md)).
- **Thundering herd** — many clients/health-checks hitting a resource simultaneously, often right
  after a recovery, overwhelming it.

## 4. Deep dive

### 4.1 Where the LB sits

```mermaid
flowchart TB
    U[Users] --> GLB["Global LB / GeoDNS / Anycast<br/>(route to nearest region)"]
    GLB --> NLB["Regional L4 LB<br/>(fast packet forwarding)"]
    NLB --> ALB["L7 LB / reverse proxy<br/>(routing, TLS, headers)"]
    ALB --> S1[App instance 1]
    ALB --> S2[App instance 2]
    ALB --> S3[App instance 3]
```

Load balancing happens at **multiple tiers**, and real systems use several together:
- **Global / DNS tier:** GeoDNS or anycast routes users to the nearest *region/datacenter*
  ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)).
- **Network tier (L4):** spreads connections across servers within a region at high throughput.
- **Application tier (L7):** content-aware routing, often the same box as your reverse proxy
  ([Ch 9](ch09-reverse-proxies-and-gateways.md)).

### 4.2 L4 vs L7: the central choice

```
L4 (transport)                         L7 (application)
─ sees: IP + port, TCP/UDP             ─ sees: full HTTP — path, headers, cookies, method
─ decides per *connection*             ─ decides per *request* (HTTP/2 lets many share a conn)
─ cannot read or modify the request    ─ can route by /api vs /img, terminate TLS, add headers,
─ blazing fast, low CPU, protocol-      ─ retry, rate-limit, compress
  agnostic (works for any TCP/UDP)      ─ slightly more CPU/latency; HTTP-specific
```

| Use **L4** when… | Use **L7** when… |
|------------------|------------------|
| You need raw throughput / lowest latency | You need path/host-based routing (microservices, `/api` → svc A, `/img` → svc B) |
| Non-HTTP protocols (databases, custom TCP, gaming) | You want TLS termination, header manipulation, cookie stickiness |
| You want the LB to stay dumb and cheap | You want retries, request-level observability, WAF, rate limiting |
| End-to-end encryption must pass through untouched | You're doing canary/blue-green by request attributes |

In practice many architectures use **both**: an L4 LB at the edge for throughput, fronting L7
proxies that do the smart routing. (AWS analog: NLB = L4, ALB = L7. Envoy/nginx/HAProxy can do L7;
HAProxy and IPVS do L4.)

### 4.3 The distribution algorithms

| Algorithm | How it picks | Best for | Watch out for |
|-----------|-------------|----------|---------------|
| **Round-robin** | next server in rotation | uniform requests, homogeneous servers | ignores load — uneven if requests vary in cost |
| **Weighted round-robin** | rotation biased by server capacity | mixed server sizes | static weights don't adapt to real-time load |
| **Least connections** | server with fewest active conns | long-lived/variable requests | a just-recovered empty server gets *slammed* |
| **Weighted least connections** | least conns, scaled by capacity | mixed sizes + variable load | more state to track |
| **Least response time** | fewest conns + lowest latency | latency-sensitive services | needs live latency measurement |
| **IP/consistent hash** | hash(client or key) → server | stickiness without cookies; cache locality | rebalances on membership change (use consistent hashing, [Ch 28](../06-scaling-data/ch28-consistent-hashing.md)) |
| **Power of Two Choices (P2C)** | pick 2 at random, choose the less loaded | large fleets — near-optimal, cheap, no global state | needs a load signal per backend |

> **The pragmatic default:** round-robin or least-connections for small fleets; **Power of Two
> Choices** for large ones. P2C is a beautiful result — sampling just *two* random servers and
> taking the lighter one gives almost the same balance as checking *all* of them, without the
> coordination cost. It's what many modern LBs/meshes use at scale.

**Why naive round-robin bites:** if requests vary wildly in cost (a cheap health check vs an
expensive report), round-robin distributes *count* evenly but *load* unevenly — one box gets three
heavy requests in a row and falls behind while others idle. Least-connections and load-aware
algorithms fix this.

### 4.4 Health checks: detecting real failure

A load balancer is only as good as its ability to **stop sending traffic to broken servers.**

**Active health checks** — the LB periodically probes each backend (e.g. `GET /healthz` every few
seconds). Mark unhealthy after N consecutive failures; mark healthy again after M consecutive
successes (hysteresis prevents flapping).

**Passive health checks (outlier detection)** — the LB watches *real* traffic; if a backend starts
returning 5xx/timeouts, eject it temporarily. Catches failures active checks miss, with no extra
probes.

**The cardinal rule: health-check the real dependency path, not a static page.**

```
GET /healthz   →  200 OK            ← ❌ if this only proves the web server runs
GET /healthz   →  checks DB conn,   ← ✅ proves the instance can actually do its job
                  cache reachable,
                  critical deps ok
```

A health check that returns 200 while the app's database connection is dead will happily route
users to servers that fail every real request — a classic, brutal outage (see war stories).

**Health-check design tips:**
- **Shallow vs deep:** a *liveness* check ("am I running?") should be cheap and local; a *readiness*
  check ("can I serve traffic?") should verify critical dependencies — but don't make it so deep
  that a shared dependency failing marks your *entire fleet* unhealthy at once.
- **Avoid the health-check stampede:** if every instance deep-checks the same database every second,
  the checks themselves can overload it. Stagger and rate-limit them.
- **Hysteresis & timeouts:** require multiple consecutive results to change state; set sane probe
  timeouts so a slow check doesn't itself look like failure.

### 4.5 The LB is also a SPOF — don't recreate the problem

You added a load balancer to eliminate the single-server SPOF. But now *the load balancer* is a
single point of failure: if it dies, the whole fleet behind it is unreachable. Solutions:

- **Redundant LBs** in active-active or active-passive pairs, with a **floating/virtual IP** that
  fails over between them.
- **DNS / anycast** to spread across multiple LB endpoints
  ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)).
- **Managed cloud LBs** (ALB/NLB, Cloud Load Balancing) are themselves horizontally scaled and
  redundant across AZs — you offload this problem to the provider.

The general principle from [Ch 2](../01-foundations/ch02-requirements-and-slos.md): every component
in the critical path needs its *own* redundancy, or it caps your availability. A non-redundant LB
in front of a perfectly redundant fleet gives you the LB's availability, not the fleet's.

### 4.6 Graceful changes: draining and deploys

To deploy or scale down without dropping requests, you **drain** a backend: stop sending it *new*
requests, let in-flight ones finish (up to a timeout), *then* remove it. Combined with statelessness
([Ch 7](ch07-vertical-vs-horizontal.md)) and rolling updates, this gives **zero-downtime deploys** —
roll instances one at a time, draining each, and users never see an error. Skipping draining means
every deploy kills the requests that happened to be in flight.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | No LB needed — one server. (Maybe a reverse proxy for TLS.) | Adding a second server for redundancy/load now requires *something* to distribute traffic. |
| 🟡 **Growth** | 100s–1,000s req/s | A single (managed) L7 LB in front of 2–3 stateless instances. Active health checks on a real `/healthz`. Round-robin/least-conns is plenty. | The LB is now a SPOF; one bad health check or uneven load causes incidents; one region only. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Redundant LBs across AZs, L4 edge + L7 routing tiers, load-aware algorithms (P2C), connection draining for zero-downtime deploys, outlier detection. | Cross-region routing, global traffic steering, and LB capacity itself; coordinating many pools. |
| 🔴 **Hyperscale** | global, millions QPS | Global LB (anycast/GeoDNS) → regional L4 → L7 mesh; autoscaled LB fleets; P2C/least-request everywhere; health and load signals drive automated traffic shifting and failover. | Physics and global coordination; steering traffic away from failing regions in seconds. |

## 6. Trade-offs & decision guide

- **L4 vs L7:** speed/simplicity/protocol-agnosticism vs intelligence (routing, TLS, retries,
  observability). L7 costs a little latency/CPU and is HTTP-specific; L4 can't see inside the
  request. Most web systems want L7 (often atop L4).
- **Even distribution vs stickiness:** sticky sessions enable in-memory state but create hot spots
  and undermine resilience/elasticity ([Ch 7](ch07-vertical-vs-horizontal.md)). Prefer stateless +
  any-algorithm; use stickiness only as a bridge.
- **Deep vs shallow health checks:** deep checks catch real failures but risk marking the whole
  fleet unhealthy when a shared dependency blips, *and* can overload that dependency. Shallow checks
  are cheap but can route to broken instances. Split **liveness (shallow)** from **readiness
  (deep-ish)**, and protect the dependency from check stampedes.
- **Algorithm sophistication vs simplicity:** least-response-time/P2C balance better but need live
  load signals. Round-robin is dead simple and fine when requests are uniform and servers
  homogeneous. Match the algorithm to request-cost variance.

**Decision guide:**
1. HTTP/gRPC and need routing/TLS/retries? → **L7** (often behind an L4 edge). Raw TCP/UDP or pure
   throughput? → **L4.**
2. Requests roughly uniform, small fleet? → **round-robin/least-connections.** Variable cost or
   large fleet? → **least-response-time / Power of Two Choices.**
3. **Always:** real-dependency health checks (with hysteresis), redundant LBs, and connection
   draining for deploys.

## 7. Failure modes & war stories

- **The lying health check.** `GET /` returned 200 (static page) while the database connection pool
  was exhausted; the LB kept every instance "healthy" and routed users to servers that failed
  100% of real requests. **Health checks must exercise the actual critical path.**
- **Least-connections slams the new guy.** An instance finishes deploying with **zero** active
  connections; least-connections sees "least loaded" and routes a torrent of traffic to the one
  cold box, which falls over from the sudden load (cold caches, JIT not warmed). Mitigation:
  **slow-start / gradual ramp** so recovered/new instances ease into traffic.
- **The LB SPOF.** A team eliminated the single-server SPOF with one shiny load balancer — which
  then crashed, taking down the entire redundant fleet behind it. Redundancy must extend to the LB
  itself (active-active + floating IP, or a managed multi-AZ LB).
- **Health-check stampede / retry storm.** Hundreds of instances deep-checked the same database
  every second; under load the checks alone overwhelmed it, marking the whole fleet unhealthy
  simultaneously — a total outage caused by the *monitoring*, not the traffic. Stagger checks; make
  liveness local.
- **Sticky-session hot spot.** Source-IP hashing put a large corporate NAT (thousands of users
  behind one IP) entirely onto a single backend, which melted while the rest of the fleet idled.
  Hash on something higher-cardinality, or go stateless.
- **No draining on deploy.** Every rolling deploy returned a burst of 502s because instances were
  killed mid-request without draining. Adding connection draining made deploys invisible to users.

## 8. Summary & cheat sheet

- The LB turns a **stateless fleet into one service** and is the system's front door; it enables
  redundancy, scaling, and zero-downtime deploys.
- **L4** = fast, packet/connection-level, protocol-agnostic, can't see the request. **L7** = smart,
  HTTP-aware (routing, TLS, retries, observability), slightly costlier. Big systems use **both.**
- **Algorithms:** round-robin / least-connections for small uniform fleets; **least-response-time /
  Power of Two Choices** for large or variable ones.
- **Health checks must test the real dependency path**, use hysteresis, separate **liveness
  (shallow)** from **readiness (deep)**, and avoid stampeding shared dependencies. Use **slow-start**
  so cold instances don't get slammed.
- The **LB itself is a SPOF** — make it redundant (active-active + floating IP, or managed
  multi-AZ).
- **Drain connections** before removing instances → zero-downtime deploys.
- Prefer **stateless + any algorithm** over **sticky sessions**.

### Quick card

```
L4 = transport (IP:port, fast, blind)      L7 = HTTP (path/headers, smart, TLS/retries)
small/uniform → round-robin / least-conns  large/variable → least-response-time / P2C
health check the REAL path + hysteresis     liveness=shallow, readiness=deep (don't stampede deps)
slow-start cold instances                   drain before remove = zero-downtime deploys
LB is a SPOF → redundant LBs / managed multi-AZ
```

## 9. Further reading

- *NGINX* and *HAProxy* documentation — the canonical L7/L4 configs and algorithm references.
- Marc Brooker / AWS Builders' Library — "Workload isolation using shuffle sharding" and load
  balancing essays.
- Mitzenmacher, *"The Power of Two Choices in Randomized Load Balancing"* — the foundational paper.
- Envoy proxy docs — modern L7 LB with outlier detection, P2C ("least request"), and draining.
- Google SRE Book, Ch. 19–20 — load balancing at the front end and within the datacenter.
- Next: [Ch 9 — Reverse Proxies & API Gateways](ch09-reverse-proxies-and-gateways.md), which often
  *is* your L7 LB plus much more.

---
_Part: II - Scaling the Compute Tier | Prev: [Ch 7 — Vertical vs Horizontal Scaling & Statelessness](ch07-vertical-vs-horizontal.md) | Next: [Ch 9 — Reverse Proxies, API Gateways & the BFF Pattern](ch09-reverse-proxies-and-gateways.md) | [Index](../../README.md)_
