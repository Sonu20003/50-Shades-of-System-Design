---
type: case-study
title: "Twitter / X - Architecture Deep Dive"
slug: twitter-x
status: done
last_updated: 2026-06-21
---

# Twitter / X - Architecture Deep Dive

> **Scale at a glance:** Hundreds of millions of daily users; **~hundreds of thousands of tweets/sec
> written** at peak, but **tens of millions of timeline reads/sec** — a famously **read-heavy** system
> (read:write often cited around 100:1+ for timeline serving). The signature challenge: **the home
> timeline / fan-out problem** and the **celebrity hot key**.

> ⚠️ **Sources & era.** This deep dive is based on public engineering talks, blog posts, and papers
> (notably Twitter's "Timelines at Scale" era, ~2013–2017, plus later updates). Twitter → X has evolved
> and many specifics are non-public; we describe the **shape and reasoning** of the architecture and the
> *why*, not insider detail. The fan-out architecture below is the canonical, publicly-discussed design
> and the reason this is *the* archetypal system-design case study.

---

## 1. The problem domain

Twitter/X looks deceptively simple: users post short messages ("tweets"/"posts"), follow other users, and
see a **home timeline** — a reverse-chronological (now ML-ranked) merge of posts from everyone they follow.
That's it. And yet it's one of the hardest system-design problems in the world, for one reason: **the social
graph is enormous and wildly asymmetric.**

The core entities:
- **User** — has followers and followees (the **social graph**).
- **Tweet/Post** — short text (+ media), authored by a user, with a timestamp.
- **Home timeline** — the merged, ranked feed of posts from a user's followees (the read).
- **User timeline** — a single user's own posts (the profile).
- **The social graph** — who follows whom; the relationships that drive fan-out.

The hardest requirement: **a user's home timeline must load fast (low p99), and it's read constantly** —
every app open, every pull-to-refresh. The naïve way to build a home timeline is a query: *"give me the
latest N posts from everyone I follow, sorted by time."* That's a fan-in across potentially thousands of
followees, ranked, on every read — and Twitter serves *tens of millions of these per second*. Doing that
query live, per request, would melt any database. The entire architecture exists to make that read **cheap**,
and the central design decision — *fan-out-on-write vs fan-out-on-read* — is the most instructive trade-off
in this book ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).

## 2. Scale & constraints

Public figures vary by year; the **orders of magnitude** are what matter for design
([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)):

| Dimension | Rough magnitude | Design implication |
|-----------|-----------------|--------------------|
| Daily active users | hundreds of millions | global, multi-region; massive read fleet |
| Tweets written | ~hundreds of thousands/sec peak (events spike it far higher) | write path must absorb spikes ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)) |
| Timeline reads | **tens of millions/sec** | reads dominate → caching + precomputation is everything |
| **Read:write ratio** | **heavily read-skewed (~100:1+ for timelines)** | optimize the read path ruthlessly; writes can do more work |
| Fan-out | one tweet → from a handful to **100M+** follower timelines | **the** problem — unbounded fan-out ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)) |
| Latency target | home timeline in tens of ms (p99) | precomputed timelines served from RAM (Redis) |
| Storage | tweets are small (~hundreds of bytes); timelines + graph are the bulk | tweet text in a wide-column store; timelines in Redis; media in blob+CDN |

The two numbers that dictate the whole design: **reads ≫ writes** (so do expensive work *once on write*, not
*repeatedly on read*) and **fan-out is unbounded** (a celebrity post hits 100M+ timelines — you *cannot*
naïvely copy it everywhere). These two facts are in tension, and resolving that tension is §5.

## 3. High-level architecture

```mermaid
flowchart TB
    C[Clients: mobile / web] --> EDGE["Edge: CDN + GeoDNS/anycast (Ch11/12)"]
    EDGE --> GW["API gateway / edge (TLS, authn, rate limit) (Ch9/42/50)"]
    GW --> TW["Tweet/Write service"]
    GW --> TL["Timeline/Read service"]
    GW --> SG["Social graph service"]
    GW --> USR["User service"]
    TW --> Q["Event log / queue (Kafka-like) (Ch37/38)"]
    Q --> FAN["Fan-out service (timeline delivery)"]
    FAN --> RT[("Redis: precomputed home timelines (Ch25)")]
    TW --> TS[("Tweet store: wide-column (Manhattan/Cassandra-like) (Ch16/20)")]
    SG --> GS[("Social graph store (FlockDB-like) (Ch20)")]
    TL --> RT
    TL --> TS
    TW --> MEDIA[("Media: blob storage + CDN (Ch12)")]
    Q --> SEARCH["Search indexing (Earlybird/inverted index) (Ch31)"]
    Q --> ANALYTICS["Stream + batch pipelines / ML ranking (Ch40/41)"]
```

The shape is a classic large-scale read-heavy system: clients → edge (CDN/gateway) → a fleet of **stateless
services** ([Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)) split by capability (tweets,
timelines, social graph, users — [Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)),
backed by **polyglot storage** ([Ch 29](../parts/06-scaling-data/ch29-polyglot-and-federation.md)) — each data
type in the store that fits it — with an **event log** ([Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md))
fanning writes out to timelines, search, and analytics asynchronously. The defining component is the **fan-out
service** and the **Redis timeline cache** it feeds.

## 4. Data model & storage choices

Polyglot persistence, each store chosen for its access pattern ([Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)):

- **Tweets** → a **wide-column / distributed store** (Twitter built **Manhattan**; Cassandra-class,
  [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)/[Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)).
  Tweets are write-heavy, append-mostly, keyed by tweet ID and author — an LSM-tree wide-column store handles
  the write volume and scales horizontally ([Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)).
  **Snowflake** generates unique, **time-sortable** tweet IDs (a distributed ID generator — important so IDs
  encode order without a central counter, [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)).
- **Home timelines** → **Redis** ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)). Each user's
  precomputed timeline is a **list of tweet IDs** in Redis (RAM), so reading a timeline is a fast in-memory
  list fetch — *not* a database query. This is the core of the read-path optimization. Timelines are **capped**
  (e.g. the most recent ~800 tweet IDs) so they're bounded ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)'s
  "bound your partitions").
- **Social graph** → a **graph-optimized store** (Twitter built **FlockDB** for the follow graph —
  [Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)). "Who follows X / whom does X follow" must be
  fast in both directions (fan-out needs a user's followers; timeline assembly needs their followees).
- **Media** (images/video) → **blob storage + CDN** ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)),
  never in the tweet store ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)'s "media ≈
  1000× metadata → object storage"). The tweet stores only a reference.
- **Search** → an **inverted index** (Twitter's **Earlybird**, Lucene-based —
  [Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md)), fed asynchronously from the tweet stream.

> Note the recurring pattern from the book: **the tweet store is the source of truth; the timeline (Redis),
> the search index, and analytics are all derived views** fed asynchronously from the write
> ([Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md), [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)).

## 5. The defining problem & its solution: fan-out

**The problem.** When you open the app, the home timeline must appear in tens of milliseconds. Computing it
live — *"fetch the latest posts from all N people I follow, merge, rank"* — is a fan-in across up to thousands
of followees, ranked, executed *tens of millions of times per second*. No database survives that as a live
query. So the answer is to **precompute** each user's timeline. But *when* do you compute it — on write, or on
read? This is **fan-out-on-write vs fan-out-on-read**, and it's the single most instructive trade-off in the
book ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).

**Fan-out-on-write (push).** When a user tweets, **immediately push the tweet ID into every follower's
precomputed Redis timeline.** Then a read is trivial: just fetch your already-assembled list from Redis (fast,
RAM, no merge).

```
Alice tweets → fan-out service looks up Alice's followers → appends tweet ID to EACH follower's Redis timeline
Bob opens app → read Bob's Redis timeline list (already has Alice's tweet) → done in ~ms
```

- ✅ **Reads are blazing fast** (the timeline is pre-built in RAM) — perfect for a read-heavy system where you
  want to pay the cost *once on write* and reap it on *every* read.
- ❌ **Writes are expensive and unbounded:** a tweet by someone with **100M followers** means **100M Redis
  writes** for one tweet — a write amplification explosion ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)'s
  unbounded fan-out, [Ch 25](../parts/05-caching/ch25-distributed-caching.md)'s hot key). For a celebrity,
  this is catastrophically slow and bursty.

**Fan-out-on-read (pull).** Don't precompute. When a user reads, **fetch recent posts from each followee live
and merge.** Writes are cheap (just store the tweet); reads are expensive (merge across followees on every
request) — the inverse trade-off, and untenable for the common case at Twitter's read volume.

**The solution: a hybrid.** Twitter's famous answer is to **use both, chosen per author**:
- **For normal users** (the vast majority — a handful to thousands of followers): **fan-out-on-write.** Push
  their tweets into followers' timelines. Cheap enough, and reads stay fast.
- **For celebrities** (millions of followers): **do NOT fan out on write** — that would be a write storm.
  Instead, their tweets are **fetched at read time** (pull) and **merged into** the reader's
  otherwise-precomputed timeline.

```mermaid
flowchart TB
    W[User tweets] --> Q{author a celebrity?}
    Q -->|"normal user"| PUSH["fan-out-on-write: push tweet ID to all followers' Redis timelines"]
    Q -->|"celebrity (millions of followers)"| SKIP["do NOT fan out (avoid write storm)"]
    R[Reader opens timeline] --> BASE["read precomputed Redis timeline (normal-user tweets)"]
    BASE --> MERGE["merge in recent tweets from the celebrities this reader follows (pulled live)"]
    SKIP -.celebrity tweets pulled here.-> MERGE
    MERGE --> RANK["rank (ML) + return"]
```

So a home-timeline read = **(your precomputed push-based timeline)** ⊕ **(live-pulled recent tweets from the
few celebrities you follow)**, merged and ranked. This **bounds the write fan-out** (no single tweet causes
100M writes) while keeping the **common read fast** (most of your timeline is precomputed; only a handful of
celebrity tweets are pulled live). It's the textbook example of **resolving a read-vs-write tension by
splitting the population** and applying a different strategy to the asymmetric tail — exactly the "hot key /
celebrity problem" of [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md) and
[Ch 25](../parts/05-caching/ch25-distributed-caching.md), solved by *not treating all keys the same.*

## 6. Read & write paths

**Write path (posting a tweet):**
1. Client → edge/gateway (TLS, authn, **rate limiting** to stop spam/abuse —
   [Ch 42](../parts/09-resilience/ch42-rate-limiting.md)/[Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)).
2. Tweet service validates, generates a **Snowflake ID** (time-sortable), writes the tweet to the **tweet
   store** (source of truth), and uploads any media to **blob storage + CDN**.
3. The tweet is published to an **event log** ([Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md))
   — *one* write, fanning out asynchronously to multiple consumers (the **outbox/CDC pattern**,
   [Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md) — avoid dual-writes).
4. The **fan-out service** consumes the event: looks up the author's followers in the social graph; **if the
   author is a normal user, pushes the tweet ID into each follower's Redis timeline**; **if a celebrity, skips
   fan-out**. Other consumers index it for search ([Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md))
   and feed analytics/ML.
5. The user gets a fast ack (the expensive fan-out happens **asynchronously** —
   [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md) — so posting feels instant even
   though delivery to millions of timelines is still in flight).

**Read path (loading the home timeline):**
1. Client → edge/gateway → timeline service.
2. Timeline service reads the user's **precomputed timeline list from Redis** (the push-based portion) — fast,
   in-memory, no DB query.
3. It **pulls recent tweets from the celebrities** this user follows (the small pull-based portion) and
   **merges** them in.
4. The list is **hydrated**: tweet IDs → full tweet objects (text, author, counts, media URLs), fetched from
   the **tweet store** with heavy **caching** ([Ch 23–25](../parts/05-caching/ch23-caching-fundamentals.md)) —
   popular tweets are cached hard (a viral tweet is a **hot key**, cached locally + in Redis,
   [Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
5. **ML ranking** reorders the merged list by relevance (the modern timeline isn't pure reverse-chron).
6. Return to the client. **p99 in tens of ms**, because the heavy lifting was done on write and cached.

Notice the read path does *almost no real computation* — it fetches precomputed lists and cached objects and
merges a few celebrity tweets. **That's the whole point: the read-heavy system moved work to the write path
and to caches.**

## 7. Caching, feeds & fan-out

Caching is pervasive and layered ([Ch 23](../parts/05-caching/ch23-caching-fundamentals.md)):
- **Timelines themselves are a cache** — the Redis precomputed timeline is a materialized view of "what should
  Bob see," rebuilt from the tweet store + graph if lost ([Ch 24](../parts/05-caching/ch24-cache-strategies.md)
  — derived, rebuildable, never the source of truth).
- **Tweet object cache** — hydrating IDs → tweet objects hits a cache first; **viral tweets are hot keys**
  served from cache (local + distributed) to avoid hammering the tweet store
  ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
- **Counts** (likes, retweets, replies) are **hot, high-write counters** — a viral tweet gets millions of
  concurrent likes. These use **sharded/approximate counters** and caching rather than a single contended row
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)/[Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)
  — the hot-counter problem; exactness is traded for availability — a like count being eventually consistent is
  fine).
- **CDN** for media and static assets, globally ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)).
- **Stampede protection** on hot timelines/tweets ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)) —
  a celebrity tweet expiring from cache must not stampede the store.

The fan-out service + Redis timelines are essentially a giant, purpose-built **CQRS read model**
([Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)): the write model is the tweet store;
the read model is the precomputed timelines, kept in sync asynchronously via the event log.

## 8. Async & data pipelines

The event log ([Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md)) is the system's nervous system —
*one* tweet write feeds many asynchronous consumers ([Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md)):
- **Fan-out / timeline delivery** (§5) — the biggest consumer.
- **Search indexing** — the inverted index (Earlybird) is updated from the stream, near-real-time
  ([Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md)).
- **Stream processing** ([Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)) — trending topics,
  real-time analytics, spam/abuse detection, engagement signals — computed over the tweet/event stream with
  windowing.
- **ML ranking & recommendations** — features for timeline ranking and "who to follow" are computed from
  **batch pipelines** ([Ch 41](../parts/08-async-event-driven/ch41-batch-and-pipelines.md)) over historical
  data (Hadoop/Spark-era) plus real-time signals — the classic **lambda/kappa** mix
  ([Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)).
- **Notifications** — "X liked your tweet," delivered async.

This decoupling is why the **write path stays fast** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md))
— posting a tweet just appends to the log and returns; everything expensive (fan-out, indexing, analytics)
happens downstream, absorbing spikes (a breaking-news event spikes writes; the log buffers it,
[Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)).

## 9. Failure handling, consistency & trade-offs

Twitter/X deliberately trades **strong consistency for availability and speed** wherever it can — the timeline
is a place where **eventual consistency is fine** ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)):
- **Timelines are eventually consistent.** After you tweet, it takes a moment to fan out to all followers'
  timelines — that's acceptable (a few seconds' delay to appear in someone's feed is invisible). The system
  chose **AP** for timelines ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)) — better
  to show a *slightly stale* timeline than no timeline.
- **Counts are approximate/eventually consistent** — like/retweet counts may lag or be approximate at extreme
  scale; nobody cares if a viral tweet shows 1,200,310 vs 1,200,308 likes
  ([Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)).
- **Graceful degradation** ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)): under
  extreme load (a major live event), the system can degrade — drop ranking sophistication, serve slightly
  staler timelines, shed non-critical work — to keep the core "show me tweets" path alive. **Bend, don't
  break.**
- **Redundancy & DR**: stateless service fleets across AZs/regions
  ([Ch 7–8](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)), replicated stores
  ([Ch 26](../parts/06-scaling-data/ch26-replication.md)); Redis timelines are **rebuildable** from the tweet
  store + graph if lost (derived data, [Ch 24](../parts/05-caching/ch24-cache-strategies.md)) — a key
  resilience property.
- **Resilience patterns** throughout ([Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)):
  timeouts, retries, circuit breakers between services; the fan-out is idempotent (re-delivering a tweet to a
  timeline is a no-op via the tweet ID — at-least-once + idempotency,
  [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)).

**What they gave up, on purpose:** strict real-time consistency of timelines and counts, and the simplicity of
"just query it live." **What they bought:** tens-of-millions-of-reads/sec served from RAM in tens of ms, write
fan-out that survives celebrities, and a system that degrades instead of collapsing under event spikes.

## 10. Lessons & chapter cross-references

The big takeaways, and where the book covers each:
- **Model around the read, not the entity.** The timeline is precomputed because reads dominate — *do expensive
  work once on write, serve reads cheaply* ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
- **The fan-out trade-off (push vs pull) and the hybrid.** The archetypal read-vs-write tension, solved by
  **treating the asymmetric tail (celebrities) differently** ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md),
  [Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
- **Polyglot persistence** — tweets (wide-column), timelines (Redis), graph (graph store), media (blob+CDN),
  search (inverted index) — right tool per access pattern
  ([Ch 20–21](../parts/04-data-foundations/ch20-nosql-landscape.md), [Ch 29](../parts/06-scaling-data/ch29-polyglot-and-federation.md)).
- **The log as the nervous system** — one write fans out async to timelines, search, analytics; source of truth
  + derived views ([Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md), [Ch 38–39](../parts/08-async-event-driven/ch38-the-log-kafka.md)).
- **Caching is the read path** — timelines and tweets are caches; hot keys (viral tweets/counts) get special
  handling ([Ch 23–25](../parts/05-caching/ch23-caching-fundamentals.md)).
- **Eventual consistency where it's invisible** — timelines and counts are AP; strong consistency isn't needed
  for a feed ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)).
- **Async decoupling keeps writes fast and absorbs spikes** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md),
  [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)).
- **Stateless services + horizontal scale + edge/CDN** for the read fleet
  ([Ch 7–8](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md), [Ch 11–12](../parts/03-edge-and-network/ch11-dns-anycast-discovery.md)).

> **The one-sentence lesson:** Twitter's home timeline is a precomputed, cached **read model** (fan-out-on-write)
> with a **pull-based escape hatch for celebrities** — the definitive example of optimizing a read-heavy system
> by moving work to write time and refusing to treat the hot tail like everything else.

---
_[Case Studies index](./README.md) | [Book Index](../README.md)_
