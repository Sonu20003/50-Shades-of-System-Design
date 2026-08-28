---
type: chapter
chapter: 12
part: "III - The Edge & The Network"
title: "CDNs & Edge Compute"
slug: cdn-and-edge
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [life-of-a-request, dns-anycast-discovery]
---

# Chapter 12 - CDNs & Edge Compute

> **The one-line promise:** After this chapter you'll understand how a CDN cuts latency and origin
> load by serving content from near the user, how to control caching (TTLs, keys, purging) without
> serving stale data, and when to push actual logic to the edge.

---

## 1. Why this matters

A user in Sydney requests an image from your server in Virginia. Physics ([Ch 4](../01-foundations/ch04-life-of-a-request.md))
sets a floor: that round trip is ~200 ms *before* your server does anything, and every asset on the
page pays it. Multiply by dozens of assets and the page crawls — not because your code is slow, but
because the bytes have too far to travel. No amount of server optimization fixes distance.

A **CDN (Content Delivery Network)** is the answer: a globally distributed fleet of caching servers
that store copies of your content close to users, so the Sydney user is served from a Sydney edge in
~10–20 ms instead of crossing an ocean. The payoff is double: **latency drops** *and* your **origin
load collapses** — a well-cached site can serve 90%+ of requests from the CDN and never touch your
servers. For media-heavy systems (Instagram, YouTube), the CDN isn't an optimization, it's the
*core* of delivery and the thing that keeps the bandwidth bill survivable
([Appendix A](../../appendices/a-numbers-to-know.md): egress is the silent budget-killer). And the
modern twist — **edge compute** — lets you run logic (auth, redirects, personalization, even whole
apps) at those edge locations, pushing not just data but *behavior* close to users. This chapter is
the single biggest latency-and-cost lever in the book.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain what a **CDN** is, how it serves content from the **edge**, and why that helps both latency and origin load.
- [ ] Distinguish **pull** vs **push** CDNs and **static** vs **dynamic** content acceleration.
- [ ] Control caching with **TTL / Cache-Control**, **cache keys**, and **purge/invalidation**.
- [ ] Reason about **cache hit ratio** as the key CDN metric and how to raise it.
- [ ] Describe **edge compute** (CDN functions / workers) and good use cases for it.
- [ ] Avoid CDN pitfalls: stale content, cache poisoning, and caching the un-cacheable.

## 3. Core concepts

- **CDN** — a network of geographically distributed **edge servers** (caches) that deliver content
  from near the user.
- **PoP (Point of Presence) / edge location** — a physical CDN site (often hundreds worldwide),
  reached via **anycast** ([Ch 11](ch11-dns-anycast-discovery.md)).
- **Origin** — your actual server/storage that holds the authoritative content; the CDN fetches from
  it on a miss.
- **Cache hit / miss** — a *hit* is served from the edge (fast, no origin load); a *miss* forces the
  edge to fetch from origin (slow, adds load), then (usually) cache it.
- **Cache hit ratio** — hits / total requests; the headline CDN metric. 95%+ is the goal for static
  content.
- **TTL / `Cache-Control`** — HTTP headers (`Cache-Control: max-age`, `s-maxage`, `no-store`,
  `stale-while-revalidate`, `ETag`) that tell caches how long and how to cache.
- **Cache key** — what the CDN uses to identify a cached object (usually URL + maybe headers/query);
  getting this wrong fragments or pollutes the cache.
- **Purge / invalidation** — explicitly removing/refreshing cached content before its TTL expires.
- **Pull vs push CDN** — *pull*: CDN lazily fetches from origin on first request; *push*: you
  proactively upload content to the CDN.
- **Edge compute** — running code (functions/workers) at the edge PoPs instead of (or before) the
  origin.

## 4. Deep dive

### 4.1 How a CDN serves a request

```mermaid
flowchart TB
    U["User (Sydney)"] -->|anycast routes to nearest PoP| E["Edge PoP (Sydney)"]
    E -->|cache HIT ~10-20ms| U
    E -->|cache MISS| O["Origin (Virginia)"]
    O -->|fetch + cache per TTL| E
    E -->|now serve + cache for next user| U
```

The user is routed (by anycast/GeoDNS, [Ch 11](ch11-dns-anycast-discovery.md)) to the nearest PoP.
On a **hit**, the edge returns the object in ~10–20 ms and the origin never knows. On a **miss**, the
edge fetches from origin (paying the distance once), caches per the TTL, and serves it — so the
*next* user in that region gets a hit. The first request "warms" the cache for everyone after.

Two compounding wins:
- **Latency:** content travels ~tens of km, not thousands. The 200 ms ocean crossing becomes a
  ~15 ms metro hop.
- **Origin offload:** if 95% of requests are hits, your origin sees only 5% of traffic — you can run
  a tiny origin behind a CDN serving millions. This is also a **DDoS shield**: the edge absorbs
  volumetric attacks before they reach you.

### 4.2 What to cache: static, dynamic, and the spectrum

```
Always cacheable ───────────────────────────────► Never cacheable
images/video/CSS/JS   fonts   public API    semi-personal   per-user    auth/payment
   (static assets)    (immut) responses      (geo/lang)      pages       mutations
   long TTL, hashed   ~∞ TTL  short TTL +     edge compute    private/    no-store
   filenames                  revalidate      or vary key     no-store
```

- **Static assets** (images, video, CSS, JS, fonts): the CDN's bread and butter. Use **long TTLs**
  plus **content-hashed filenames** (`app.3f9a2c.js`) so you can cache "forever" yet bust the cache
  instantly by changing the filename on deploy — the cleanest invalidation strategy there is.
- **Dynamic content**: traditionally "uncacheable," but much *can* be cached briefly. A homepage
  that changes every minute can be cached with a 60 s TTL and `stale-while-revalidate` (serve stale
  instantly while refreshing in the background) — turning thousands of origin hits/min into one.
- **Personalized/auth content**: generally `no-store`, or handled with **edge compute** / careful
  `Vary` keys. Never cache another user's private data at a shared edge (see war stories).

> **Dynamic acceleration:** even for uncacheable requests, CDNs help by terminating TLS at the edge
> (saving the handshake's round-trips, [Ch 14](ch14-tls-and-connections.md)) and carrying the
> request to origin over **warm, optimized backbone connections** instead of the open internet. So
> the CDN accelerates dynamic traffic too, not just cache hits.

### 4.3 Controlling the cache: TTL, keys, and purging

**TTL / `Cache-Control`** is how origin tells the edge what to do:
- `Cache-Control: public, max-age=31536000, immutable` — cache a hashed static asset ~forever.
- `Cache-Control: public, s-maxage=60, stale-while-revalidate=300` — cache a dynamic page 60 s at
  the CDN, serve stale up to 5 min more while revalidating.
- `Cache-Control: private, no-store` — never cache (user-specific/sensitive).
- `ETag` / `Last-Modified` — enable cheap **revalidation** (a `304 Not Modified` skips re-sending
  the body).

**Cache key** = what counts as "the same object." Default is the URL. Pitfalls:
- Including volatile query params (`?utm_source=…`) in the key **fragments** the cache (every
  tracking link is a separate miss) — strip them.
- `Vary: Accept-Encoding` (good — separate gzip/brotli) vs `Vary: Cookie` (disastrous — every cookie
  value is a separate cache entry → ~0% hit ratio).

**Invalidation** (the genuinely hard part — "one of the two hard problems"):
- **TTL expiry** — let it lapse naturally (simplest; you accept staleness up to the TTL).
- **Versioned URLs** — change the filename/hash; old cache entries simply stop being requested. The
  best approach for static assets.
- **Explicit purge** — call the CDN API to evict a path/tag. Necessary for content that must update
  *now* (a corrected article, a pulled video). Purges propagate across all PoPs in seconds-ish, but
  it's an active, rate-limited operation — don't design around purging *everything* constantly.

### 4.4 Hit ratio: the metric that matters

Everything CDN-related ladders up to **cache hit ratio**. A few points of hit ratio is the
difference between a tiny origin and a melting one. Raise it by:
- Long TTLs + hashed filenames for statics.
- Normalizing cache keys (strip tracking params, avoid `Vary: Cookie`).
- Caching dynamic content briefly where correctness allows (`stale-while-revalidate`).
- A **tiered cache** (regional "shield"/mid-tier caches between edges and origin) so a miss at one
  edge is often a hit at the regional layer, shielding origin further.

> **Watch the cold-cache / origin-shield problem:** if a popular object expires everywhere at once,
> the next requests all *miss* and stampede the origin simultaneously (a CDN-scale **cache
> stampede**, [Ch 25](../05-caching/ch25-distributed-caching.md)). Origin shields, staggered TTLs,
> and `stale-while-revalidate` prevent the herd.

### 4.5 Edge compute: pushing behavior, not just bytes

The newest layer: run **code** at the PoPs (Cloudflare Workers, AWS Lambda@Edge/CloudFront
Functions, Fastly Compute, Vercel/Netlify Edge Functions). These run in lightweight isolates with
millisecond cold starts, *very* close to users. Good fits:

- **Request manipulation:** redirects, header rewriting, A/B test bucketing, normalizing cache keys.
- **Auth/authorization at the edge:** validate a token and reject bad requests before they ever
  reach origin (cheap DDoS/abuse filtering).
- **Personalization on cached content:** serve a shared cached page, then patch in user-specific bits
  at the edge.
- **Geolocation/routing logic:** localize, route, or geo-block at the PoP.
- **Whole apps / SSR at the edge:** render close to the user; pair with edge data stores (edge KV,
  read replicas) for low-latency reads.

The trade-off: edge runtimes are **constrained** (limited CPU/memory/time, restricted APIs, no
full Node, limited/edge-only data access) and **distributed** (now you operate logic in hundreds of
locations, with eventual-consistency and debugging challenges). Push to the edge what benefits from
proximity and is simple/stateless; keep heavy, stateful, strongly-consistent logic at the origin.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Put a CDN in front for static assets (often free/cheap, e.g. Cloudflare). Hashed filenames + long TTLs. Instant global speedup for ~no effort. | Dynamic/origin requests still slow for distant users; first cache misses hit your one origin. |
| 🟡 **Growth** | 100s–1,000s req/s | CDN for all static + cacheable dynamic responses; tune `Cache-Control`, normalize cache keys, watch hit ratio. Origin shielded for most traffic. Offload uploads to object storage + CDN. | Personalized/dynamic content limits hit ratio; cache invalidation correctness; stampedes on popular expiries. |
| 🟠 **Scale** | 10k+ req/s, multi-region | High hit ratios via tiered/shield caches; `stale-while-revalidate`; **edge compute** for auth, routing, key normalization, personalization; CDN as DDoS front line. | Edge config complexity; consistency of edge logic/data; cost of egress even via CDN; purge coordination. |
| 🔴 **Hyperscale** | global, millions QPS | The CDN *is* the delivery system (esp. media); custom/private CDN or deep multi-CDN; significant logic and even data at the edge; origin is the last resort. | Edge becomes a distributed system to operate; multi-CDN failover, cost optimization, and edge-data consistency dominate. |

## 6. Trade-offs & decision guide

- **Cacheability vs freshness.** Longer TTLs = higher hit ratio, lower cost, lower latency — but
  staler content. Hashed filenames give you "infinite TTL + instant busting" for statics;
  `stale-while-revalidate` buys freshness-ish for dynamics. Match TTL to how stale you can tolerate.
- **Pull vs push CDN.** Pull is simpler (lazy, self-managing) and the default; push gives control
  over *what's* pre-warmed (good for large media you know will be hot, like a launch). Most use pull.
- **Edge compute vs origin compute.** Edge = lowest latency, offloads origin, but constrained
  runtime and distributed/eventually-consistent operation. Origin = full power, strong consistency,
  but distant. Put proximity-sensitive, simple, stateless logic at the edge; keep heavy/stateful at
  origin.
- **Single CDN vs multi-CDN.** One CDN is simple; multi-CDN adds resilience (a CDN *can* have a
  global outage) and performance (best PoP per region) at real complexity/cost. Worth it at scale or
  for critical media delivery.
- **Cost.** A CDN usually *saves* money (egress from a CDN is cheaper than from your cloud origin,
  and origin load drops) — but at media scale, CDN egress is still the dominant bill; optimize hit
  ratio and codecs ([YouTube case study](../../case-studies/youtube.md)).

**Decision guide:**
1. Have *any* static assets or global users? → **put a CDN in front today** (lowest-effort big win).
2. Dynamic responses? → cache the cacheable ones briefly (`s-maxage` + `stale-while-revalidate`);
   normalize keys; `no-store` only the truly per-user/sensitive.
3. Need proximity logic (auth filtering, redirects, personalization, geo)? → **edge compute.**
4. Critical media / can't tolerate a CDN outage? → consider **multi-CDN**.

## 7. Failure modes & war stories

- **Caching private data on a shared edge.** A misconfigured `Cache-Control`/cache key let the CDN
  store a logged-in user's personalized page and then serve it to *other* users — leaking account
  data. The brutal rule: anything user-specific or sensitive must be `private, no-store`, and never
  vary the cache key on something that mixes users. Several real incidents have leaked PII this way.
- **`Vary: Cookie` → 0% hit ratio.** A site varied the cache key on the cookie header; since every
  user had a unique session cookie, *every* request was a unique cache entry and a miss. The CDN did
  nothing and the origin took 100% of traffic. Don't vary on high-cardinality headers.
- **The expiry stampede.** A hugely popular object had a fixed short TTL; when it expired across all
  PoPs simultaneously, thousands of edges all missed and hammered the origin in the same second,
  knocking it over. Origin shields, jittered TTLs, and `stale-while-revalidate` are the fixes.
- **Forgot to purge after a fix.** A published article had a factual error; the team corrected the
  origin but the wrong version stayed cached for the (long) TTL, so users kept seeing the mistake.
  Versioned URLs or an explicit purge are required for content that must change *now*.
- **Tracking params fragmenting the cache.** Marketing links (`?utm_*`, `?fbclid=`) each created a
  separate cache key, so a viral post with millions of unique tracking URLs was ~all misses. Strip
  irrelevant query params from the cache key.
- **Stale stale-while-revalidate config / CDN outage.** A team assumed the CDN could never fail and
  had no fallback; a regional CDN outage took the site down for those users. Even CDNs fail —
  multi-CDN or graceful origin fallback matters at scale.

## 8. Summary & cheat sheet

- A **CDN** serves content from **edge PoPs near the user** (reached via anycast), cutting latency
  from a cross-ocean ~200 ms to a metro ~15 ms **and** offloading 90%+ of traffic from your origin
  (also a DDoS shield).
- **Cache hit ratio** is the metric. Maximize it: long TTLs + **content-hashed filenames** for
  statics; cache **dynamic** content briefly with `s-maxage` + **`stale-while-revalidate`**;
  **normalize cache keys** (strip tracking params, never `Vary: Cookie`).
- **Invalidation** is the hard part: prefer **versioned URLs** for statics; **explicit purge** for
  "update now"; TTL expiry otherwise.
- **Never cache another user's private data** on a shared edge — `private, no-store` for
  user-specific/sensitive responses.
- **Edge compute** runs logic (auth filtering, redirects, personalization, geo, even SSR) at the
  PoPs — great for proximity-sensitive, simple, stateless work; keep heavy/stateful/strongly-
  consistent logic at origin.
- For media systems, the **CDN is the delivery system** and the dominant cost — optimize hit ratio
  and codecs.

### Quick card

```
CDN = edge caches near users → ~15ms vs ~200ms + 90%+ origin offload + DDoS shield
statics: long TTL + hashed filename (cache forever, bust by renaming)
dynamic: s-maxage + stale-while-revalidate; per-user: private, no-store
hit ratio ↑ : normalize keys (strip utm_*), NEVER Vary:Cookie, origin shield/tiered cache
invalidation: versioned URLs (best) | purge (update-now) | TTL expiry
edge compute = auth/redirect/personalize/geo at PoP; constrained + distributed
beware: caching private data, expiry stampedes, CDN-can-fail (multi-CDN)
```

## 9. Further reading

- Cloudflare / Fastly / Akamai engineering blogs — "How a CDN works," origin shielding, and
  `stale-while-revalidate` in practice.
- MDN: `Cache-Control`, `ETag`, `Vary`, and HTTP caching docs — the authoritative header semantics.
- Cloudflare Workers / AWS Lambda@Edge / Fastly Compute docs — edge compute models and constraints.
- *High Performance Browser Networking*, Grigorik — caching and content delivery fundamentals.
- [Ch 25 — Distributed Caching](../05-caching/ch25-distributed-caching.md) for stampede protection;
  [YouTube](../../case-studies/youtube.md) & [Instagram](../../case-studies/instagram.md) case
  studies for CDN-as-core-delivery.
- Next: [Ch 13 — Web Protocols](ch13-web-protocols.md), the HTTP versions that ride over these
  connections.

---
_Part: III - The Edge & The Network | Prev: [Ch 11 — DNS, Anycast & Service Discovery](ch11-dns-anycast-discovery.md) | Next: [Ch 13 — Web Protocols: HTTP/1→2→3, QUIC, gRPC, WebSockets](ch13-web-protocols.md) | [Index](../../README.md)_
