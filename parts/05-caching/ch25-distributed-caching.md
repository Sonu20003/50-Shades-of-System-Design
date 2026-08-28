---
type: chapter
chapter: 25
part: "V - Caching"
title: "Distributed Caching: Redis, Stampedes & Hot Keys"
slug: distributed-caching
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [caching-fundamentals, cache-strategies, consistent-hashing]
---

# Chapter 25 - Distributed Caching: Redis, Stampedes & Hot Keys

> **The one-line promise:** After this chapter you'll understand how a shared cache like Redis scales
> across nodes, the three classic cache-failure pathologies (stampede, penetration, avalanche) and how
> to defend against them, how to tame hot keys, and why a "cache" can become the most dangerous single
> point of failure in your system.

---

## 1. Why this matters

A distributed cache is the workhorse of every read-heavy system at scale — and the place where caching
stops being a free win and starts being a system you must engineer. Once your cache is shared across a
fleet ([Ch 23](ch23-caching-fundamentals.md)) and load-bearing (your database capacity is sized
*assuming* the cache absorbs most reads), the cache's failures become *your system's* failures. The
nightmare scenario: a popular cached key expires, ten thousand simultaneous requests all miss, and they
all stampede the database at once — which was provisioned for 5% of that load — and the database falls
over, which makes every cache fill fail, which keeps the database overloaded. A cache, the thing you
added to *protect* the database, just *killed* it.

This is the dark side of "the cache is load-bearing." It shows up as three named pathologies —
**stampede**, **penetration**, **avalanche** — plus the **hot key** problem where one popular key
overwhelms a single cache node. These aren't exotic; they're the failure modes behind a large fraction
of "everything was fine, then the site fell over at peak" incidents. This chapter is the operational
reality of distributed caching: how Redis scales, how these pathologies happen, and the concrete
defenses (single-flight, jittered TTLs, bloom filters, key splitting) that keep a load-bearing cache
from becoming a load-bearing *liability*.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Describe **Redis vs Memcached** and how a distributed cache **scales** (sharding via consistent hashing, replication).
- [ ] Diagnose and prevent the **cache stampede** (thundering herd / dogpile) with single-flight, locks, and jittered TTLs.
- [ ] Defend against **cache penetration** (misses for nonexistent keys) with negative caching and bloom filters.
- [ ] Defend against **cache avalanche** (mass simultaneous expiry / cache-down) with TTL jitter and graceful degradation.
- [ ] Tame **hot keys** (one key, disproportionate traffic) via local caching, replication, and key splitting.
- [ ] Treat the cache as **load-bearing** infrastructure — plan for its failure so it degrades, not collapses.

## 3. Core concepts

- **Distributed cache** — a shared, networked cache service (Redis, Memcached) used by all app
  instances ([Ch 23](ch23-caching-fundamentals.md)).
- **Redis** — an in-memory data-structure store (strings, hashes, lists, sets, sorted sets, streams,
  pub/sub) with optional persistence, replication, and clustering. More than a cache.
- **Memcached** — a simpler, multi-threaded, pure key-value cache; no persistence or rich types.
- **Sharding / clustering** — partitioning the keyspace across cache nodes, usually via **consistent
  hashing** ([Ch 28](../06-scaling-data/ch28-consistent-hashing.md)) so adding/removing a node moves
  minimal data.
- **Cache stampede (dogpile / thundering herd)** — many concurrent requests miss the same key at once
  and all hit the source simultaneously.
- **Cache penetration** — requests for keys that **don't exist** in the cache *or* the DB, so every one
  falls through to the DB (often malicious).
- **Cache avalanche** — a large number of keys expire (or the cache goes down) at the same time, dumping
  massive load on the source.
- **Hot key** — a single key so popular it overwhelms the one cache node/shard that holds it.
- **Single-flight / request coalescing** — ensuring only *one* request recomputes a missing value while
  others wait for its result.

## 4. Deep dive

### 4.1 Redis vs Memcached, and how the cache scales

**Memcached** is a lean, multithreaded, pure KV cache — fast, simple, great for "cache opaque blobs by
key," scales by sharding across nodes. **Redis** is richer: data structures (hashes, sorted sets for
leaderboards, sets, streams), pub/sub (cache invalidation broadcasts, [Ch 24](ch24-cache-strategies.md)),
Lua scripting (atomic multi-step ops), optional persistence, replication, and clustering. Redis is the
de facto default because that versatility solves many problems beyond caching (rate limiting
[Ch 42](../09-resilience/ch42-rate-limiting.md), sessions [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md),
queues, leaderboards). Pick Memcached for pure, simple, multithreaded caching; Redis for ~everything
else.

**Scaling a distributed cache** has two axes:
- **Sharding (more capacity/throughput):** partition the keyspace across nodes. Use **consistent
  hashing** ([Ch 28](../06-scaling-data/ch28-consistent-hashing.md)) so adding/removing a node
  reshuffles only ~1/N of keys instead of remapping everything (a naive `hash % N` remaps almost
  *all* keys when N changes — a self-inflicted avalanche). Redis Cluster does this with hash slots.
- **Replication (HA + read scaling):** replicas of each shard provide failover and extra read capacity.

```mermaid
flowchart TB
    A[App fleet] --> R{consistent hashing<br/>key → shard}
    R --> S1["Shard 1 (primary)"] --> S1r[replica]
    R --> S2["Shard 2 (primary)"] --> S2r[replica]
    R --> S3["Shard 3 (primary)"] --> S3r[replica]
```

### 4.2 Cache stampede (the dogpile) — and single-flight

The classic killer. A hot key expires; in the moment before *anyone* refills it, thousands of
concurrent requests all miss and all hit the database to recompute the *same* value:

```
key expires →  ┌ req1 miss → DB query ┐
               ├ req2 miss → DB query ┤  all at once → DB overwhelmed
               ├ req3 miss → DB query ┤  (it was sized for ~5% of this!)
               └ ...10,000 misses... ┘
```

Defenses (combine them):
- **Single-flight / request coalescing:** let only **one** request recompute the value; everyone else
  *waits* for that one result. Implemented with a **mutex/lock per key** (a Redis `SETNX` lease — the
  "leases" in Facebook's memcache paper, [Ch 24](ch24-cache-strategies.md)) or an in-process
  single-flight group. The single most effective defense.
- **TTL jitter:** never give many keys the *exact* same TTL; add randomness (`ttl ± rand`) so they
  don't all expire in the same instant (this also prevents avalanche, §4.4).
- **Refresh-ahead / early recomputation:** refresh popular keys *before* they expire (probabilistically,
  e.g. XFetch, or proactively for known-hot keys) so users never hit the miss
  ([Ch 24](ch24-cache-strategies.md)).
- **`stale-while-revalidate`:** serve the stale value while one request refreshes in the background —
  no request ever waits on the DB for a hot key.

### 4.3 Cache penetration — misses for things that don't exist

If requests ask for keys that exist in **neither** the cache nor the DB, the cache can't help — every
request "penetrates" straight to the database. This is often an **attack** (an adversary requests
random nonexistent IDs to bypass your cache and hammer the DB), or just buggy clients. Defenses:
- **Negative caching:** cache the "not found" result (with a *short* TTL) so repeated misses for the
  same missing key are absorbed ([Ch 24](ch24-cache-strategies.md)). Keep the TTL short so a
  later-created key isn't masked.
- **Bloom filter:** keep a compact probabilistic set of all *existing* keys in front of the cache; if
  the filter says "definitely not present," reject the request without touching cache *or* DB. A bloom
  filter never false-negatives, so it's safe to short-circuit on "definitely absent"
  ([Ch 16](../04-data-foundations/ch16-storage-engines.md) used these for LSM reads).
- **Input validation / rate limiting:** reject obviously-invalid keys at the edge
  ([Ch 42](../09-resilience/ch42-rate-limiting.md)).

### 4.4 Cache avalanche — mass expiry or cache-down

Two flavors, same effect — a sudden flood to the database:
- **Mass simultaneous expiry:** many keys were set with the *same* TTL (e.g. a nightly bulk warm), so
  they all expire together and unleash a stampede across *many* keys at once. Fix: **TTL jitter** (the
  same defense as stampede, applied broadly) so expirations spread out.
- **Cache goes down:** the cache node/cluster fails or restarts cold, so **100%** of reads miss and hit
  a database sized for ~5%. This is the scenario where the cache's failure takes down the database.
  Defenses:
  - **Don't let the cache be a hard dependency that cascades:** wrap DB access behind the cache miss
    with a **circuit breaker** and **request coalescing** so a cold cache doesn't translate into
    unbounded DB load ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
  - **Graceful degradation / load shedding:** if the DB is saturated, shed or queue requests rather than
    pile on ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)).
  - **Cache HA:** replicas + failover so the cache rarely goes fully cold; **warm** a new cache before
    sending it full traffic.
  - **Multi-tier:** a local cache tier ([Ch 23](ch23-caching-fundamentals.md)) absorbs some load even if
    the distributed cache blips.

### 4.5 Hot keys — one key, all the traffic

Sharding distributes *different* keys across nodes, but a **single** super-popular key (a celebrity's
profile, a viral post, a global config, a flash-sale item) lives on **one** shard — and that shard gets
hammered while others idle ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)'s hot-key /
celebrity problem, now in the cache tier). Consistent hashing doesn't help: it's one key, one node.
Defenses:
- **Local (in-process) caching of the hot key:** each app instance caches the few hottest keys locally
  (microsecond reads, no shard hit), with a short TTL or pub/sub invalidation
  ([Ch 24](ch24-cache-strategies.md)). The most common fix — turns N requests/instance into 1.
- **Replicate the hot key:** keep copies on multiple nodes and read from a random replica to spread
  load.
- **Key splitting:** for a hot **counter/aggregate**, split into N sub-keys (`likes:post42:shard{0..N}`)
  written to randomly and summed on read — spreads writes across shards
  ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- **Detection:** you can't fix a hot key you can't see — monitor per-key/per-shard traffic to find them
  ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

### 4.6 The cache as a load-bearing SPOF

The meta-lesson tying it all together: once your capacity planning assumes the cache absorbs most
reads, **the cache is critical infrastructure, and its failure is an availability event**, not just a
slowdown. Design accordingly:
- **Make it HA** (replication, failover, clustering) and **warm** new nodes before full traffic.
- **Bound the blast radius of a miss storm** (single-flight, circuit breakers, load shedding) so a cold
  cache degrades gracefully instead of melting the DB.
- **Keep the DB survivable without the cache where feasible** (some headroom, read replicas), or
  explicitly accept that a full cache loss means degraded mode.
- **Never store the only copy of data in the cache** ([Ch 23](ch23-caching-fundamentals.md)) — it can
  evict or vanish.

This is exactly [Chapter 2](../01-foundations/ch02-requirements-and-slos.md)'s lesson: a component in
the critical path needs its own redundancy *and* the system must tolerate its failure.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | A single Redis (managed) for caching/sessions. No sharding, no stampede worries yet. Just set TTLs. | The cache becomes a SPOF; a popular key expiry briefly hits the DB harder than expected. |
| 🟡 **Growth** | 100s–1,000s req/s | Redis with a replica (HA); add **TTL jitter** and **single-flight** for hot keys; **negative caching** for missing keys. The cache starts being load-bearing. | First real stampede/avalanche at peak; a hot key saturates one node; cache restart causes a cold-start spike. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Sharded Redis Cluster** (consistent hashing) + replicas; local cache tier for hot keys; bloom filters against penetration; circuit breakers + load shedding so a cold cache can't melt the DB; per-key traffic monitoring. | Hot keys at celebrity scale; cross-AZ cache traffic/cost; coherence across tiers; cache failure = availability risk. |
| 🔴 **Hyperscale** | global, millions QPS | Regional cache fleets; key splitting + replication for hot keys; warmed failover; the DB is sized assuming the cache — so cache resilience is engineered as carefully as the DB. Caching is the system. | A cache-tier failure is a major incident; global coherence and cost dominate; defenses are continuous and automated. |

## 6. Trade-offs & decision guide

- **Redis vs Memcached.** Redis = rich types, persistence, pub/sub, clustering, the versatile default;
  Memcached = simpler, multithreaded, pure cache. Choose Memcached for plain high-throughput KV caching;
  Redis for anything richer (which is most teams).
- **Single-flight latency vs DB protection.** Coalescing makes the waiting requests a bit slower (they
  wait for the one recompute) but saves the database from a stampede. Almost always worth it for hot
  keys; the alternative is an outage.
- **TTL jitter: predictability vs safety.** Exact TTLs are tidy but synchronize expirations into
  avalanches; jitter spreads load at the cost of slightly variable freshness. Always jitter at scale.
- **Local hot-key cache vs coherence.** A local tier crushes hot-key load but reintroduces per-instance
  staleness ([Ch 24](ch24-cache-strategies.md)); bound it with short TTLs/pub-sub. Worth it for the few
  hottest keys.
- **Cache as dependency vs DB survivability.** Sizing the DB assuming the cache is cheaper but makes the
  cache critical; keeping DB headroom to survive a cold cache costs money but buys resilience. Decide
  consciously, and *always* bound the miss-storm blast radius.

**Decision guide:**
1. Shared cache at scale? → **Redis Cluster** (consistent hashing) **+ replicas**; jitter all TTLs.
2. Hot keys expiring under load? → **single-flight** + **refresh-ahead / `stale-while-revalidate`.**
3. Misses for nonexistent keys (or an attack)? → **negative caching + bloom filter + rate limiting.**
4. One super-popular key? → **local caching** + **replication** + (for counters) **key splitting**;
   monitor per-key traffic.
5. **Always:** make the cache HA, **warm** before full traffic, and put a **circuit breaker + load
   shedding** between a cold cache and the DB so failure degrades, not collapses.

## 7. Failure modes & war stories

- **The stampede that took down the DB.** A single very hot key (a homepage payload) expired at peak;
  tens of thousands of concurrent requests all missed and hit the database simultaneously; the DB —
  provisioned for ~5% of that — collapsed, and because fills now failed, it *stayed* collapsed. A
  per-key single-flight lease (one recompute, others wait) plus `stale-while-revalidate` would have
  turned 10,000 DB hits into one. The textbook cache stampede.
- **The avalanche from a tidy nightly warm.** A job pre-warmed millions of keys at 2 a.m. with the
  *same* 24-hour TTL; the next night at 2 a.m. they all expired in the same second and avalanched the
  DB. **TTL jitter** spread the expirations and fixed it.
- **The cold-cache cascade.** A Redis cluster failover left a cold cache; 100% of reads missed and hit
  a DB sized for 5%, taking it down — the cache's failure became the database's failure. Warming the
  new nodes before routing full traffic, plus a circuit breaker and load shedding, contained it.
- **Penetration attack.** An attacker requested millions of random nonexistent product IDs; each missed
  cache *and* DB, hammering the database directly. A bloom filter of existing IDs + negative caching +
  edge rate limiting shut it down.
- **The celebrity hot key.** A single viral post's cache entry lived on one shard, which saturated while
  the rest of the cluster idled; consistent hashing couldn't help (one key, one node). Local per-instance
  caching of the hottest keys (and replicating them) spread the load.
- **`hash % N` reshard avalanche.** A team scaled the cache by adding nodes with naive modulo
  hashing; almost every key remapped to a different node at once, so the whole cache effectively went
  cold and the DB got slammed. Consistent hashing
  ([Ch 28](../06-scaling-data/ch28-consistent-hashing.md)) moves only ~1/N of keys — use it.
- **Cache as the only store.** Session/cart data lived only in Redis with no durable backing; a cache
  restart logged everyone out / emptied carts ([Ch 23](ch23-caching-fundamentals.md)). A cache is not a
  database.

## 8. Summary & cheat sheet

- A distributed cache (**Redis** — versatile default; **Memcached** — simple KV) scales by **sharding
  via consistent hashing** (so resharding moves only ~1/N of keys — never `hash % N`) and **replication**
  (HA + read scaling).
- **Three pathologies** to defend against:
  - **Stampede (dogpile):** many concurrent misses on one hot key → **single-flight/lease** (one
    recompute, others wait) + **TTL jitter** + **refresh-ahead / `stale-while-revalidate`.**
  - **Penetration:** misses for nonexistent keys (often an attack) → **negative caching** + **bloom
    filter** + rate limiting.
  - **Avalanche:** mass simultaneous expiry or cache-down → **TTL jitter** + **circuit breaker / load
    shedding** + **cache HA + warm failover.**
- **Hot keys** (one key, all the traffic — the celebrity problem) defeat sharding (one key, one node) →
  **local caching** + **replication** + (for counters) **key splitting**; you must **monitor per-key
  traffic** to find them.
- Once capacity assumes the cache, **the cache is load-bearing critical infrastructure** — its failure
  is an **availability event.** Make it HA, **warm** before full traffic, **bound the miss-storm blast
  radius**, and **never store the only copy** there. A cache should **degrade, not collapse.**

### Quick card

```
scale: shard via CONSISTENT HASHING (never hash%N → reshard avalanche) + replicas. Redis=rich default, Memcached=simple KV.
STAMPEDE (hot key expires → mass miss): single-flight/lease (1 recompute) + TTL JITTER + refresh-ahead / stale-while-revalidate
PENETRATION (missing keys / attack): negative caching (short TTL) + BLOOM FILTER + rate limit
AVALANCHE (mass expiry / cache down): TTL JITTER + circuit breaker + load shed + HA + WARM failover
HOT KEY (1 key, 1 node): local cache the hottest keys + replicate + split counters; MONITOR per-key
cache is LOAD-BEARING → its failure = availability event. degrade, don't collapse. never the only copy.
```

## 9. Further reading

- Facebook, *"Scaling Memcache at Facebook"* (NSDI 2013) — leases (single-flight), stampede control, and
  the cache-as-load-bearing reality at massive scale. The essential paper for this chapter.
- Redis documentation — Redis Cluster (hash slots), replication, persistence, and `SETNX`-based locks.
- "XFetch" / probabilistic early recomputation paper (Vattani et al.) — optimal stampede-avoiding cache
  refresh.
- Cloudflare / Reddit / Instagram engineering posts on cache stampedes and hot keys at scale.
- Bloom filter references (and [Ch 16](../04-data-foundations/ch16-storage-engines.md)) — the structure
  behind penetration defense.
- Next: Part VI ([Ch 26 — Replication](../06-scaling-data/ch26-replication.md)) — scaling the data tier
  itself, beyond caching.

---
_Part: V - Caching | Prev: [Ch 24 — Cache Strategies, Invalidation & Coherence](ch24-cache-strategies.md) | Next: [Ch 26 — Replication](../06-scaling-data/ch26-replication.md) | [Index](../../README.md)_
