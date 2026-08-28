---
type: chapter
chapter: 44
part: "IX - Resilience & Traffic Management"
title: "Backpressure, Load Shedding, Bulkheads & Graceful Degradation"
slug: backpressure-and-degradation
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [idempotency-retries-breakers, rate-limiting, concurrency-models]
---

# Chapter 44 - Backpressure, Load Shedding, Bulkheads & Graceful Degradation

> **The one-line promise:** After this chapter you'll know how systems survive overload instead of
> collapsing — **backpressure** (telling producers to slow down), **load shedding** (deliberately
> dropping low-priority work), **bulkheads** (isolating resources so one failure can't sink everything),
> and **graceful degradation** (serving a reduced experience instead of an error page) — the difference
> between "we got slow" and "we went down."

---

## 1. Why this matters

[Chapter 43](ch43-idempotency-retries-breakers.md) handled *failing dependencies*. This chapter handles
*overload* — when demand simply exceeds what your system can do, despite everything being "healthy." The
brutal truth that this chapter exists to teach: **a system under overload that tries to serve every request
serves *none* of them well, and often crashes — whereas a system that deliberately drops some requests keeps
serving the rest.** Saying "no" on purpose is a feature, not a failure. The instinct to "handle all the
traffic" is exactly how systems die: requests pile up faster than they drain, queues grow unbounded, memory
fills, latency climbs until *everything* times out, and the whole system falls over — a **congestion
collapse** where 100% of requests fail because you tried to serve 110% of capacity.

The mature alternative is **controlled degradation under load**. Four complementary patterns: **backpressure**
propagates "slow down" upstream so producers don't overwhelm consumers; **load shedding** sheds the excess
(reject/drop low-priority requests early) so the accepted requests succeed; **bulkheads** partition resources
so a failure or overload in one area can't consume the resources the rest of the system needs; and **graceful
degradation** delivers a *reduced* but functional experience (cached data, fewer features, a simpler page)
instead of a hard failure. Together they embody the resilience mindset: **a system should bend, not break.**
Amazon would rather show you a slightly stale "you might also like" than fail your checkout; Netflix would
rather drop personalized rows than fail playback. This chapter is how to build that — the last and most
holistic piece of the resilience toolkit, building directly on rate limiting
([Ch 42](ch42-rate-limiting.md)) and circuit breakers ([Ch 43](ch43-idempotency-retries-breakers.md)).

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **congestion collapse** and why "serve everything" fails under overload.
- [ ] Apply **backpressure** to propagate "slow down" from overwhelmed consumers to producers.
- [ ] Implement **load shedding**: dropping/rejecting low-priority work early to protect the rest (and prioritization).
- [ ] Use the **bulkhead** pattern to isolate resources (thread pools, connection pools) per dependency/tenant.
- [ ] Design **graceful degradation**: fallbacks, feature toggles, and reduced experiences instead of failures.
- [ ] Combine these with timeouts/retries/breakers/limits into a coherent overload strategy.

## 3. Core concepts

- **Overload** — demand exceeding capacity; if unmanaged, leads to queue growth, latency explosion, and
  collapse.
- **Congestion collapse** — a state where accepting more work than you can handle causes throughput to
  **drop toward zero** (all the work fails) as resources thrash.
- **Backpressure** — a mechanism by which an overwhelmed consumer signals **upstream** to slow down/stop
  producing, instead of silently buffering unbounded work.
- **Load shedding** — **deliberately dropping or rejecting** requests (usually low-priority) when overloaded,
  so the rest succeed. (System-wide; vs rate limiting's per-client, [Ch 42](ch42-rate-limiting.md).)
- **Bulkhead** — isolating resources (thread/connection pools, queues) into compartments so a failure/overload
  in one can't drain the resources of the others (named for a ship's watertight compartments).
- **Graceful degradation** — providing a **reduced but functional** service under stress (stale cache, fewer
  features, default values) rather than a hard error.
- **Fallback** — a cheaper/alternative response when the primary path fails or is shed (cached data, a
  default, a simpler computation).
- **Brownout** — intentionally reducing functionality/quality to survive load (a "soft" degradation).

## 4. Deep dive

### 4.1 Why "serve everything" collapses

Imagine a service that can process 1,000 req/s, receiving 1,100 req/s. The 100 excess requests/sec don't
vanish — they **queue**. The queue grows by 100/sec, unbounded. As the queue grows: latency climbs (requests
wait longer), memory fills (queued requests consume RAM), and soon requests sit in the queue so long they've
**already timed out** by the time they're processed — so you do the work and the client has gone. Now you're
spending 100% of capacity on requests **nobody is waiting for anymore**, throughput of *useful* work craters,
and the system thrashes into collapse. This is **congestion collapse**: trying to serve 110% of capacity can
drop *useful* throughput to near 0%.

```
Useful throughput vs offered load:
 useful │        ____
   thru  │      _/    \___          ← past capacity, accepting more = serving LESS (collapse)
        │    _/           \____
        │  _/                  \________
        └──────────────────────────────────  offered load
           capacity ↑
```

The lesson is counterintuitive but vital: **under overload, the way to maximize useful throughput is to
*refuse* the excess** — keep the queue bounded, drop what you can't serve in time, and the requests you *do*
accept succeed fast. A system must have a notion of "I'm full, no more" rather than infinite buffering.

### 4.2 Backpressure: propagate "slow down" upstream

**Backpressure** is the mechanism for an overwhelmed component to tell its upstream producer to **slow down**,
rather than silently accumulating unbounded work. It's the difference between a bounded, healthy system and
one that buffers itself to death:

```mermaid
flowchart LR
    P[Producer] -->|"send"| Q["bounded buffer/queue"] --> C[Consumer]
    C -->|"I'm full → slow down / block / reject"| P
```

- In **synchronous** systems, backpressure is often **blocking** (the producer's call blocks until the
  consumer has capacity) or **rejection** (return 429/503 so the caller backs off,
  [Ch 42–43](ch42-rate-limiting.md)).
- In **async/streaming** systems, backpressure is explicit flow control: bounded queues with the producer
  pausing when the queue is full. **Reactive Streams** (Project Reactor, RxJava, Akka Streams) build
  backpressure into the API; **Kafka** has natural backpressure (consumers pull at their own pace,
  [Ch 38](../08-async-event-driven/ch38-the-log-kafka.md)); **TCP flow control** is backpressure at the
  network layer.
- **The anti-pattern: unbounded buffers.** An unbounded in-memory queue *looks* like it absorbs bursts, but
  it just defers collapse — it fills memory and OOM-kills the process, or accumulates already-timed-out work.
  **Every queue must be bounded**, and a full bounded queue must apply backpressure (block or reject), not
  grow forever ([Ch 10](../02-scaling-compute/ch10-concurrency-models.md) — sizing pools/queues).

> **The principle:** make overload **visible and bounded** — propagate it upstream as "slow down" or
> "rejected," instead of hiding it in a growing buffer until catastrophe.

### 4.3 Load shedding: drop the excess, on purpose

When backpressure can't reach the source fast enough (e.g. external users you can't slow down), you **shed
load** — deliberately reject/drop requests you can't serve, *early and cheaply*, so the requests you accept
succeed. The keys to doing it well:
- **Shed early and cheaply.** Reject at the edge/load balancer/admission point *before* the request consumes
  expensive resources ([Ch 8–9](../02-scaling-compute/ch08-load-balancing.md)). Shedding after you've done
  the work is pointless — the cost is already paid.
- **Shed by priority.** Not all requests are equal. Under load, drop the **low-priority** work first:
  health checks and retries before user requests; non-critical features (recommendations, analytics) before
  critical paths (checkout, login). This requires the system to **know** request priority (a header, an
  endpoint class, a user tier).
- **Shed based on real saturation signals**, not a fixed threshold — e.g. queue depth, latency, or
  **adaptive concurrency limits** (libraries like Netflix's *concurrency-limits* / TCP-Vegas-style
  algorithms that find the right in-flight limit dynamically). Shed when the system is *actually* saturating.
- **Return cheap rejections** (503 + Retry-After) so shed clients back off ([Ch 42–43](ch42-rate-limiting.md))
  rather than retry-storming.

**Load shedding vs rate limiting (clarified):** **rate limiting** is a *per-client* fairness policy applied
always ("you've used your quota"); **load shedding** is a *system-wide* reaction to *actual overload*
("we're saturated, dropping low-priority work regardless of who sent it"). You want both — rate limiting as
steady-state fairness, load shedding as the emergency overload valve.

### 4.4 Bulkheads: isolate resources so one failure can't sink the ship

Named after a ship's **watertight compartments** (a breach in one doesn't flood the whole vessel), the
**bulkhead** pattern isolates resources so that overload or failure in one area can't consume the resources
the *rest* of the system needs:

```
WITHOUT bulkheads (shared pool):          WITH bulkheads (isolated pools):
 [one big thread pool]                     [pool A: payments] [pool B: search] [pool C: recs]
 a slow dependency fills ALL threads        a slow "recs" fills only pool C;
 → EVERY request starves (total outage)     payments + search keep working (partial)
```

The classic failure it prevents: a service calls several dependencies from **one shared thread/connection
pool** ([Ch 10](../02-scaling-compute/ch10-concurrency-models.md), [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
One dependency (say, a recommendations service) gets slow; requests to it hold threads while waiting (even
with timeouts, briefly); soon **all** the threads are tied up waiting on the slow dependency, and requests to
*healthy* dependencies (payments, search) can't get a thread — **the whole service goes down because one
non-critical dependency got slow.** Bulkheads fix this by giving each dependency (or tenant, or priority
class) its **own bounded pool**: the slow recs dependency can only exhaust *its* pool, while payments and
search keep working. You've contained the blast radius.

Bulkheads apply at many granularities: per-dependency thread pools, per-tenant resource quotas (so one
noisy tenant can't starve others — [Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)'s noisy
neighbor), separate connection pools, even separate service instances/clusters for critical vs non-critical
traffic (**cell-based architecture** at hyperscale). They pair naturally with **circuit breakers**
([Ch 43](ch43-idempotency-retries-breakers.md)): the bulkhead limits how many resources a sick dependency can
hold; the breaker stops calling it entirely.

### 4.5 Graceful degradation: bend, don't break

The user-facing payoff of all of this: when something fails or is shed, serve a **reduced but functional**
experience instead of an error. Degrade gracefully by:
- **Fallbacks:** serve **stale cached data** when the source is down/shed ([Ch 24](../05-caching/ch24-cache-strategies.md));
  return a **default** (empty recommendations, a generic page) when a feature fails; compute a cheaper
  approximate answer.
- **Feature toggles / brownout:** under load, **turn off non-essential features** (live recommendations,
  rich analytics, personalization) to preserve the core path. A feature-flag system
  ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)) lets you shed features dynamically.
- **Degrade the experience, not the core:** a product page that can't load reviews/recommendations should
  still show the product and the **buy button**. The defining example: under extreme load, an e-commerce site
  drops "customers also bought" and personalization but keeps **add-to-cart and checkout** working — a
  reduced experience beats a down site.
- **Prioritize the critical path:** identify what *must* work (checkout, login, playback) and protect it with
  dedicated resources (bulkheads), shedding everything else first.

> **The mindset:** decide *in advance* what your system does when it can't do everything. A system that has
> *planned* its degradation (which features to drop, what to serve from cache, what to reject) degrades
> gracefully; one that hasn't, collapses. "What's the fallback?" should be a design question for every
> dependency.

### 4.6 The complete resilience picture

Parts of the resilience toolkit, unified — each handles a different failure mode:

| Pattern | Handles | From |
|---------|---------|------|
| **Timeout** | a call that hangs | [Ch 43](ch43-idempotency-retries-breakers.md) |
| **Retry (backoff+jitter)** | a transient failure | [Ch 43](ch43-idempotency-retries-breakers.md) |
| **Idempotency** | making retries safe | [Ch 43](ch43-idempotency-retries-breakers.md) |
| **Circuit breaker** | a persistently dead dependency | [Ch 43](ch43-idempotency-retries-breakers.md) |
| **Rate limiting** | one client overusing (per-client) | [Ch 42](ch42-rate-limiting.md) |
| **Backpressure** | producers outpacing consumers | this chapter |
| **Load shedding** | system-wide overload (shed excess) | this chapter |
| **Bulkhead** | one failure consuming all resources | this chapter |
| **Graceful degradation** | serving reduced vs failing | this chapter |

No single pattern is enough; **resilient systems layer all of them.** The throughline of the whole part:
**fail partially and gracefully, not totally and catastrophically.**

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Bound your queues/pools (no unbounded buffers); a simple fallback (cached/default) for the one flaky dependency. Overload is rare; don't over-build. | First real spike causes unbounded queue growth / OOM; one slow dependency stalls the whole app. |
| 🟡 **Growth** | 100s–1,000s req/s | **Bounded queues with backpressure** (reject/503 when full); **bulkhead** the critical path from non-critical dependencies (separate pools); **graceful degradation** (serve stale cache / drop non-essential features). | Congestion collapse under bigger spikes; need priority-aware shedding; one tenant/dependency starving others. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Load shedding by priority** at admission (shed low-priority early, based on saturation signals / adaptive concurrency limits); bulkheads per dependency/tenant; planned degradation + feature toggles; combine with breakers/limits; chaos-test overload ([Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)). | Subtle resource-coupling cascades; tuning shedding (over/under); correlated overload across the fleet. |
| 🔴 **Hyperscale** | global, millions QPS | Adaptive load shedding everywhere; **cell-based architecture** (bulkheads at the cluster level — isolate blast radius); prioritized traffic classes; mesh-enforced limits/breakers; degradation is designed and continuously tested. The system *expects* overload and bends. | Emergent overload modes; global load balancing under stress; cost of headroom vs shedding. |

## 6. Trade-offs & decision guide

- **Serve everything vs shed the excess.** Trying to serve 110% of capacity collapses to ~0% useful
  throughput (congestion collapse); **shedding the excess** keeps the accepted requests fast and successful.
  Under overload, **rejecting some requests is how you serve the rest** — a feature, not a failure.
- **Backpressure vs unbounded buffering.** Bounded queues + backpressure (block/reject) keep the system
  healthy; unbounded buffers *look* resilient but defer collapse (OOM / timed-out work). **Always bound
  queues**; propagate overload upstream.
- **Bulkhead isolation vs resource efficiency.** Separate pools per dependency/tenant prevent one failure
  from starving the rest, but reduce utilization (idle capacity reserved per compartment). The isolation is
  usually worth it for the critical path; size compartments to balance protection vs waste.
- **Degraded experience vs hard failure.** Graceful degradation (stale data, dropped features) keeps the core
  working but serves a *worse* experience and adds complexity (fallback paths to build/test). Almost always
  better than an error page for the critical path — decide the degradation plan in advance.
- **Shedding aggressiveness.** Shed too eagerly → reject requests you could've served (lost work); too late →
  collapse. Use **saturation signals / adaptive limits**, not fixed thresholds, and shed **low-priority
  first**.

**Decision guide (designing for overload):**
1. **Bound every queue/pool**; apply **backpressure** (block or 503) when full — never buffer unbounded.
2. **Bulkhead** critical paths from non-critical dependencies/tenants (separate pools) so one can't starve
   the rest.
3. **Shed load by priority** at admission, **early/cheaply**, on **real saturation signals** (adaptive
   concurrency limits) — drop low-priority/retries/non-essential first.
4. **Plan graceful degradation**: define fallbacks (cache/defaults) and feature toggles so the **critical
   path** survives when the rest is shed.
5. Combine with **timeouts/retries/breakers** ([Ch 43](ch43-idempotency-retries-breakers.md)) and **rate
   limiting** ([Ch 42](ch42-rate-limiting.md)); **chaos-test** the overload paths
   ([Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)).

## 7. Failure modes & war stories

- **Congestion collapse from unbounded queues.** A service buffered incoming requests in an unbounded
  in-memory queue "to handle spikes"; under a sustained spike the queue grew until memory filled and the
  process **OOM-crashed** — and the queued requests had all timed out anyway. A **bounded** queue with
  backpressure (reject when full) would have kept it alive serving what it could. The defining overload bug.
- **One slow dependency took down everything (no bulkheads).** A service called payments, search, and
  recommendations from **one shared thread pool**; when *recommendations* got slow, requests to it consumed
  **all** the threads, and requests to *healthy* payments/search couldn't get a thread — a total outage caused
  by a non-critical dependency. **Bulkheads** (a separate pool per dependency) contained it to just degraded
  recommendations.
- **Tried to serve the spike, served nothing.** A flash-sale spike hit a service with no shedding; it accepted
  every request, queues exploded, latency went to minutes, *everything* timed out, and the site went fully
  down — serving **0%** because it tried to serve **110%**. Load shedding (reject excess early, keep checkout
  working) would have served the majority.
- **Shed the wrong thing.** A system under load shed requests **randomly**, dropping checkout requests while
  serving analytics and health checks — losing revenue while wasting capacity on non-critical work.
  **Priority-aware** shedding (drop non-critical first) fixed it.
- **No fallback → hard failure.** A product page made a synchronous call to a recommendations service with no
  fallback; when recs was down, the **entire product page** errored — including the buy button. A fallback
  (skip the recs section, show the product) kept the core path working. The whole point of graceful
  degradation.
- **Noisy-neighbor tenant.** In a multi-tenant system, one tenant's traffic surge consumed shared resources
  and degraded *every* tenant. Per-tenant bulkheads/quotas isolated the blast radius
  ([Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)).
- **Retries amplified the overload.** Under load, clients retried shed/failed requests with no backoff,
  multiplying the offered load and deepening the collapse. Shedding with **503 + Retry-After** and requiring
  backoff ([Ch 43](ch43-idempotency-retries-breakers.md)) stopped the amplification.

## 8. Summary & cheat sheet

- Under **overload**, trying to **serve everything collapses to serving nothing** (**congestion collapse** —
  unbounded queues, latency explosion, thrash). The counterintuitive cure: **deliberately refuse the excess**
  so accepted requests succeed. **Saying no on purpose is a feature.**
- **Backpressure:** propagate "slow down / rejected" **upstream** from overwhelmed consumers — **bound every
  queue** and block/reject when full; **unbounded buffers defer collapse** (OOM / timed-out work). Reactive
  Streams, Kafka pull, TCP flow control are examples.
- **Load shedding:** drop/reject excess **early and cheaply** at admission, **by priority** (non-critical /
  retries / health checks first), on **real saturation signals** (adaptive concurrency limits). *System-wide*
  overload valve — complements *per-client* **rate limiting** ([Ch 42](ch42-rate-limiting.md)).
- **Bulkheads:** isolate resources (separate pools per dependency/tenant/priority) so one failure/overload
  can't **starve the rest** — the watertight-compartment pattern; pairs with circuit breakers
  ([Ch 43](ch43-idempotency-retries-breakers.md)). At hyperscale: **cell-based architecture**.
- **Graceful degradation:** serve a **reduced but functional** experience (stale cache, dropped non-essential
  features, defaults) instead of a hard failure — **protect the critical path** (checkout/login/playback);
  **plan the degradation in advance** ("what's the fallback?").
- **The whole resilience toolkit** (timeout, retry, idempotency, breaker, rate limit, backpressure, shedding,
  bulkhead, degradation) layers together. The throughline: **fail partially and gracefully, not totally and
  catastrophically — bend, don't break.**

### Quick card

```
overload: serve 110% → congestion COLLAPSE (unbounded queue → latency explosion → all timeout → ~0% useful). cure = REFUSE the excess. saying no = feature.
BACKPRESSURE: overwhelmed consumer signals producer "slow down / reject". BOUND every queue (unbounded buffer = deferred OOM). Reactive Streams / Kafka pull / TCP.
LOAD SHEDDING: drop excess EARLY + CHEAP at admission, by PRIORITY (non-critical/retries/health first), on saturation signals (adaptive concurrency). system-wide (vs rate limit = per-client).
BULKHEAD: isolate resources (pool per dependency/tenant) → one slow dep can't starve the rest (else shared pool = total outage). + circuit breaker. hyperscale = CELLS.
GRACEFUL DEGRADATION: reduced-but-functional (stale cache, drop non-essential features, defaults) not error. protect CRITICAL PATH. plan "what's the fallback?" in advance.
whole toolkit layers: timeout·retry·idempotency·breaker·rate-limit·backpressure·shed·bulkhead·degrade. BEND, DON'T BREAK.
```

## 9. Further reading

- Michael Nygard, *Release It!* — bulkheads, backpressure, and overload patterns; the foundational text.
- Google SRE Book, Ch. 21–22 ("Handling Overload," "Addressing Cascading Failures") — load shedding,
  graceful degradation, and the math of overload. Essential.
- Netflix tech blog — "Performance Under Load" (adaptive concurrency limits) and "Fault Tolerance in a High
  Volume Distributed System" (bulkheads/Hystrix).
- "Reactive Streams" specification and Project Reactor / Akka Streams docs — backpressure in async systems.
- Marc Brooker (AWS) on load shedding and "Caution: cache" — overload behavior in practice.
- Next: Part X ([Ch 45 — Monolith, Microservices & the Modular Monolith](../10-architecture-delivery/ch45-monolith-vs-microservices.md)) —
  how to structure and deliver the services these patterns protect.

---
_Part: IX - Resilience & Traffic Management | Prev: [Ch 43 — Idempotency, Retries, Timeouts & Circuit Breakers](ch43-idempotency-retries-breakers.md) | Next: [Ch 45 — Monolith, Microservices & the Modular Monolith](../10-architecture-delivery/ch45-monolith-vs-microservices.md) | [Index](../../README.md)_
