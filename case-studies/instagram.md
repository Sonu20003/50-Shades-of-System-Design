---
type: case-study
title: "Instagram - Architecture Deep Dive"
slug: instagram
status: done
last_updated: 2026-06-21
---

# Instagram - Architecture Deep Dive

> **Scale at a glance:** Billions of users; **hundreds of millions of photos/videos uploaded per day**;
> a **read-heavy** feed serving billions of views. The signature challenge: **storing and serving an
> ocean of media** (and generating feeds) — accomplished, famously, with a **remarkably small team and a
> deliberately simple, boring stack.**

> ⚠️ **Sources & era.** Based on Instagram's public engineering posts and talks — especially the early
> era (the "13 employees at $1B acquisition" stack, ~2012) and later scaling write-ups after joining
> Facebook/Meta. We describe the **shape and reasoning**, not current internal detail. Instagram is the
> archetypal "**how far a boring stack scales**" case study — the counterpoint to over-engineering.

---

## 1. The problem domain

Instagram is, at its core, a **media-sharing feed**: users upload photos/videos, follow others, and scroll a
feed of posts from people they follow (plus Explore/Reels recommendations). It looks like Twitter with
images — and it shares Twitter's **feed/fan-out** problem ([Twitter case study](twitter-x.md)) — but its
*defining* challenge is different and is right there in the product: **media.** A tweet is ~hundreds of bytes;
an Instagram post is a **photo or video** — hundreds of KB to many MB, ~**1000× larger** than its metadata
([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)). The system must **store billions of these
durably forever and serve them globally with low latency**, cheaply enough to be a viable business.

Core entities:
- **User** — follows others; the social graph.
- **Post (media)** — a photo/video + caption + metadata, owned by a user.
- **Feed** — the merged, ranked stream of posts from followees (the read).
- **Story / Reel** — ephemeral and short-video variants (later additions) with their own delivery needs.
- **The media blob** — the actual image/video bytes (the bulk of everything).

The hardest requirement: **serve enormous volumes of media globally, fast and durably, at a cost that
works** — while *also* generating feeds at scale. And the celebrated sub-lesson: Instagram did this with a
**tiny team** by relentlessly **choosing boring, proven technology** ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md),
[Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)) — the living proof that you scale by
keeping it simple, not by collecting shiny systems.

## 2. Scale & constraints

Orders of magnitude (public figures vary by year — design is driven by the powers of ten,
[Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)):

| Dimension | Rough magnitude | Design implication |
|-----------|-----------------|--------------------|
| Users | billions registered, hundreds of millions DAU | global, multi-region, massive read fleet |
| Uploads | **hundreds of millions of photos/videos/day** | write path must absorb steady firehose + spikes |
| Feed reads | billions/day | **read-heavy** → caching + precomputed feeds dominate |
| **Media size** | ~**hundreds of KB – many MB per post** (≈1000× the metadata) | **media is the cost & complexity** → object storage + CDN |
| Storage | **petabytes+ of media**, growing constantly | blob storage at massive scale; metadata is tiny by comparison |
| Bandwidth | the dominant cost (serving media globally) | CDN is non-negotiable; egress is the bill ([App A](../appendices/a-numbers-to-know.md)) |
| Latency | feed + images load in a few hundred ms | CDN-served media + precomputed feeds |

The two facts that shape everything: **media dwarfs metadata** (so media goes to a totally different storage
tier than the database — [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)), and the system
is **read-heavy** (so feeds are precomputed and cached, like Twitter). Bandwidth — *serving* all that media —
is the single biggest cost, which is why the CDN is the heart of the architecture.

## 3. High-level architecture

```mermaid
flowchart TB
    C[Clients: mobile / web] --> EDGE["Edge: CDN (media!) + GeoDNS/anycast (Ch11/12)"]
    EDGE --> LB["Load balancer (Ch8)"]
    LB --> APP["App servers (Django/Python, stateless) (Ch7/10)"]
    APP --> PG[("PostgreSQL: users, posts metadata, graph (sharded) (Ch15/27)")]
    APP --> CASS[("Cassandra: feeds, activity, inbox (Ch20)")]
    APP --> REDIS[("Redis/Memcached: caching (Ch25)")]
    APP --> BLOB[("Object storage (S3-class): MEDIA blobs (Ch12)")]
    BLOB --> CDN2["CDN delivers media globally"]
    APP --> Q["Task queue (Celery/RabbitMQ) (Ch37)"]
    Q --> WORK["Async workers: fan-out, transcode, notifications, ML"]
    Q --> ANALYTICS["Stream + batch pipelines / ranking (Ch40/41)"]
```

The shape is a textbook read-heavy web architecture and, notably, a **pragmatic near-monolith** in the early
days ([Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)): a fleet of **stateless
Django/Python app servers** ([Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md),
[Ch 10](../parts/02-scaling-compute/ch10-concurrency-models.md)) behind a load balancer, backed by **boring,
proven stores** — **PostgreSQL** for core relational data, **Cassandra** for feeds/activity,
**Redis/Memcached** for caching — with **media in object storage fronted by a CDN**, and **async workers** (a
task queue) doing the heavy lifting off the request path. Almost no exotic technology; that's the point.

## 4. Data model & storage choices

The crucial split — **metadata vs media** — and otherwise the "Postgres until proven otherwise" philosophy
([Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)):

- **Core relational data → sharded PostgreSQL** ([Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)).
  Users, posts *metadata* (caption, author, timestamp, media URL, counts), likes, comments, and the follow
  graph live in Postgres. As they grew, they **sharded Postgres** across many logical shards mapped onto
  physical servers ([Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)), using **IDs that
  encode the shard** (a custom Snowflake-like scheme: the ID embeds a timestamp + shard ID + sequence — so an
  ID tells you which shard it's on, and IDs are time-sortable, [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)).
  They scaled Postgres *vertically and via read replicas and sharding* far longer than the "NoSQL or bust"
  crowd expected — the central "boring scales" lesson ([Ch 26](../parts/06-scaling-data/ch26-replication.md)).
- **Media blobs → object storage (S3-class) + CDN** ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)).
  The actual photo/video bytes **never touch the database** — only a *reference* (URL/key) lives in Postgres
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)'s cardinal rule). Object storage gives
  cheap, durable (11-nines, [App A](../appendices/a-numbers-to-know.md)), effectively-infinite blob storage;
  the CDN serves it globally. **This single decision is what makes the scale tractable.**
- **Feeds & activity → Cassandra** ([Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)). The feed
  (and the "inbox" of activity/notifications) is high-write, append-mostly, queried by user — a wide-column
  LSM store's sweet spot ([Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)).
- **Caching → Redis / Memcached** ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)) — feeds, sessions,
  counts, hot objects.

> Same recurring pattern as Twitter: **Postgres (+ media references) is the source of truth; the Cassandra
> feed, caches, and search are derived views** kept in sync asynchronously
> ([Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md)).

## 5. The defining problem & its solution: storing & serving an ocean of media

**The problem.** Hundreds of millions of media files uploaded *per day*, billions served, petabytes stored —
each file ~1000× its metadata. If you put media anywhere near your database, you die: the DB hits petabytes,
backups take days, replication falls behind, every query slows ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)'s
"blobs in rows" war story). And serving petabytes of bytes globally from your origin would bankrupt you on
bandwidth and crawl for distant users (the distance tax, [Ch 4](../parts/01-foundations/ch04-life-of-a-request.md)).

**The solution — separate the bytes from the metadata, and push the bytes to the edge:**

```mermaid
flowchart LR
    U[Upload] --> APP[App server]
    APP -->|store BLOB| OBJ[(Object storage: durable, cheap, ~infinite)]
    APP -->|store URL + metadata| PG[(Postgres: tiny rows)]
    APP -->|queue| W[Async worker: generate thumbnails/sizes, transcode video]
    W --> OBJ
    OBJ --> CDN[CDN: cache media near users globally]
    R[Reader] -->|fetch image URL from feed| CDN
    CDN -->|cache HIT ~15ms| R
```

1. **On upload:** the app stores the **blob in object storage** (durable, cheap, infinitely scalable —
   [Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)) and stores only a **URL + small metadata row in
   Postgres**. The database stays tiny and fast no matter how much media exists.
2. **Process async:** a worker generates the needed **derivatives** — multiple image sizes/thumbnails, and for
   video, **transcoded renditions** — off the request path ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)),
   so the upload returns fast.
3. **Serve from the CDN:** media URLs point at the **CDN**, which caches the bytes at edge locations near
   users worldwide ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)). A reader fetches an image from
   a nearby edge in ~15 ms instead of crossing an ocean to the origin — and **95%+ of media requests never
   touch the origin**, so the origin/storage tier serves a tiny fraction of traffic and the giant bandwidth
   bill is handled by the CDN ([App A](../appendices/a-numbers-to-know.md): egress is the dominant cost).

This is the **single most important architectural decision** in the system, and it's an application of one
book rule: **media → object storage + CDN; metadata → the database; never the reverse**
([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)). Everything else (feeds, sharding,
caching) is "ordinary" large-scale web architecture — the media split is what makes Instagram *Instagram*.

## 6. Read & write paths

**Write path (uploading a post):**
1. Client → edge/LB → app server (TLS, authn, rate limiting against spam/abuse —
   [Ch 42](../parts/09-resilience/ch42-rate-limiting.md)/[Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)).
2. App stores the **media blob in object storage**, generates a **shard-encoded ID**, and writes the **post
   metadata row** (caption, author, media URL, timestamp) to the **right Postgres shard**
   ([Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)).
3. App **enqueues async work** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)):
   generate image sizes / transcode video, **fan out** the post into followers' feeds (Cassandra), update
   counts, send notifications, feed ML/analytics.
4. Upload returns fast — the user sees success while delivery to feeds and media processing finish
   asynchronously ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md) absorbs spikes).

**Read path (loading the feed):**
1. Client → edge/LB → app server.
2. App fetches the user's **precomputed feed** (list of post IDs from Cassandra / cache —
   [Ch 25](../parts/05-caching/ch25-distributed-caching.md)), applying the **fan-out** strategy (like Twitter,
   push for most users, special-handling for accounts with huge follower counts —
   [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
3. **Hydrate**: post IDs → metadata rows (from Postgres shards / cache) → caption, author, **media URLs**,
   counts.
4. **ML ranking** reorders the feed by relevance (the modern feed is ranked, not pure-chron).
5. Return the feed *with media URLs pointing at the CDN* — the client then fetches the **actual images/videos
   directly from the CDN edge** (the heavy bytes never pass through the app servers).
6. Feed metadata loads in a few hundred ms; images stream in from the nearby CDN.

The elegance: the **app servers handle only small metadata**; the **massive media bytes flow client↔CDN
directly**, so the app/database tier stays small and fast regardless of media volume.

## 7. Caching, feeds & fan-out

- **Media caching = the CDN** ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)) — the dominant
  cache, serving the vast majority of bytes from the edge; a viral post's image is a **hot object** cached
  everywhere ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
- **Feeds** are precomputed (Cassandra) and cached, using **fan-out** with the same push/pull hybrid logic as
  Twitter for high-follower accounts ([Twitter case study](twitter-x.md), [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
- **Metadata caching** — Redis/Memcached in front of Postgres for hot rows (popular posts, user profiles,
  counts) ([Ch 23–25](../parts/05-caching/ch23-caching-fundamentals.md)); Instagram famously tuned Memcached
  heavily and contributed optimizations.
- **Counts** (likes/comments) are hot, high-write — cached and handled to avoid contended single rows
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md));
  eventual consistency is fine for a like count.
- **Cache strategy** is cache-aside + safety TTLs, with stampede protection on hot keys
  ([Ch 24–25](../parts/05-caching/ch24-cache-strategies.md)).

## 8. Async & data pipelines

The **task queue** (Celery + RabbitMQ/Redis in the classic stack — [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md))
is what keeps uploads fast and the system resilient; one upload triggers many async jobs:
- **Media processing** — generate image sizes/thumbnails; **transcode video** into multiple renditions for
  adaptive streaming (the lighter cousin of YouTube's pipeline — [YouTube case study](youtube.md)).
- **Feed fan-out** — deliver the post into followers' Cassandra feeds (push), special-casing huge accounts.
- **Notifications** — "X liked your photo," "Y started following you," delivered async.
- **Stream/batch pipelines** ([Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)/[Ch 41](../parts/08-async-event-driven/ch41-batch-and-pipelines.md))
  — engagement analytics, **Explore/Reels recommendation ML**, spam/abuse detection, and integrity systems,
  computed over the activity stream + historical data.

Async decoupling means **the upload path stays fast** and spikes (a global event, a celebrity post) are
buffered rather than crashing downstreams ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)).

## 9. Failure handling, consistency & trade-offs

- **Eventual consistency where invisible** ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)):
  feeds and counts are eventually consistent — a post taking a moment to appear in followers' feeds, or a like
  count lagging slightly, is imperceptible and a worthwhile trade for availability/scale
  ([Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)). Core relational data (who you are, your
  posts) is strongly consistent in Postgres where it matters.
- **Durability of media is paramount** — object storage's 11-nines durability + replication means uploaded
  photos essentially never get lost ([Ch 26](../parts/06-scaling-data/ch26-replication.md),
  [App A](../appendices/a-numbers-to-know.md)). Losing a user's memories is unacceptable; downtime is
  recoverable.
- **Graceful degradation** ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)) — under
  load, serve slightly staler feeds, defer non-critical processing, but keep "view photos" working. The CDN
  also shields the origin from traffic spikes and acts as a DDoS buffer
  ([Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)).
- **Redundancy & resilience** — stateless app fleet across AZs/regions
  ([Ch 7–8](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)), replicated/sharded Postgres
  ([Ch 26–27](../parts/06-scaling-data/ch26-replication.md)), idempotent async workers
  ([Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)); derived data (feeds, caches) is
  rebuildable from the source of truth ([Ch 24](../parts/05-caching/ch24-cache-strategies.md)).

**What they gave up, on purpose:** strict real-time consistency of feeds/counts, and architectural "fashion"
(they skipped exotic tech). **What they bought:** the ability to scale to billions of users and petabytes of
media with a small team, by relentlessly choosing **boring, proven, simple** components.

## 10. Lessons & chapter cross-references

The takeaways — Instagram is the book's case-in-chief for **simplicity and choosing boring technology at
scale**:
- **The media/metadata split is the whole game.** Blobs → object storage + CDN; references + metadata → the
  database; **never blobs in the DB** ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md),
  [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)). The CDN serves the bytes and the bill.
- **Boring technology scales further than the hype admits.** Sharded **Postgres** + **Cassandra** + **Memcached**
  + a **task queue** carried Instagram to enormous scale with a tiny team — *don't* reach for exotic systems to
  feel modern ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md), [Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)).
- **A pragmatic (near-)monolith + small team beats premature microservices** ([Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md))
  — the anti-over-engineering proof.
- **Shard with shard-encoded, time-sortable IDs** so an ID locates its data and orders naturally
  ([Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md), [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)).
- **Read-heavy → precompute feeds + cache aggressively**; same **fan-out** trade-off as Twitter
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
- **Async workers keep uploads fast and absorb spikes** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md),
  [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)).
- **Eventual consistency for feeds/counts; strong durability for media** ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md),
  [Ch 26](../parts/06-scaling-data/ch26-replication.md)).

> **The one-sentence lesson:** Instagram scaled to billions of users and petabytes of media — with a famously
> tiny team — by making the **one essential decision** (media → object storage + CDN, metadata → a sharded
> Postgres) and then **refusing to over-engineer everything else.** It's the book's clearest proof that
> *simplicity is a scaling strategy.*

---
_[Case Studies index](./README.md) | [Book Index](../README.md)_
