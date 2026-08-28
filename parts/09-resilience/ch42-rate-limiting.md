---
type: chapter
chapter: 42
part: "IX - Resilience & Traffic Management"
title: "Rate Limiting & Throttling"
slug: rate-limiting
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [reverse-proxies-and-gateways, distributed-caching]
---

# Chapter 42 - Rate Limiting & Throttling

> **The one-line promise:** After this chapter you'll be able to choose and implement a rate-limiting
> algorithm (token bucket, leaky bucket, sliding window), apply it correctly at the right layer of your
> stack, make it work across a distributed fleet, and return the right responses (429, Retry-After) so
> you protect your system without punishing well-behaved users.

---

## 1. Why this matters

Your system has finite capacity ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md),
[Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)). **Rate limiting** is how you stop a
single client — a buggy retry loop, a scraper, an abusive bot, a DDoS, or just one enthusiastic
power-user — from consuming more than their fair share and degrading or crashing the service for
*everyone else*. It's the bouncer at the door: it decides how many requests a given client may make in a
given window, and rejects the excess. Without it, a single misbehaving caller can take down a service that's
perfectly healthy for the other 99.9% of users — and at scale, *something* is always misbehaving.

The motivating story is universal: a client deploys a bug that retries a failing request in a tight loop
(no backoff — the anti-pattern of [Ch 43](ch43-idempotency-retries-breakers.md)), suddenly sending 50,000
requests/second to an endpoint sized for 500. Without a rate limit, that one client saturates your
database connection pool ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)), and *every*
user's requests start timing out — a self-inflicted outage caused by one caller. A rate limit caps that
client at, say, 100 req/s, returns `429 Too Many Requests` for the rest, and the other users never notice.
Rate limiting is also how you enforce API plans (free tier: 1,000 req/day), defend against
credential-stuffing and scraping, and control cost. It's deceptively simple ("just count requests") and
full of subtlety: which algorithm, at which layer, counted *how* across a fleet of servers, and how to
reject without breaking legitimate bursts. This chapter is that subtlety — the first line of defense in
the resilience toolkit.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **why** to rate-limit (fairness, abuse/DDoS defense, cost control, capacity protection).
- [ ] Compare the core algorithms: **token bucket, leaky bucket, fixed window, sliding window log, sliding window counter**.
- [ ] Choose **what to limit by** (IP, API key, user, endpoint) and **at which layer** (edge/gateway/service).
- [ ] Implement **distributed** rate limiting (shared counters in Redis) and reason about its trade-offs.
- [ ] Return correct responses: **429**, **Retry-After**, rate-limit headers; and distinguish throttling from shedding.
- [ ] Avoid pitfalls: the fixed-window boundary burst, limiting the wrong key, and rate-limiting your own retries.

## 3. Core concepts

- **Rate limiting** — capping the number of requests/operations a client may perform in a time window;
  excess is rejected or delayed.
- **Throttling** — slowing/limiting a client's request rate (often used interchangeably with rate limiting;
  sometimes means *delaying* rather than *rejecting*).
- **Token bucket** — a bucket holds up to **B** tokens, refilled at **R** tokens/sec; each request consumes
  a token; empty bucket → rejected. Allows **bursts** up to B.
- **Leaky bucket** — requests enter a queue that drains at a fixed rate; overflow is dropped. **Smooths**
  output to a constant rate.
- **Fixed window** — count requests per fixed time bucket (e.g. per minute); reset at the boundary. Simple;
  allows boundary bursts.
- **Sliding window** — count over a *moving* window (log of timestamps, or a weighted counter) to avoid the
  fixed-window boundary problem.
- **Distributed rate limiting** — enforcing one limit across **many** servers, requiring a **shared**
  counter (usually Redis).
- **429 Too Many Requests** — the HTTP status for "you're rate-limited"; paired with **`Retry-After`** and
  rate-limit headers.

## 4. Deep dive

### 4.1 The algorithms

There are five canonical algorithms; the trade-off is **burst tolerance vs smoothness vs accuracy vs cost**.

**1. Token bucket (the most popular).** A bucket holds up to **B** tokens and refills at **R** tokens/sec.
Each request takes one token; if the bucket is empty, the request is rejected. Allows **bursts** up to B
(you can spend accumulated tokens quickly) then settles to the steady rate R.

```
bucket capacity B=10, refill R=2/sec
  idle a while → bucket fills to 10 → client can burst 10 requests instantly
  then limited to 2/sec as tokens refill
```
- ✅ Allows legitimate bursts (good UX — a user clicking quickly isn't punished), memory-efficient (just a
  token count + last-refill time), the default for most APIs (AWS, Stripe).
- It's the right default: **bursty but bounded**, which matches real traffic.

**2. Leaky bucket.** Requests enter a FIFO queue that **drains at a fixed rate**; if the queue is full,
new requests overflow (dropped). Output is a perfectly **smooth, constant** rate regardless of input
burstiness.
- ✅ Smooths traffic to a steady rate (good for protecting a downstream that needs even load); ❌ no burst
  tolerance (a burst queues/delays or drops), adds latency (queuing).
- Use when the *downstream* must receive an even rate; token bucket when you want to *allow* bursts.

**3. Fixed window counter.** Count requests in the current fixed bucket (e.g. "this minute"); reject over
the limit; reset at the boundary. Dead simple (`INCR` a per-minute key).
- ✅ Trivial to implement; ❌ **the boundary burst problem**: a client can send the full limit at 12:00:59
  *and* the full limit again at 12:01:00 — **2× the limit** in a ~1-second span straddling the boundary.

**4. Sliding window log.** Keep a **log of request timestamps**; count those within the last window (e.g.
last 60s) on each request. Exact, no boundary problem.
- ✅ Perfectly accurate; ❌ **memory-heavy** (stores every timestamp per client) — expensive at scale.

**5. Sliding window counter (the practical sliding window).** Approximate the sliding window using the
current and previous fixed-window counts, weighted by how far into the current window you are. Smooths the
boundary problem without storing every timestamp.
- ✅ Near-accurate *and* memory-efficient — the common production choice when you need sliding-window
  fairness without the log's cost.

```
SUMMARY:
  token bucket   → bursty-but-bounded (default for APIs)
  leaky bucket   → smooth constant output (protect downstream)
  fixed window   → simple but boundary-burst (2× at the edge)
  sliding log    → exact but memory-heavy
  sliding counter→ approximate sliding window, efficient (best general sliding choice)
```

### 4.2 What to limit by, and at which layer

**The key (what you count by) is a critical choice** — it determines fairness and what you're defending
against:
- **By IP:** defends against anonymous abuse/scraping/DDoS, but **imperfect** — many users behind one NAT/
  proxy share an IP (you'd throttle a whole office/ISP), and attackers rotate IPs. Coarse first line.
- **By API key / account:** the right key for **API plans and per-customer fairness** (free vs paid tiers).
- **By user ID:** per-authenticated-user limits (e.g. "5 password attempts per user").
- **By endpoint:** different limits per route (an expensive search endpoint gets a tighter limit than a
  cheap health check).
- Often **combined**: per-user-per-endpoint, with a global per-IP backstop.

**Which layer** (recall the request path, [Ch 4](../01-foundations/ch04-life-of-a-request.md)):
- **Edge / CDN / WAF:** absorb volumetric attacks *before* they reach your infrastructure (cheapest place
  to drop bad traffic — [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).
- **API gateway:** the natural home for API-key/user/endpoint limits — centralized, before requests reach
  services ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)). The most common layer.
- **Service-level:** fine-grained, business-aware limits (e.g. "max 3 concurrent video transcodes per
  user") that the gateway can't express.

> **Defense in depth:** apply limits at multiple layers — coarse volumetric limits at the edge, per-key
> limits at the gateway, business limits in services. Cheaper/coarser outermost; finer/smarter inward.

### 4.3 Distributed rate limiting — the hard part

A single server can rate-limit with an in-memory counter trivially. But you have a **fleet** of servers
behind a load balancer ([Ch 8](../02-scaling-compute/ch08-load-balancing.md)), and a client's requests hit
*different* servers. If each server keeps its **own** counter, a client limited to "100/min" could do
100/min on *each* of 10 servers = **1,000/min** — the limit is silently 10× too loose. The limit must be
enforced **globally** across the fleet, which requires a **shared counter**:

```mermaid
flowchart TB
    C[Client] --> LB[Load Balancer]
    LB --> S1[Server 1] & S2[Server 2] & S3[Server N]
    S1 & S2 & S3 -->|atomic INCR / token check| R[(Redis<br/>shared counters)]
```

- **Redis** is the standard backing store ([Ch 25](../05-caching/ch25-distributed-caching.md)): every server
  checks/increments a shared per-client counter atomically. Use **atomic operations** (`INCR` + `EXPIRE`, or
  a **Lua script** to make check-and-decrement atomic — avoiding the read-modify-write race where two servers
  both see "99" and both allow).
- **The trade-off (PACELC again, [Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)):** a
  shared counter on the request path adds **latency** (a Redis round-trip per request) and makes Redis a
  **dependency**. Mitigations: **local token buckets that periodically sync** with the shared store
  (approximate but fast), or **sharding** the limit (each server gets 1/N of the budget — simple but uneven).
  Perfect global accuracy vs latency/availability is a real trade; most systems accept *approximate* global
  limiting for speed.
- **Redis as a SPOF for limiting:** if the rate-limiter's Redis is down, decide the **fail mode**: **fail
  open** (allow requests — prioritize availability, risk overload) or **fail closed** (reject — prioritize
  protection, risk false rejections). Usually **fail open** for rate limiting (don't take the site down
  because the limiter is down), but it depends on what you're protecting.

### 4.4 Responding correctly: 429, Retry-After, headers

How you *reject* matters as much as the algorithm:
- **Return `429 Too Many Requests`** — the correct status (not 503, not 500). It tells clients "you're
  limited," which well-behaved clients handle.
- **Include `Retry-After`** (seconds or a date) so the client knows *when* to retry — critical to prevent
  the client from hammering you immediately and making it worse.
- **Expose rate-limit headers** (`X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`) so good
  clients can self-throttle *before* hitting the limit — turning adversarial clients into cooperative ones.
- **Make 429s cheap:** reject early (at the edge/gateway, before expensive work) so being rate-limited
  doesn't itself consume the capacity you're protecting.

This is distinct from **load shedding** ([Ch 44](ch44-backpressure-and-degradation.md)): rate limiting is a
*per-client* policy ("you've had your share"); load shedding is a *system-wide* reaction to overload ("we're
saturated, dropping low-priority work regardless of who"). You want both — rate limiting as the steady-state
fairness policy, load shedding as the emergency overload valve.

### 4.5 Rate-limiting your own traffic (and not your retries)

A subtle, important point: rate limits interact dangerously with **retries** ([Ch 43](ch43-idempotency-retries-breakers.md)).
If a client gets a 429 and immediately retries (no backoff), it just burns more of its budget and amplifies
load — exactly the **retry storm** the limit was meant to prevent. So:
- Clients must honor `Retry-After` and use **exponential backoff with jitter** on 429s
  ([Ch 43](ch43-idempotency-retries-breakers.md)).
- Don't let your *internal* retry logic blindly retry rate-limited requests — that turns one rejected request
  into many.
- Consider **separate limits/quotas** for different priorities so a flood of low-priority requests can't
  exhaust the budget for critical ones.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | A simple in-memory or library rate limiter (per-IP) on one server is enough. Maybe none at all yet. Don't over-build. | A second server makes per-server counters too loose; the first abusive client/scraper appears. |
| 🟡 **Growth** | 100s–1,000s req/s | **Distributed rate limiting via Redis** (atomic token bucket / sliding-window counter) at the **API gateway**, keyed by API key/user + endpoint; return proper 429 + Retry-After. Edge limits for volumetric abuse. | Redis latency/SPOF on the request path; per-tier quotas; sophisticated abuse/DDoS; retry storms hitting limits. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Multi-layer limits (edge/WAF → gateway → service); approximate global limiting (local buckets syncing to Redis) for low latency; per-plan quotas; fail-open on limiter failure; combine with load shedding. | Global accuracy vs latency; abuse arms race (rotating IPs/keys); cost; coordinating limits across regions. |
| 🔴 **Hyperscale** | global, millions QPS | Edge-enforced limits at the CDN (absorb attacks before origin); distributed limiters per region; ML-driven abuse detection; tiered/priority quotas; rate limiting is core infra woven through every layer. | DDoS at massive scale, distributed abuse, global coordination of limits, cost of enforcement. |

## 6. Trade-offs & decision guide

- **Algorithm: burst vs smooth vs accuracy vs cost.** **Token bucket** (bursty-but-bounded — the default,
  good UX) · **leaky bucket** (smooth constant output — protect a downstream) · **fixed window** (simple but
  boundary-burst) · **sliding log** (exact but memory-heavy) · **sliding counter** (approximate sliding,
  efficient — best general sliding choice).
- **Limit key: fairness vs simplicity.** IP (anonymous defense, but NAT/rotation issues) · API key/account
  (plans/fairness) · user · endpoint. Combine for real fairness; IP alone is a coarse backstop.
- **Layer: edge vs gateway vs service.** Edge = cheapest place to drop volumetric abuse; gateway = central
  per-key/user limits (most common); service = business-aware limits. **Defense in depth** across layers.
- **Distributed accuracy vs latency/availability.** A shared Redis counter gives accurate global limits but
  adds a round-trip + a dependency; local-with-sync is fast but approximate. Most accept **approximate global
  limiting** for speed; decide **fail-open vs fail-closed** when the limiter is down (usually **fail-open**).
- **Reject well vs reject badly.** Always **429 + Retry-After + rate-limit headers**, reject **early/cheaply**,
  and ensure clients **back off** — otherwise rejected clients retry-storm and amplify the very load you're
  limiting.

**Decision guide:**
1. Need to cap clients to protect capacity / enforce plans / stop abuse? → **rate-limit**, at the **gateway**
   (per API key/user/endpoint) with **edge** limits for volumetric abuse.
2. Algorithm: **token bucket** by default (allow bursts); **leaky bucket** to smooth a downstream;
   **sliding-window counter** when boundary-burst fairness matters.
3. Multiple servers? → **shared counter in Redis** (atomic/Lua); accept approximate-but-fast (local+sync) if
   the Redis round-trip hurts; choose **fail-open** vs fail-closed.
4. **Always:** return **429 + Retry-After + headers**, reject **early/cheaply**, and require client
   **backoff** ([Ch 43](ch43-idempotency-retries-breakers.md)).
5. Pair with **load shedding** ([Ch 44](ch44-backpressure-and-degradation.md)) for system-wide overload.

## 7. Failure modes & war stories

- **One client's retry loop took down everyone.** A client shipped a bug that retried a failing call in a
  tight loop (no backoff), flooding an endpoint and exhausting the shared DB connection pool — every user's
  requests timed out ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)). A per-client rate
  limit (429 the excess) would have contained the blast to that one client. The canonical reason to rate
  limit.
- **Per-server counters = limit silently 10× too loose.** A "100/min" limit was enforced with *in-memory*
  counters on a 10-server fleet; clients hitting different servers got effectively **1,000/min**. A shared
  Redis counter enforced the real global limit.
- **The fixed-window boundary burst.** A fixed-window limiter let a client send the full limit at 12:00:59
  and again at 12:01:00 — **2× the intended rate** in a one-second span — which overwhelmed a downstream
  sized for the nominal rate. A sliding-window counter smoothed the boundary.
- **Rate-limited by IP, throttled a whole company.** A limiter keyed on IP throttled an entire corporate
  office (hundreds of users behind one NAT IP) as if it were a single abusive client. Keying on API key/user
  (with IP as a backstop) fixed the fairness problem.
- **429 storm.** Clients that hit a 429 immediately retried with no backoff and no `Retry-After` honored,
  amplifying load and keeping themselves perpetually limited. Adding `Retry-After` and requiring exponential
  backoff broke the cycle ([Ch 43](ch43-idempotency-retries-breakers.md)).
- **Limiter Redis down, failed closed → outage.** The rate-limiter's Redis became unavailable and the limiter
  **failed closed**, rejecting *all* traffic — turning a limiter dependency failure into a full outage.
  Failing **open** (allow traffic when the limiter is down) would have degraded gracefully. (Choose the fail
  mode deliberately.)
- **Race in the counter.** A naive read-then-increment let two servers both read "99 of 100," both allow, and
  exceed the limit. An **atomic** `INCR`/Lua script closed the read-modify-write race
  ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)).

## 8. Summary & cheat sheet

- **Rate limiting** caps a client's request rate to protect capacity, enforce fairness/plans, and defend
  against abuse/DDoS — stopping one misbehaving caller from degrading the service for everyone.
- **Algorithms:** **token bucket** (bursty-but-bounded — the default, good UX) · **leaky bucket** (smooth
  constant output — protect downstream) · **fixed window** (simple but **2× boundary burst**) · **sliding
  log** (exact, memory-heavy) · **sliding-window counter** (approximate sliding, efficient — best general
  sliding choice).
- **Limit by** IP (coarse anonymous defense; NAT/rotation issues), **API key/account** (plans/fairness), user,
  and endpoint — often combined. Apply at **edge** (volumetric), **gateway** (per-key, most common), and
  **service** (business) layers — **defense in depth**.
- **Distributed limiting needs a shared counter** (Redis, **atomic** `INCR`/Lua) or per-server counters let
  the limit drift to N× too loose. Trade: a Redis round-trip + dependency vs accuracy; **local-with-sync** is
  fast-but-approximate. Choose **fail-open** (usually) vs fail-closed when the limiter is down.
- **Reject well:** **429 + `Retry-After` + rate-limit headers**, reject **early/cheaply**; require client
  **backoff** so rejected clients don't retry-storm ([Ch 43](ch43-idempotency-retries-breakers.md)).
- Rate limiting (per-client fairness) complements **load shedding** (system-wide overload valve,
  [Ch 44](ch44-backpressure-and-degradation.md)) — use both.

### Quick card

```
why: protect capacity · fairness/plans · abuse/DDoS defense. one bad client shouldn't sink everyone.
algorithms: TOKEN BUCKET (bursty-bounded, default) · LEAKY BUCKET (smooth output) · fixed window (simple, 2× boundary burst) · sliding LOG (exact, heavy) · sliding COUNTER (approx, efficient — best sliding).
limit by: IP (coarse, NAT issues) · API KEY/account (plans) · user · endpoint — combine. layers: edge (volumetric) → GATEWAY (per-key, common) → service (business). defense in depth.
distributed: per-server counters = limit N× too loose → SHARED Redis counter (atomic INCR/Lua, avoid race). trade = round-trip + dependency; local+sync = fast/approx. FAIL-OPEN (usually) vs fail-closed.
reject: 429 + Retry-After + headers, reject EARLY/cheap. require client BACKOFF (Ch43) or 429-storm.
pair with LOAD SHEDDING (system-wide overload, Ch44). rate limit = per-client; shedding = system-wide.
```

## 9. Further reading

- Stripe / Cloudflare / AWS engineering blogs on rate limiting — token bucket, distributed limiting, and
  real `429`/header conventions.
- "How we built rate limiting capable of scaling to millions of domains" (Cloudflare) — sliding-window
  counter at scale.
- Redis documentation — `INCR`/`EXPIRE` and Lua scripting for atomic rate limiters; the `redis-cell` module.
- *System Design Interview* (Alex Xu) — the rate-limiter chapter walks all five algorithms with diagrams.
- Next: [Ch 43 — Idempotency, Retries, Timeouts & Circuit Breakers](ch43-idempotency-retries-breakers.md) —
  the client side of resilience, and how to retry without causing the storms this chapter limits.

---
_Part: IX - Resilience & Traffic Management | Prev: [Ch 41 — Batch Processing & Data Pipelines](../08-async-event-driven/ch41-batch-and-pipelines.md) | Next: [Ch 43 — Idempotency, Retries, Timeouts & Circuit Breakers](ch43-idempotency-retries-breakers.md) | [Index](../../README.md)_
