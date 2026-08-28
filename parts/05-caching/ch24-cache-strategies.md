---
type: chapter
chapter: 24
part: "V - Caching"
title: "Cache Strategies, Invalidation & Coherence"
slug: cache-strategies
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [caching-fundamentals]
---

# Chapter 24 - Cache Strategies, Invalidation & Coherence

> **The one-line promise:** After this chapter you'll know the canonical caching patterns
> (cache-aside, read-through, write-through, write-back, write-around), how to keep cache and database
> from drifting apart, and why "cache invalidation" earns its reputation as one of the two hard
> problems in computer science.

---

## 1. Why this matters

[Chapter 23](ch23-caching-fundamentals.md) sold you on caching's leverage. Now the catch:
**the moment you keep a copy of data, you own the problem of keeping that copy correct.** When the
source of truth changes, every cached copy is suddenly wrong, and the bugs that follow are the worst
kind — intermittent, user-specific, impossible to reproduce ("it shows the old price… sometimes"). A
user updates their profile picture and still sees the old one; a price changes but checkout uses the
cached amount; an item sells out but the cache still says "in stock." Each is a *cache coherence*
failure, and each was created by a caching decision made without thinking through invalidation.

There's a deeper reason this is hard. A cache and a database are **two separate systems**, and keeping
two systems in sync without a transaction spanning both is a genuine distributed-systems problem (the
dual-write problem from [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), revisited at
[Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). Writes can fail between the two; concurrent
operations can interleave to leave the cache holding a stale value *forever*. The patterns in this
chapter are the industry's hard-won answers — and the honest conclusion is that there's no perfect one,
only a set of trade-offs you choose deliberately. Phil Karlton's joke — "there are only two hard things
in computer science: cache invalidation and naming things" — is funny because it's true.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Compare the **read** patterns: **cache-aside (lazy)** vs **read-through**.
- [ ] Compare the **write** patterns: **write-through**, **write-back (write-behind)**, **write-around**.
- [ ] Choose an invalidation approach: **TTL expiry**, **explicit invalidation/delete**, **write-through update**, **versioning**.
- [ ] Explain the **stale-cache race** (the classic concurrent read-fill vs write ordering bug) and how to avoid it.
- [ ] Reason about **cache coherence** across multiple cache tiers/instances.
- [ ] Pick a strategy from the data's read/write profile and freshness requirement.

## 3. Core concepts

- **Source of truth** — the authoritative store (usually the database); the cache holds *copies*.
- **Cache-aside (lazy loading)** — the *application* manages the cache: on read, check cache, on miss
  load from DB and populate cache. The most common pattern.
- **Read-through** — the *cache* (or a library) sits in front of the DB and loads misses itself; the
  app just asks the cache.
- **Write-through** — writes go to the cache *and* the DB synchronously (cache always fresh).
- **Write-back (write-behind)** — writes go to the cache immediately and to the DB *asynchronously*
  later (fast writes, risk of loss).
- **Write-around** — writes go straight to the DB, bypassing the cache (cache filled only on read).
- **Invalidation** — marking/removing a cached entry that's no longer valid so it's refetched.
- **Cache coherence** — keeping multiple caches (tiers/instances) consistent with each other and the
  source.
- **Stale-set / dual-write race** — a concurrency bug where a slow read populates the cache with an old
  value *after* a write updated it, leaving the cache stale indefinitely.
- **Negative caching** — caching the fact that something *doesn't exist* (to avoid repeated misses).

## 4. Deep dive

### 4.1 Read patterns: cache-aside vs read-through

**Cache-aside (lazy loading)** — the workhorse. The application orchestrates:

```
read(key):
  v = cache.get(key)
  if v is not None: return v          # HIT
  v = db.get(key)                     # MISS → load from source of truth
  cache.set(key, v, ttl)             # populate for next time
  return v
```

- ✅ Simple, explicit, and **only caches what's actually read** (the working set fills naturally).
- ✅ Cache failure is survivable — a down cache just means every read is a miss (slower, not broken).
- ❌ **First request per key is always a miss** (cold-start latency).
- ❌ App code repeats the pattern everywhere (easy to get subtly wrong → the races below).
- ❌ Risk of staleness — you must invalidate on writes (§4.3).

**Read-through** — the cache layer (or a caching library/provider) owns loading: the app calls
`cache.get(key)`, and on a miss the *cache* fetches from the DB and stores it.

- ✅ App code is simpler (just talk to the cache); loading logic is centralized/reusable.
- ✅ Same lazy-fill benefit (only reads populate).
- ❌ Needs a cache that supports it (a provider/library), and couples the cache to the data source.
- ❌ Still cold on first read; still needs an invalidation story.

In practice **cache-aside dominates** because it's flexible and explicit; read-through shows up via
caching libraries and some managed caches. Both are *lazy* — they fill on read.

### 4.2 Write patterns: through, back, around

How writes interact with the cache determines freshness and durability:

```mermaid
flowchart LR
    subgraph WT["Write-through"]
      A1[App] -->|write| C1[Cache] -->|sync write| D1[(DB)]
    end
    subgraph WB["Write-back"]
      A2[App] -->|write| C2[Cache] -.->|async flush later| D2[(DB)]
    end
    subgraph WA["Write-around"]
      A3[App] -->|write| D3[(DB)]
      A3 -. read fills .-> C3[Cache]
    end
```

| Pattern | Write goes to | Cache freshness | Risk / cost | Good for |
|---------|---------------|-----------------|-------------|----------|
| **Write-through** | cache **and** DB, synchronously | always fresh | extra write latency; caches data that may never be read | read-heavy data read soon after write |
| **Write-back (write-behind)** | cache now, DB **async** later | fresh in cache | **data loss if cache dies before flush**; complex | write-heavy, loss-tolerant, max write throughput |
| **Write-around** | DB only (cache bypassed) | cache may be stale until refill/TTL | write-then-immediate-read is a miss | write-heavy data rarely read soon |

- **Write-through** keeps the cache correct on every write but pays latency on writes and pollutes the
  cache with data nobody reads. Often paired with cache-aside reads.
- **Write-back** is the fastest for writes (and can coalesce many writes into one DB write — great for
  counters), but the cache is now holding un-persisted data, so a crash loses it. Use only where loss
  of recent writes is acceptable, or with a durable cache.
- **Write-around** avoids caching write-only data, but creates the classic "I just wrote it and the
  read returned stale/missing" gotcha for read-after-write.

### 4.3 Invalidation: the actual hard problem

When the source changes, the cached copy must be dealt with. Four approaches, roughly increasing in
freshness and effort:

1. **TTL expiry (passive).** Let entries expire after a TTL; staleness is bounded by the TTL. Dead
   simple, no write-path coordination — the default. Cost: data is stale for up to the TTL, and *every*
   key expiry is a potential miss/stampede ([Ch 25](ch25-distributed-caching.md)).
2. **Explicit invalidation (delete-on-write).** On a write, **delete** the key from the cache; the next
   read misses and refills with fresh data. Simple and popular. The subtlety: **delete, don't update** —
   deleting is idempotent and race-tolerant; updating the cache directly invites the stale-set race
   (§4.4).
3. **Write-through update.** On a write, update the cache value in lockstep with the DB (§4.2) so it's
   never stale. Keeps freshness but couples writes to the cache and risks the same races if not done
   carefully.
4. **Versioning / key-naming.** Bake a version into the key (`user:42:v7`, or a content hash) so a
   change produces a *new key* and old entries are simply never read again (and age out). The cleanest
   approach where it applies — it's how CDN cache-busting works
   ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

> **The pragmatic default for app caches:** **cache-aside reads + delete-on-write invalidation + a
> safety-net TTL.** You delete keys on writes for prompt freshness, and the TTL catches anything you
> missed (a write path that forgot to invalidate, an external change). Belt and suspenders.

### 4.4 The stale-set race (the bug everyone hits)

Here's the concurrency trap that leaves a cache stale *forever*, even with invalidation. Two
operations interleave:

```
Time →
T1 (read):  cache miss → reads DB (value = OLD) .................. [slow]
T2 (write): updates DB to NEW, deletes/invalidates cache key
T1 (read):  ...now writes its stale OLD value into the cache  ← cache is now permanently stale!
```

The reader fetched OLD before the write, but *set* the cache after the write's invalidation — so the
cache holds OLD until its TTL expires (which is why a safety-net TTL matters). Mitigations:
- **Delete on write, don't write-update** — reduces the window but doesn't fully close it.
- **Short safety TTL** — bounds how long the stale value can persist.
- **Versioned keys** — a write changes the key, so a late set writes a key nobody reads.
- **Read-modify-write under a lock / single-flight** ([Ch 25](ch25-distributed-caching.md)) — serialize
  fill vs invalidate for hot keys.
- **CDC/log-driven cache updates** — drive invalidation off the DB's change log so ordering follows the
  DB's ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)); the most robust at scale.

The lesson: **cache + DB is two systems without a shared transaction**, so perfect coherence is
impossible without extra machinery. You choose a strategy that makes staleness *rare and bounded*, not
zero — and you accept a TTL as the backstop.

### 4.5 Coherence across tiers and instances

With multiple cache layers ([Ch 23](ch23-caching-fundamentals.md)) — local per-instance + distributed +
CDN — invalidation must reach *all* of them, or one tier serves stale data:
- **Local (in-process) caches** are the hardest: deleting a key in Redis doesn't touch the copy in each
  app instance's memory. Options: very short local TTLs, a **pub/sub invalidation message** (Redis
  keyspace notifications / a broadcast on a channel) telling instances to drop a key, or simply not
  caching mutable data locally.
- **Distributed cache** is the easy tier — one logical copy, delete once.
- **CDN/browser** need their own invalidation (purge / versioned URLs,
  [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

> Each cache layer you add multiplies the invalidation surface. That's the hidden tax of multi-tier
> caching — weigh it against the latency win ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).

### 4.6 Negative caching and other refinements

- **Negative caching:** cache "this key doesn't exist" (with a short TTL) to stop repeated misses from
  hammering the DB — important against the **cache-penetration** attack where requests for nonexistent
  keys bypass the cache entirely ([Ch 25](ch25-distributed-caching.md)). Watch the TTL so a
  later-created key isn't masked.
- **Refresh-ahead:** proactively refresh popular entries *before* they expire, so users never hit the
  miss (avoids latency spikes and stampedes for hot keys).
- **`stale-while-revalidate`:** serve the stale value instantly while refreshing in the background — a
  great freshness/latency compromise for tolerant data (native in HTTP caching,
  [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Cache-aside with a TTL is plenty; staleness up to the TTL is fine. Don't build elaborate invalidation. | First "it shows the old value" bug when a write isn't reflected promptly. |
| 🟡 **Growth** | 100s–1,000s req/s | **Cache-aside + delete-on-write + safety TTL.** Pick write pattern per data (write-through for read-soon data, write-around for write-only). Watch for the stale-set race. | The stale-set race; local caches drifting; popular-key expiry stampedes. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Versioned keys for clean invalidation; pub/sub to invalidate local tiers; refresh-ahead / `stale-while-revalidate` for hot keys; consider **CDC-driven** invalidation for correctness ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). | Coherence across many tiers/regions; ordering of invalidations; stampede & hot-key control ([Ch 25](ch25-distributed-caching.md)). |
| 🔴 **Hyperscale** | global, millions QPS | Invalidation is event/log-driven and global; multi-region cache coherence; near-perfect hit ratios with refresh-ahead; caching is co-designed with the data model and change-capture pipeline. | Global cache coherence vs latency; invalidation storms; the cache is load-bearing (its failure is an availability event). |

## 6. Trade-offs & decision guide

- **Freshness vs simplicity/latency.** TTL-only is simplest but stale up to the TTL; delete-on-write is
  fresher but adds write-path coordination and the stale-set race; write-through is freshest but slows
  writes and pollutes the cache. **Default to cache-aside + delete-on-write + safety TTL**, and tighten
  only where staleness genuinely hurts.
- **Write-through vs write-back vs write-around.** Through = always-fresh cache, slower writes; back =
  fastest writes, risk of loss; around = no write-only pollution, but read-after-write misses. Match to
  the data's read-after-write pattern and loss tolerance.
- **Delete vs update on write.** Deleting is idempotent and race-tolerant (next read refills);
  updating the cache value directly is faster but invites the stale-set race. **Prefer delete** unless
  you have a reason.
- **TTL length: freshness vs miss/stampede rate.** Short TTL = fresher but more misses (and stampede
  risk); long TTL = fewer misses but staler. Use versioned keys to escape the trade-off where possible.
- **More cache tiers vs coherence cost.** Local caches add speed but multiply invalidation surface and
  drift risk. Add them only for the hottest keys, with short TTLs or pub/sub invalidation.

**Decision guide:**
1. **Default:** cache-aside reads + **delete-on-write** invalidation + a **safety-net TTL**.
2. Data read right after it's written? → **write-through** (or update-then-cache carefully). Write-only?
   → **write-around.** Counter-like, loss-tolerant, write-heavy? → **write-back** with care.
3. Cleanly versionable (immutable per version)? → **versioned keys** (best invalidation).
4. Hot keys / stampede risk? → **refresh-ahead** / `stale-while-revalidate` / single-flight
   ([Ch 25](ch25-distributed-caching.md)).
5. Correctness-critical at scale? → drive invalidation from the **DB change log (CDC)**
   ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).

## 7. Failure modes & war stories

- **The forever-stale key (stale-set race).** A high-traffic key was read (loading OLD) concurrently
  with a write (updating to NEW and invalidating); the slow read wrote OLD back *after* the
  invalidation, so the cache served OLD until its TTL — a subtle, hours-long stale-data incident. The
  safety-net TTL bounded it; versioned keys / single-flight closed it. The canonical caching race.
- **Updated the cache instead of deleting it.** A team wrote the new value directly into the cache on
  update; under concurrency, two writers' updates interleaved with reads and left the cache holding a
  value that matched *neither* final state. Switching to delete-on-write (let the next read refill)
  fixed the class of bug.
- **Local cache never got the memo.** Invalidation deleted the key in Redis but each app instance's
  *in-process* cache still held the old value for its TTL, so some servers showed stale data. A pub/sub
  invalidation broadcast (or dropping mutable data from local caches) was required.
- **Write-back lost data.** A write-behind cache buffered writes to flush to the DB asynchronously; the
  cache node crashed before flushing and those "saved" writes vanished. Write-back is only safe for
  loss-tolerant data or with a durable cache.
- **Write-around read-after-write miss.** Writes bypassed the cache straight to the DB; a user wrote a
  value and immediately read it back from a still-empty/stale cache and saw old/missing data. For
  read-after-write data, write-through (or invalidate-on-write) is needed.
- **TTL too long after a correctness change.** A pricing change took effect in the DB but a 24-hour TTL
  meant the cache served the old price for the rest of the day, charging customers wrong. Explicit
  invalidation (delete/purge) is required for correctness-critical changes — TTL alone is too slow.

## 8. Summary & cheat sheet

- **Caching's cost is coherence:** keeping the cached copy correct when the source changes — "cache
  invalidation" is hard because **cache + DB are two systems with no shared transaction.**
- **Read patterns:** **cache-aside (lazy)** — app checks cache, loads+populates on miss (the workhorse,
  flexible, survives cache failure); **read-through** — the cache loads misses itself (simpler app,
  needs support). Both fill *on read* → first request is a miss.
- **Write patterns:** **write-through** (cache+DB sync → always fresh, slower writes), **write-back**
  (cache now, DB async → fast writes, **loss risk**), **write-around** (DB only → no write-only
  pollution, read-after-write miss).
- **Invalidation:** **TTL** (simple, bounded staleness), **delete-on-write** (prompt; **delete, don't
  update** — idempotent, race-tolerant), **write-through update** (fresh, coupled), **versioned keys**
  (cleanest where applicable).
- **Default app-cache recipe:** **cache-aside + delete-on-write + safety-net TTL.**
- Beware the **stale-set race** (slow read sets OLD after a write invalidates) → safety TTL, versioned
  keys, single-flight, or **CDC-driven** invalidation. Watch **multi-tier coherence** (local caches
  need pub/sub or short TTLs). Use **negative caching**, **refresh-ahead**, and `stale-while-revalidate`
  for hot/penetration cases.

### Quick card

```
reads: CACHE-ASIDE (app loads+populates on miss; workhorse) | READ-THROUGH (cache loads miss; simpler app)
writes: WRITE-THROUGH (cache+DB sync, fresh, slow) | WRITE-BACK (cache now, DB async, FAST but loss risk) | WRITE-AROUND (DB only, read-after-write miss)
invalidate: TTL (bounded stale) | DELETE-on-write (delete, NOT update!) | write-through update | VERSIONED KEYS (cleanest)
DEFAULT = cache-aside + delete-on-write + safety TTL
STALE-SET RACE: slow read sets OLD after write invalidates → forever stale → fix: safety TTL · versioned keys · single-flight · CDC-driven
multi-tier: local caches won't see a Redis delete → pub/sub invalidate or short local TTL
cache+DB = 2 systems, no shared txn → aim for rare+bounded staleness, not zero
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — the dual-write/derived-data framing behind cache
  coherence.
- Facebook, *"Scaling Memcache at Facebook"* (NSDI 2013) — the definitive real-world treatment of
  cache-aside, leases (single-flight), and the stale-set race at massive scale. Read this one.
- AWS Caching Best Practices / "Lazy loading vs write-through" docs — the patterns, concisely.
- Redis docs — keyspace notifications (pub/sub invalidation) and TTL semantics.
- Next: [Ch 25 — Distributed Caching: Redis, Stampedes & Hot Keys](ch25-distributed-caching.md), the
  operational reality of running a shared cache at scale.

---
_Part: V - Caching | Prev: [Ch 23 — Caching Fundamentals & the Memory Hierarchy](ch23-caching-fundamentals.md) | Next: [Ch 25 — Distributed Caching: Redis, Stampedes & Hot Keys](ch25-distributed-caching.md) | [Index](../../README.md)_
