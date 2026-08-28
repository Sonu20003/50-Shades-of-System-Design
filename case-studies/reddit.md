---
type: case-study
title: "Reddit - Architecture Deep Dive"
slug: reddit
status: done
last_updated: 2026-06-21
---

# Reddit - Architecture Deep Dive

> **Scale at a glance:** Billions of monthly visits; hundreds of millions of users; millions of communities
> (subreddits); a **deeply read-heavy** site where a single popular post can attract **tens of thousands of
> nested comments** and a flood of votes. The signature challenges: **nested comment trees**, **vote-based
> ranking**, and **bursty "hot" content**.

> ⚠️ **Sources & era.** Based on Reddit's public engineering posts, conference talks, and the (historically
> open-source) codebase. Reddit famously ran for years on a small team and a pragmatic stack
> (Python/Postgres/Cassandra/memcached), evolving toward services later. We describe the **shape and
> reasoning**, not current internal detail. Reddit is the archetypal case study for **comment-tree modeling**
> and **precomputed ranking**.

---

## 1. The problem domain

Reddit is a network of **communities (subreddits)**, each a feed of **posts** (links/text/media), where users
**vote** (up/down) and **comment** — and comments themselves are **threaded**: a comment can reply to a post
*or to another comment*, arbitrarily deep. The product is "communities + voting + threaded discussion," and
its hard problems come from two places the feed systems (Twitter, Instagram) don't have:

Core entities:
- **Subreddit (community)** — a named feed of posts; millions of them.
- **Post** — a link/text/media submission to a subreddit, with a vote score.
- **Comment** — a reply to a post *or another comment* → forms a **tree** of arbitrary depth.
- **Vote** — an up/down on a post or comment; drives **ranking**.
- **User** — subscribes to communities; has a personalized front page.

Two signature challenges:
1. **Nested comment trees.** A viral post can have **tens of thousands of comments**, nested many levels deep,
   and they must be loaded, sorted (by "best"/"top"/"new"/"controversial"), collapsed, and paginated — fast.
   Representing and querying a deep tree in a database is genuinely hard
   ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
2. **Vote-based ranking under bursts.** Listings ("hot," "top," front page) are **ranked by vote score + time**
   via ranking algorithms, and a post can go viral and take **thousands of votes per minute** — a write-heavy
   hot key on the very thing the read path sorts by. Computing rankings live on every read is impossible at
   Reddit's read volume.

The unifying theme, like Instagram: Reddit solved enormous scale for years with a **small team and a
deliberately pragmatic stack** — by **precomputing** the expensive things and **caching** relentlessly.

## 2. Scale & constraints

Orders of magnitude (public figures vary by year; design follows the powers of ten,
[Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)):

| Dimension | Rough magnitude | Design implication |
|-----------|-----------------|--------------------|
| Monthly visits | billions | global, read-heavy → caching + precompute dominate |
| Users / communities | hundreds of millions / millions of subreddits | per-community listings; personalized front page |
| **Read:write ratio** | **extremely read-skewed** (views ≫ votes ≫ posts/comments) | precompute listings & rankings; cache everything |
| Comments per hot post | up to **tens of thousands**, deeply nested | comment-tree modeling + precomputed sort orders |
| Votes on a hot post | **thousands/minute** at peak | vote writes are a hot key; ranking precomputed async |
| Listings | "hot/top/new" per subreddit + personalized front page | precomputed, cached listing of post IDs |
| Latency | listings + comments in a few hundred ms | served from cache / precomputed structures |

The two facts that shape the design: **reads vastly outnumber writes** (so precompute rankings and cache
listings — never sort live), and **hot content is bursty and concentrated** (a front-page post is a hot key
for both votes (write) and views (read) — [Ch 25](../parts/05-caching/ch25-distributed-caching.md)).

## 3. High-level architecture

```mermaid
flowchart TB
    C[Clients: web / mobile] --> EDGE["Edge: CDN + GeoDNS (Ch11/12)"]
    EDGE --> LB["Load balancer (Ch8)"]
    LB --> APP["App servers (Python, stateless) (Ch7/10)"]
    APP --> PG[("PostgreSQL: posts, comments, votes (source of truth) (Ch15)")]
    APP --> CASS[("Cassandra: caches/derived data, vote & listing storage (Ch20)")]
    APP --> MC[("memcached / Redis: hot data, precomputed listings (Ch25)")]
    APP --> Q["Queue (RabbitMQ): vote processing, ranking, comment-tree updates (Ch37)"]
    Q --> WORK["Async workers: recompute listings/rankings, build comment trees, spam/ML"]
    APP --> MEDIA[("Media: object storage + CDN (Ch12)")]
    Q --> SEARCH["Search indexing (Ch31)"]
```

The shape is a classic read-heavy web stack ([Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)
— historically a pragmatic monolith): **stateless Python app servers**
([Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)) behind a load balancer, with
**PostgreSQL** as the source of truth, **Cassandra** and **memcached** holding **precomputed/derived data**,
**queues** (RabbitMQ) driving the async recomputation of listings and rankings, and media in object storage +
CDN. The defining components are the **precomputed listings/rankings** (the read-path optimization for
voting) and the **comment-tree storage** (the read-path optimization for threads).

## 4. Data model & storage choices

A notable, instructive choice: Reddit historically used a **schemaless / "thing"–"data" model on top of
Postgres** — a generic key-value-over-relational approach (a `thing` table + an entity-attribute-value `data`
table) so they could add attributes without schema migrations. It's a pragmatic (if controversial) way to get
flexibility from a relational DB ([Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)'s schemaless
trade-offs, applied *inside* Postgres) — and a reminder that real systems make unglamorous, practical choices.

- **Posts, comments, votes → PostgreSQL** (source of truth, [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)),
  scaled with **read replicas** and **federation/sharding by function**
  ([Ch 26–27](../parts/06-scaling-data/ch26-replication.md), [Ch 29](../parts/06-scaling-data/ch29-polyglot-and-federation.md)).
  Each "thing" (post/comment) has an ID; comments store a **parent ID** (the link to their parent post or
  comment) — that parent pointer is what forms the tree (§5).
- **Cassandra** ([Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)) — used heavily as a
  **persistent cache / derived-data store** for high-volume, query-by-key data (precomputed things, vote data,
  listings) where its write throughput and scalability fit.
- **memcached / Redis** ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)) — the hot cache for
  precomputed **listings** (a subreddit's "hot" page is a cached list of post IDs), rendered fragments, hot
  objects. Reddit is famous for caching *aggressively*.
- **Media** → object storage + CDN ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)) — blobs out of
  the DB, as always ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).

> The recurring book pattern again: **Postgres is the source of truth; listings, rankings, comment-tree sort
> orders, and caches are all derived views** recomputed asynchronously
> ([Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md), [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)).

## 5. The defining problems & their solutions

### 5a. Nested comment trees

**The problem.** A comment replies to a post or to another comment, arbitrarily deep — a **tree**. A hot post
has tens of thousands of comments many levels deep, and the client needs them **sorted** (by "best," "top,"
"new," "controversial"), **collapsed**, and **paginated** ("load more replies"). Querying a deep tree from a
relational DB on every page load is expensive ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).

**The approach.** Store comments with a **parent pointer** (adjacency: each comment row has `parent_id`) — the
canonical, simple tree representation — *but don't traverse the tree live on every read.* Instead,
**precompute the rendered, sorted tree structure** (the order in which comments should appear for each sort
mode) and **cache it**, recomputing asynchronously when comments are added/voted:

```
comment row: { id, post_id, parent_id, body, score, ... }   ← adjacency (parent pointer)

read: don't recursively walk the DB tree per request →
  serve a PRECOMPUTED, CACHED ordering of comment IDs for this post + sort mode,
  then hydrate + lazy-load deep/long branches ("load more comments")
```

So a comment-page read fetches a **precomputed structure** (which comments, in what order, collapsed how) from
cache, hydrates the comment bodies, and the client **lazy-loads** deep or long branches on demand (the "load
more comments" button — you never ship a 20,000-comment tree at once;
[Ch 47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md) pagination). Adding a comment or
a vote enqueues an **async job** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md))
to update the post's cached comment-tree orderings. This turns "traverse + sort a huge tree on every read"
into "serve a cached ordering" — **moving the expensive work off the read path**, the same theme as Twitter's
timelines.

### 5b. Vote-based ranking

**The problem.** Listings ("hot," "top," front page, a subreddit page) are **ranked by score + time** via
ranking formulas (Reddit's "hot" algorithm blends a post's vote score with its age so fresh popular content
rises and decays). A viral post takes **thousands of votes/minute** — and you cannot re-sort all of a
subreddit's posts by recomputing scores **live on every page view** (millions of views).

**The solution — precompute and cache the listings, update them asynchronously:**

```mermaid
flowchart LR
    V[User votes] --> Q[vote queue]
    Q --> W["worker: update post score + recompute affected listings (hot/top/...)"]
    W --> CACHE["cached listing: ordered list of post IDs per subreddit + sort"]
    R[User loads subreddit] --> CACHE
    CACHE -->|already sorted| HYDRATE["hydrate post IDs → posts → render"]
```

- Votes are **processed asynchronously** ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)):
  a vote enqueues a job that updates the post's score and **recomputes the affected precomputed listings**
  (the subreddit's "hot" list, etc.), which are stored as **cached ordered lists of post IDs**
  ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)). Processing votes async also lets Reddit **batch**
  and rate-control them, and apply **vote fuzzing / anti-cheat** (deliberately obscuring exact counts to fight
  manipulation).
- A **read** just fetches the **precomputed, already-sorted listing** from cache and hydrates the post IDs —
  no live ranking computation. The listing is a **materialized view** ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md))
  kept fresh by the vote pipeline.
- This is the same move as the comment tree and Twitter's timeline: **the read path serves precomputed,
  cached structures; the writes (votes) do the ranking work asynchronously.** And vote counts are
  **eventually consistent / approximate** — nobody needs a post's score exact to the integer in real time
  ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)).

## 6. Read & write paths

**Write path (a vote):**
1. Client → edge/LB → app server (authn, rate limiting / anti-abuse —
   [Ch 42](../parts/09-resilience/ch42-rate-limiting.md)/[Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)).
2. App records the vote (source of truth in Postgres) and **enqueues** a vote-processing job
   ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)) — returns immediately (the user
   sees their vote register optimistically).
3. **Async worker** updates the post/comment **score**, recomputes the **affected cached listings/rankings**
   and, for comments, the **comment-tree orderings**, and runs anti-manipulation logic. **Idempotent**
   (re-processing a vote is safe — [Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)).

**Write path (a comment):** record the comment in Postgres (with `parent_id`), enqueue a job to update the
post's cached comment-tree orderings and counts, notify the parent author.

**Read path (a subreddit listing):**
1. Client → edge/LB → app server.
2. Fetch the **precomputed, sorted listing** (ordered post IDs for this subreddit + sort mode) from
   **cache/Cassandra** — no live ranking.
3. **Hydrate** post IDs → post objects (from cache → Postgres), heavily cached
   ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
4. Render (server-side or via API for the app); media loads from the **CDN**. A few hundred ms.

**Read path (a comment page):** fetch the **precomputed comment-tree ordering** for the post + sort mode from
cache, hydrate the visible comments, and **lazy-load** deep/long branches on demand. The personalized **front
page** is the merge of a user's subscribed communities' listings (a fan-in over precomputed per-subreddit
lists, cached).

The pattern is consistent: **reads serve precomputed + cached structures; writes (votes/comments) trigger the
expensive recomputation asynchronously.**

## 7. Caching, feeds & fan-out

Reddit is a **caching-obsessed** architecture ([Ch 23–25](../parts/05-caching/ch23-caching-fundamentals.md))
— it's how a small team served billions of views:
- **Precomputed listings** (per-subreddit "hot/top/new", front page) cached as ordered ID lists — the core
  read-path artifact.
- **Comment-tree orderings** cached per post + sort mode (§5a).
- **Hot objects** (popular posts, hot comments, user data) cached in memcached/Redis; a front-page post is a
  **hot key** for views — cached hard, with stampede protection
  ([Ch 25](../parts/05-caching/ch25-distributed-caching.md)).
- **Rendered fragments / pages** cached where possible; the **CDN** caches media and cacheable responses
  ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)).
- **Vote counts** are hot, high-write, and **approximate/eventually consistent** — handled via the async vote
  pipeline + caching, not a single contended row ([Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)).

The "feed" here is the precomputed listing (per community) and the personalized front page (a merge of
subscribed communities' listings) — analogous to a timeline but ranked by **votes + time** rather than pure
recency.

## 8. Async & data pipelines

The **queue (RabbitMQ) + worker** system ([Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md))
is the engine that keeps the read path fast:
- **Vote processing & ranking recomputation** (§5b) — the highest-volume async work.
- **Comment-tree updates** (§5a) — recompute orderings when comments are added/voted.
- **Spam / anti-abuse / content-moderation ML**, vote-manipulation detection (Reddit fights brigading and
  bots heavily — an integrity problem at the heart of a voting site).
- **Search indexing** ([Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md)) and **analytics / batch
  pipelines** ([Ch 40–41](../parts/08-async-event-driven/ch40-stream-processing.md)) — trending, recommendations,
  community analytics.
- **Notifications** (replies, mentions) delivered async.

Async decoupling means a vote/comment/post returns instantly while the expensive recomputation happens
downstream, and **bursts** (a post hitting the front page → thousands of votes/minute) are **buffered** by the
queue instead of overwhelming the system ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)).

## 9. Failure handling, consistency & trade-offs

- **Eventual consistency for scores/listings/counts** ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)):
  a vote may take a moment to be reflected in rankings; counts are approximate (and **deliberately fuzzed** to
  fight manipulation). This is fine — exact, real-time vote scores aren't worth the cost
  ([Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)). Core content (the post/comment text) is
  strongly consistent in Postgres.
- **Graceful degradation** ([Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)): under load
  (a huge event, a site-wide spike), Reddit can serve **slightly staler listings**, degrade ranking freshness,
  or defer non-critical processing — keeping "read the content" alive. The CDN/caches shield the origin and
  buffer spikes.
- **The hot-content burst** is the core stress: a front-page post is simultaneously a **read hot key** (views)
  and a **write hot key** (votes/comments). Caching handles the reads; the async vote pipeline + batching
  handle the writes ([Ch 25](../parts/05-caching/ch25-distributed-caching.md), [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
- **Redundancy & resilience** — stateless app fleet ([Ch 7–8](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)),
  replicated Postgres + Cassandra ([Ch 26](../parts/06-scaling-data/ch26-replication.md)), idempotent async
  workers ([Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)); listings/trees/caches are
  **rebuildable** from Postgres (derived data, [Ch 24](../parts/05-caching/ch24-cache-strategies.md)). Reddit's
  historical scaling pains (the database under load) are a real-world lesson in why caching + precomputation +
  replicas are load-bearing.

**What they gave up, on purpose:** real-time exact vote scores and ranking, and architectural fashion.
**What they bought:** the ability to serve billions of views of vote-ranked content and giant comment trees,
with a small team, by **precomputing and caching everything expensive.**

## 10. Lessons & chapter cross-references

The takeaways:
- **Comment trees: store with parent pointers (adjacency), but precompute + cache the rendered/sorted tree and
  lazy-load deep branches** — don't traverse a huge tree live on every read
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md)).
- **Vote ranking: precompute and cache listings; process votes asynchronously and recompute rankings
  off the read path** — the read serves an already-sorted materialized view
  ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../parts/05-caching/ch25-distributed-caching.md),
  [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)).
- **Hot content is a read *and* write hot key** — caching for reads, async/batched processing for writes
  ([Ch 25](../parts/05-caching/ch25-distributed-caching.md), [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
- **Cache obsessively; precompute the expensive things.** A small team served billions of views by making the
  read path serve cached, precomputed structures ([Ch 23–25](../parts/05-caching/ch23-caching-fundamentals.md)).
- **Pragmatic, boring stack** (Python, Postgres, Cassandra, memcached, queues) — even the unglamorous
  schemaless-on-Postgres "thing/data" model — scaled enormously
  ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md), [Ch 20–21](../parts/04-data-foundations/ch20-nosql-landscape.md)).
- **Eventual consistency for scores/counts** (even deliberate fuzzing) — strong consistency isn't needed for a
  vote score ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)).
- **Integrity is a first-class problem** — vote manipulation/spam/moderation ML is core to a voting/community
  site, not an afterthought ([Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)).

> **The one-sentence lesson:** Reddit serves vote-ranked listings and massive nested comment trees at billions
> of views by **precomputing and caching every expensive structure** (listings, rankings, comment orderings)
> and doing the ranking/tree work **asynchronously off the read path** — the same "move work off the read"
> playbook as Twitter and Instagram, applied to voting and threads.

---
_[Case Studies index](./README.md) | [Book Index](../README.md)_
