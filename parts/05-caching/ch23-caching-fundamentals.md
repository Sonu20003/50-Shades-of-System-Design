---
type: chapter
chapter: 23
part: "V - Caching"
title: "Caching Fundamentals & the Memory Hierarchy"
slug: caching-fundamentals
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [estimation-and-capacity, data-modeling-for-scale]
---

# Chapter 23 - Caching Fundamentals & the Memory Hierarchy

> **The one-line promise:** After this chapter you'll understand why caching is the single
> highest-leverage performance technique in backend systems, where caches live (a hierarchy from CPU
> to browser to CDN to app to database), and how to reason about hit ratio, TTLs, and what makes data
> cacheable in the first place.

---

## 1. Why this matters

Every other chapter in this book is, in some sense, fighting the latency hierarchy from
[Appendix A](../../appendices/a-numbers-to-know.md): memory is ~5,000× faster than a network round
trip, and a cache hit is ~100× faster than a database query. **Caching is the act of keeping the
answer somewhere fast so you don't recompute or refetch it from somewhere slow.** It is the reason
your read-heavy app can serve 100,000 requests/second on a database that can only do 10,000 — because
90%+ of those reads never reach the database. Remove caching from a large system and it collapses
instantly; caching isn't an optimization bolted on at the end, it's load-bearing structure.

The leverage is staggering. A well-placed cache with a 95% hit ratio means the slow path (the
database, the API call, the computation) runs for only 1 in 20 requests — a **20× reduction in load**
on your scarcest resource, plus an order-of-magnitude latency drop for the 95% that hit. That's why
the [Chapter 5](../01-foundations/ch05-design-framework.md) bottleneck-fixing process reaches for a
cache *first*: it's the cheapest, fastest win available. But caching is also famously treacherous —
"there are only two hard things in computer science: cache invalidation and naming things." This
chapter covers the *fundamentals* (where caches live, what to cache, hit ratios, TTLs);
[Chapter 24](ch24-cache-strategies.md) tackles the hard part (strategies and invalidation) and
[Chapter 25](ch25-distributed-caching.md) the distributed reality (Redis, stampedes, hot keys).

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why caching works: the **latency hierarchy**, **locality of reference**, and the **80/20 rule**.
- [ ] Place caches across the **full hierarchy** (CPU → OS/page → browser → CDN → reverse proxy → app → distributed cache → DB).
- [ ] Reason about **cache hit ratio** and why it's the metric that matters.
- [ ] Decide **what is cacheable** and what isn't, and pick a sensible **TTL**.
- [ ] Distinguish **local (in-process)** vs **distributed (shared)** caches and their trade-offs.
- [ ] Understand **eviction** (LRU/LFU/TTL) and why a cache is a *bounded* store.

## 3. Core concepts

- **Cache** — a fast, usually-smaller store holding copies of data so future requests are served
  without recomputing or refetching from a slower source of truth.
- **Cache hit / miss** — a *hit* is served from the cache (fast); a *miss* falls through to the slow
  source, and the result is (usually) cached for next time.
- **Hit ratio** — hits / total lookups; the headline cache metric. 90%+ is good; the gap to 99% is
  often the gap between "fine" and "fast."
- **Locality of reference** — the empirical fact that recently/frequently accessed data is likely to
  be accessed again (temporal) or near other accessed data (spatial); the reason caches work.
- **80/20 (Pareto) / working set** — a small fraction of data receives most accesses; that hot subset
  is the **working set** worth caching ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)).
- **TTL (time to live)** — how long a cached entry is considered valid before it expires; the simplest
  invalidation mechanism.
- **Eviction policy** — how a *full* cache decides what to drop: **LRU** (least recently used), **LFU**
  (least frequently used), **FIFO**, or **TTL**-based.
- **Staleness** — a cached value that no longer matches the source of truth; the fundamental cost of
  caching.
- **Local vs distributed cache** — *local* lives in the app process's memory (fastest, per-instance,
  inconsistent across instances); *distributed* is a shared cache service (Redis) all instances share.

## 4. Deep dive

### 4.1 Why caching works: locality + the latency gap

Two facts make caching almost magically effective:

1. **The latency gap is enormous.** From [Appendix A](../../appendices/a-numbers-to-know.md): an
   in-memory cache hit is ~0.1–1 ms; a database query is ~1–10 ms+; an upstream API call or
   recomputation can be ~100 ms+. Serving from cache instead of the source is routinely **10×–1000×
   faster** *and* offloads the slow resource.
2. **Access is not uniform — it's local.** Real workloads exhibit **locality**: the same popular items
   (a viral post, a logged-in user's own profile, today's top products) are requested over and over.
   The **80/20 rule** holds almost everywhere — ~20% of the data gets ~80% of the traffic, often far
   more extreme. So a cache holding just the small **working set** captures most requests.

Put together: a small, fast store covering the hot subset intercepts the vast majority of reads before
they hit the slow source. That's the whole game.

### 4.2 The cache hierarchy: caches all the way down

Caching isn't one thing in one place — it's a **layered hierarchy**, and a single request may be served
by any layer. Going from closest-to-data to closest-to-user:

```mermaid
flowchart TB
    CPU["CPU caches (L1/L2/L3)<br/>~1-10ns — hardware, automatic"]
    OS["OS page cache / buffer pool<br/>DB hot pages in RAM (Ch 15)"]
    DBC["Database query/result cache<br/>(plan cache, materialized views)"]
    APPC["App-tier cache<br/>local in-process + distributed (Redis)"]
    RP["Reverse proxy / gateway cache<br/>(nginx, Varnish) (Ch 9)"]
    CDN["CDN edge cache<br/>near the user (Ch 12)"]
    BROW["Browser / client cache<br/>HTTP caching, local storage"]
    CPU --> OS --> DBC --> APPC --> RP --> CDN --> BROW
```

| Layer | What it caches | Covered in |
|-------|----------------|-----------|
| **CPU caches (L1/L2/L3)** | hot memory lines; automatic, hardware | (background) |
| **OS page cache / DB buffer pool** | hot disk pages in RAM | [Ch 15](../04-data-foundations/ch15-relational-and-acid.md) |
| **Database caches** | query plans, materialized views, result sets | [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md) |
| **Application cache** | computed results, objects, query results — **local + distributed** | this part |
| **Reverse proxy / gateway** | full HTTP responses | [Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md) |
| **CDN edge** | static assets + cacheable responses, near users | [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md) |
| **Browser / client** | assets, API responses (`Cache-Control`) | [Ch 12–13](../03-edge-and-network/ch12-cdn-and-edge.md) |

**The principle: cache as close to the user as you can.** A browser cache hit costs *zero* network; a
CDN hit costs a metro round-trip; an app cache hit costs an in-datacenter round-trip; a DB buffer-pool
hit at least avoids disk. Each layer up the stack that absorbs a request is one the lower layers never
see. This chapter focuses on the **application cache** layer (the one you most directly design), but
the highest-leverage move is often pushing caching *outward* to the CDN/browser
([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

### 4.3 Local vs distributed application caches

At the app tier you have two fundamentally different cache types, and most systems use both:

**Local (in-process) cache** — data in the app instance's own memory (a map, Caffeine, an LRU dict).
- ✅ Fastest possible (no network hop — nanoseconds, [Ch 4](../01-foundations/ch04-life-of-a-request.md)).
- ✅ No external dependency.
- ❌ **Per-instance and inconsistent:** each of your N app servers has its own copy; an update on one
  doesn't reach the others (the stale-config bug from [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
- ❌ Limited by one process's RAM; cold on every deploy/restart; duplicated across instances.

**Distributed (shared) cache** — a separate cache service (Redis, Memcached) all instances share.
- ✅ **Consistent across the fleet** — one logical copy everyone sees.
- ✅ Large capacity; survives app restarts; the natural home for externalized state
  ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
- ❌ A network hop (~0.5–1 ms) — slower than local, though still ~10× faster than the DB.
- ❌ Another system to run, scale, and protect ([Ch 25](ch25-distributed-caching.md)); can become a SPOF.

> **The common pattern (two-tier / near cache):** a tiny **local** cache for the absolute hottest keys
> (microsecond reads) backed by a **distributed** cache (consistent, large), backed by the database.
> You get local speed for the few super-hot items and shared consistency for the rest — at the cost of
> the local tier's potential staleness, which you bound with short TTLs.

### 4.4 Hit ratio: the metric that rules them all

A cache's value is almost entirely its **hit ratio**. The math is stark. If a DB query is 10 ms and a
cache hit is 0.5 ms:

```
Effective avg latency = hit_ratio × cache_latency + (1 − hit_ratio) × source_latency
  90% hit: 0.9×0.5 + 0.1×10 = 1.45 ms   (and DB load cut to 10%)
  95% hit: 0.95×0.5 + 0.05×10 = 0.975 ms (DB load cut to 5% → half the 90% load!)
  99% hit: 0.99×0.5 + 0.01×10 = 0.595 ms (DB load cut to 1%)
```

Notice the **nonlinearity**: going from 90% → 95% hit ratio *halves* the load on your database (10% →
5%). The last few points of hit ratio are where the biggest infra savings hide. Raise hit ratio by:
caching the right (hot) keys, sizing the cache to hold the working set, choosing TTLs that aren't too
short, and avoiding patterns that fragment the cache (per-user keys for shared data, cache-busting
query params — [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

> ⚠️ **A cache miss is *slower* than no cache** (you pay the lookup, miss, *then* the source). So a
> cache only helps if the hit ratio is high enough that the saved time on hits outweighs the wasted
> lookups on misses. A cache with a 5% hit ratio is pure overhead — measure it.

### 4.5 What's cacheable, and choosing a TTL

**Good caching candidates:**
- **Read-heavy** data (high read:write ratio — you amortize one cache fill over many reads).
- **Expensive** to produce (slow query, heavy computation, upstream API call).
- **Tolerant of slight staleness** (the key question — see below).
- **Reused** across requests/users (shared > per-user, for hit-ratio reasons).

**Poor candidates:** rarely-read data (no reuse to amortize), data that *must* be perfectly fresh
(balances mid-transaction), and highly-unique-per-request data (no hits).

**Choosing a TTL** is the central tension: it bounds how stale data can get versus how often you pay
the miss. Frame it by *how wrong can this be, for how long?*
- **Immutable / versioned data** (a finalized invoice, a hashed asset): TTL ~∞ (or until explicit
  change) — the easiest, best case ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)'s hashed
  filenames).
- **Slowly-changing** (a product description, a user's display name): minutes to hours.
- **Fast-changing but staleness-tolerant** (follower counts, "trending now"): seconds.
- **Must-be-fresh** (your own cart, a balance): don't cache, or cache with explicit invalidation
  ([Ch 24](ch24-cache-strategies.md)).

TTL is the *simplest* invalidation strategy (just let it expire), which is why it's the default — but
"when exactly to invalidate" is the hard problem [Chapter 24](ch24-cache-strategies.md) is devoted to.

### 4.6 Eviction: a cache is a *bounded* store

A cache has finite memory, so when full it must **evict** something to make room. The policy matters:
- **LRU (Least Recently Used)** — evict the entry not touched for the longest. The sensible default;
  matches temporal locality (recently used → likely reused).
- **LFU (Least Frequently Used)** — evict the least-often-accessed; better for stable popularity, worse
  for shifting trends; more bookkeeping.
- **FIFO** — evict oldest-inserted regardless of use; simple, usually worse than LRU.
- **TTL-based** — entries expire by time; often combined with LRU.

The crucial mindset: **eviction means a cache can drop anything at any time, so it can never be the
source of truth.** Your system must remain correct when a cache entry vanishes (it just becomes a
miss → refetch). If losing a cache value would *corrupt* state, that data doesn't belong only in a
cache — it belongs in the database. (This is also why caches are "basically available" and why losing
the whole cache should degrade performance, not correctness — until the resulting load melts the
database, the failure mode [Ch 25](ch25-distributed-caching.md) covers.)

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | The DB buffer pool and a CDN for static assets may be all you need. Maybe a small in-process cache for a hot computation. Don't over-cache. | A read path gets slow / the DB gets busy as traffic grows; per-instance caches go stale once you add a 2nd box. |
| 🟡 **Growth** | 100s–1,000s req/s | Add a **distributed cache (Redis)** in front of hot DB reads; push static + cacheable responses to the **CDN**; track hit ratio; set deliberate TTLs. This is the single biggest early scaling win. | Cache invalidation correctness; stampedes when popular keys expire; the cache becomes critical. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Multi-tier caching (local + distributed + CDN); high hit ratios via right-sizing and key design; stampede protection and hot-key handling ([Ch 25](ch25-distributed-caching.md)); cache cluster scaled and made HA. | Hot keys, cache-node failures, consistency across tiers, the "cache is now load-bearing" risk. |
| 🔴 **Hyperscale** | global, millions QPS | Caching is pervasive and engineered at every layer; the DB sees a tiny fraction of reads; regional cache fleets; the system *cannot run* without caches (capacity is sized assuming them). | Cache failures become availability events (a cold cache can melt the DB); cache cost and consistency dominate. |

## 6. Trade-offs & decision guide

- **Speed/load-reduction vs staleness.** Every cache trades freshness for speed. The core question for
  any data is *how stale can it be, for how long?* — set the TTL/strategy from the answer, per dataset.
- **Local vs distributed.** Local = fastest but per-instance and inconsistent; distributed = consistent
  and large but a network hop and another system. Use distributed for shared/consistent data; add a
  thin local tier only for the hottest keys (bounded by short TTLs).
- **Hit ratio vs memory cost.** A bigger cache holds more of the working set (higher hit ratio) but
  costs more RAM. The 80/20 rule means a modest cache often captures most traffic — measure where the
  hit-ratio curve flattens.
- **Cache close to user vs close to data.** Caching at the edge/browser gives the biggest latency win
  and offload but only for cacheable (often static/public) responses; app/DB caches handle dynamic and
  private data. Push outward what you can; cache inward what you can't.
- **More caching vs correctness/complexity.** Each cache layer adds a staleness window and an
  invalidation burden. Don't cache data that must be perfectly fresh, and don't add layers you can't
  reason about ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).

**Decision guide:**
1. Is the data read-heavy, expensive to produce, reused, and staleness-tolerant? → **cache it.**
2. Public/static or cacheable response? → cache at the **CDN/browser** (closest to user) first.
3. Dynamic/shared app data? → **distributed cache (Redis)**; add a **local tier** only for the hottest
   keys.
4. Pick a **TTL** from "how wrong, for how long?"; immutable data → version it and cache ~forever.
5. **Measure hit ratio** — a low-hit cache is overhead; remove or fix it.

## 7. Failure modes & war stories

- **The low-hit-ratio cache that hurt.** A team cached per-user, rarely-reused data; the hit ratio sat
  near 5%, so almost every request paid the cache lookup *and* the DB query — *slower* than no cache.
  A cache only helps with a high hit ratio; they removed it and got faster. Always measure.
- **The stale local cache.** Config/feature flags were cached in each app instance's memory; an admin
  toggled a flag and it took effect on one server while others served the old value for the TTL —
  irreproducible "works on some requests" bugs ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
  Shared cache + invalidation, or very short TTLs, fixes it.
- **Caching data that needed to be fresh.** A balance/inventory value was cached with a 5-minute TTL;
  users saw stale balances and oversold inventory. Some data must not be cached (or only with explicit
  per-write invalidation) — decide consciously.
- **The cache as accidental source of truth.** A team stored data *only* in the cache (no DB write);
  an eviction/restart silently lost it. A cache can drop anything anytime — it can never be the system
  of record.
- **Working set didn't fit.** The cache was sized far smaller than the hot set, so LRU churned
  constantly (evicting items about to be reused) and the hit ratio stayed low despite a "cache being
  there." Sizing the cache to actually hold the working set was the fix.
- **Cache fragmentation.** Including volatile query params / per-session keys in cache keys for *shared*
  data created a unique entry per request, dropping hit ratio to near zero
  ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)). Normalize keys to maximize reuse.

## 8. Summary & cheat sheet

- **Caching is the highest-leverage performance technique** — it keeps the answer somewhere fast
  (memory) instead of refetching from somewhere slow (DB/API/compute), routinely **10×–1000× faster**
  and cutting load on your scarcest resource by the hit ratio.
- It works because of the **latency gap** + **locality** (the **80/20** rule): a small cache of the
  **working set** intercepts most reads.
- Caches form a **hierarchy** (CPU → OS/buffer pool → DB → app → reverse proxy → CDN → browser);
  **cache as close to the user as you can** — each outer layer offloads the inner ones.
- **Local** caches are fastest but per-instance/inconsistent; **distributed** caches (Redis) are
  consistent and large but a network hop + another system. Common pattern: small local tier + shared
  distributed tier.
- **Hit ratio is the metric** — and it's **nonlinear** (90%→95% halves DB load). A **low-hit cache is
  pure overhead** (a miss is slower than no cache). Measure it.
- Cache data that's **read-heavy, expensive, reused, and staleness-tolerant**; pick **TTL** from "how
  wrong, for how long?"; **immutable → version + cache ~forever.**
- A cache is a **bounded store with eviction (LRU/LFU/TTL)** — it can drop anything anytime, so it can
  **never be the source of truth.**

### Quick card

```
why: latency gap (cache hit ≈ 100× faster than DB) + locality/80-20 → small cache catches most reads
hierarchy: CPU → OS/buffer pool → DB cache → APP (local+distributed) → reverse proxy → CDN → browser. Cache CLOSE to the user.
local = ns, per-instance, INCONSISTENT | distributed (Redis) = ~0.5ms, shared/consistent, another system
hit ratio rules: 90%→95% HALVES DB load (nonlinear). a miss is SLOWER than no cache → low-hit cache = overhead. MEASURE.
cache if: read-heavy + expensive + reused + stale-tolerant. TTL = "how wrong, for how long?". immutable → version + ~∞ TTL.
eviction: LRU (default) / LFU / TTL. a cache can drop anything anytime → NEVER the source of truth.
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — caching in the broader read-path context.
- *Caching at Reddit / Instagram / Facebook* engineering blogs — real hit-ratio and working-set numbers
  at scale (and the [case studies](../../case-studies/README.md)).
- "A Survey of Web Cache Replacement Strategies" — eviction policies compared.
- Redis and Memcached documentation — the canonical distributed caches ([Ch 25](ch25-distributed-caching.md)).
- [Appendix A](../../appendices/a-numbers-to-know.md) — the latency hierarchy these gains come from;
  [Appendix C](../../appendices/c-performance-and-cost.md) — caching as cost reduction.
- Next: [Ch 24 — Cache Strategies, Invalidation & Coherence](ch24-cache-strategies.md), the hard part:
  how and when to update/invalidate caches.

---
_Part: V - Caching | Prev: [Ch 22 — Data Modeling for Scale](../04-data-foundations/ch22-data-modeling-for-scale.md) | Next: [Ch 24 — Cache Strategies, Invalidation & Coherence](ch24-cache-strategies.md) | [Index](../../README.md)_
