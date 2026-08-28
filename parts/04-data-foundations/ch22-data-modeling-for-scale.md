---
type: chapter
chapter: 22
part: "IV - Data Storage Foundations"
title: "Data Modeling for Scale"
slug: data-modeling-for-scale
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, indexing-deep-dive, nosql-landscape, choosing-a-datastore]
---

# Chapter 22 - Data Modeling for Scale

> **The one-line promise:** After this chapter you'll be able to model data around the *queries* you
> need rather than the entities you have, decide when to denormalize and how to keep duplicated data
> consistent, and avoid the modeling mistakes (unbounded rows, hot keys, fan-out traps) that quietly
> cap a system's scale.

---

## 1. Why this matters

Most scaling problems are actually **data-modeling problems wearing a costume.** A "slow database"
is often a schema that forces expensive joins; a "we need to shard" is often a model that put a
celebrity and a casual user in the same unbounded row; a "the feed is slow" is almost always a
fan-out decision made implicitly instead of deliberately. You can throw replicas, caches, and bigger
boxes at a bad model and it will still eventually fall over — because **the model determines what's
cheap and what's expensive, and no amount of infrastructure changes that.**

The mental shift this chapter demands is the hardest one for engineers raised on relational
normalization: at scale, you stop modeling around **entities** ("here are my nouns: users, orders,
products") and start modeling around **access patterns** ("here is every query my app runs, and here's
a layout that makes each one cheap"). In a normalized relational world you model the data and let the
query planner figure out access; in the high-scale and NoSQL world you do the opposite — you know the
queries first and shape the data so each query is a simple, local read. This is **query-first
modeling**, and it's the bridge from "I picked a datastore" ([Ch 21](ch21-choosing-a-datastore.md)) to
"my system scales." It also sets up everything in Part VI (partitioning, sharding) — because *how you
model* decides *how you can shard*.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Model around **access patterns / queries**, not just entities.
- [ ] Decide **when to normalize vs denormalize**, and quantify the trade.
- [ ] Keep **denormalized/duplicated data consistent** (sync strategies, accepting staleness).
- [ ] Avoid modeling anti-patterns: **unbounded rows/partitions, hot keys, unbounded fan-out, large blobs in rows**.
- [ ] Choose a **primary/partition key** that distributes load and supports your queries.
- [ ] Model one-to-many and many-to-many relationships for both relational and NoSQL stores.

## 3. Core concepts

- **Entity-first modeling** — design tables from the domain's nouns and their relationships, normalized
  ([Ch 15](ch15-relational-and-acid.md)); the relational default.
- **Query-first (access-pattern) modeling** — enumerate the exact reads/writes the app performs, then
  design storage so each is a cheap, local operation; the NoSQL/scale default.
- **Denormalization** — deliberately storing redundant copies of data to avoid joins/lookups at read
  time, trading write complexity and consistency for read speed.
- **Aggregate** — a cluster of related data treated as a unit (an order + its line items), often stored
  together (document/wide-column) so it's read/written in one operation.
- **Partition/shard key** — the field that decides which partition a row lives on
  ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)); determines load distribution and
  which queries are local.
- **Hot key / hot partition** — a single key/partition that receives a disproportionate share of
  traffic, bottlenecking the system (the celebrity problem).
- **Fan-out** — one write propagating to many places (e.g. a post copied into millions of followers'
  feeds) — fan-out-on-write — or one read gathering from many (fan-out-on-read).
- **Materialized view** — a precomputed, stored result of a query, refreshed periodically or on write.

## 4. Deep dive

### 4.1 The core shift: model the queries, not the nouns

Start by writing down **every access pattern**: "get a user's profile by id," "list a user's last 20
orders newest-first," "show a post with its author and top comments," "count likes on a post." These
are the workload. Now design storage so each one is cheap.

- In a **normalized relational** model, you store each fact once and rely on **joins + indexes**
  ([Ch 17](ch17-indexing-deep-dive.md), [Ch 19](ch19-query-optimization-pooling.md)) to assemble
  answers. This is flexible (new queries need no remodeling) and correct (no duplicate data to keep in
  sync) — and on a single node, indexed joins are cheap.
- At **scale** (or in NoSQL), joins across huge/sharded tables get expensive or impossible, so you
  **pre-assemble** the answer: store data in the shape the query wants, even if that means duplicating
  it. The query becomes a single key lookup instead of a multi-table join.

> **The trade in one line:** normalized = *write once, assemble on read* (flexible, join cost).
> denormalized = *assemble on write, read in one shot* (fast reads, duplication + sync cost). You're
> moving work from **read time** to **write time** — which is usually a win because most systems read
> far more than they write ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)), and writes can
> be done asynchronously.

### 4.2 When to denormalize (and when not to)

Denormalize **deliberately**, when reads dominate and the join is hot:

**Denormalize when:**
- A read is on the hot path and requires expensive joins/aggregations every time.
- The read:write ratio is high (you pay the duplication cost on rare writes, win on frequent reads).
- The data is at a scale where joins don't fit on one node.
- The duplicated data is relatively stable or can tolerate brief staleness.

**Stay normalized when:**
- Writes are frequent and the duplicated data changes often (sync cost dominates).
- The data must be strongly consistent and you can't tolerate stale copies.
- Query patterns are still evolving (normalization keeps options open —
  [Ch 21](ch21-choosing-a-datastore.md)).
- You're on a single relational node where indexed joins are already cheap (don't denormalize
  prematurely!).

A common middle path: keep the **normalized source of truth** and add **denormalized read models /
materialized views / caches** derived from it — you get correctness *and* fast reads, at the cost of a
refresh pipeline (this is the seed of **CQRS**,
[Ch 39](../08-async-event-driven/ch39-eda-event-sourcing-cqrs.md), and caching, Part V).

### 4.3 Keeping duplicated data consistent

The moment you duplicate data, you own a consistency problem: when the source changes, every copy must
update, or they drift. Strategies, from strongest to loosest:

- **Synchronous update in one transaction** (same DB): update the source and the copy together
  atomically. Simple and correct, but only works within one database/node and adds write cost.
- **Asynchronous propagation** (events/CDC): update the source, emit an event, and update copies in the
  background ([Ch 30 — CDC & Outbox](../06-scaling-data/ch30-cdc-and-outbox.md),
  [Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)). Scales across stores; copies
  are **eventually consistent** (brief staleness).
- **Periodic rebuild:** recompute the denormalized view on a schedule (batch,
  [Ch 41](../08-async-event-driven/ch41-batch-and-pipelines.md)). Simplest; staleness up to the
  interval.
- **Accept staleness:** for data where "a few seconds old" is fine (follower counts, view counts), just
  let it lag.

The cardinal sin here is the **dual write**: updating two systems with two separate writes and hoping
both succeed — if the second fails, they diverge silently. The outbox pattern and CDC exist precisely
to make this safe ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)); we flag it here because *data
modeling is where you decide whether you'll need them.*

### 4.4 Modeling relationships

**One-to-many** (a user has many orders):
- *Relational:* a `user_id` foreign key on `orders`; join to assemble. Default and fine.
- *Document:* embed the "many" inside the "one" **if it's bounded and read together** (order + its line
  items as one document). **Don't embed unbounded collections** (§4.5).
- *Wide-column:* model the "many" as rows within a partition keyed by the "one" (e.g. partition by
  `user_id`, clustering by `order_date`) so "a user's orders" is one partition read.

**Many-to-many** (users ↔ groups):
- *Relational:* a join table (`user_groups`). Clean and queryable both directions.
- *NoSQL:* you often **duplicate** the relationship in *both* directions (a `groups` list on the user
  *and* a `members` list on the group) so each direction is a local read — accepting the dual-maintenance
  cost. Query-first modeling in action.

### 4.5 The modeling anti-patterns that cap scale

These are the silent killers — model around them from day one:

- **Unbounded rows / partitions.** A row or partition that grows without limit (all of a celebrity's
  followers in one row; all events ever in one partition) becomes a giant hot object that won't fit,
  won't cache, and bottlenecks reads/writes. **Bound your partitions** — e.g. partition feeds by
  `(user_id, time_bucket)` so no single partition grows forever. In wide-column stores this is the #1
  modeling rule.
- **Hot keys (the celebrity problem).** When load concentrates on one key — a celebrity's profile, a
  viral post, a popular product — that key's partition saturates while others idle. Mitigations: cache
  the hot key hard (Part V), **split/shard the hot key** (e.g. `post_id:shard_n` for a counter), or
  special-case celebrities (the hybrid fan-out in the [Twitter case study](../../case-studies/twitter-x.md)).
  Choosing a high-cardinality, evenly-distributed key avoids most hot keys
  ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
- **Unbounded fan-out.** Fan-out-on-write (copy a post into every follower's feed) is great until
  someone has 100M followers and one post triggers 100M writes. The fix is a **hybrid** model: fan-out
  for normal users, fan-out-on-read (pull) for celebrities — *a modeling decision*, examined fully in
  the [Twitter/X](../../case-studies/twitter-x.md) and [Instagram](../../case-studies/instagram.md)
  case studies.
- **Large blobs in rows.** Storing images/videos/big documents inline in a DB row bloats it, kills
  cache locality, and slows every scan ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md):
  media ≈ 1000× metadata). **Store blobs in object storage + CDN, keep only a reference in the DB**
  ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).
- **Over-embedding (document stores).** Embedding everything into one giant document seems convenient
  until the document grows unbounded or you need to update one nested field under heavy concurrency.
  Embed bounded aggregates read together; reference the rest.
- **Modeling for queries you don't run.** Denormalizing/duplicating for hypothetical access patterns
  adds write cost and consistency risk for no benefit. Model the queries you *actually* have
  ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).

### 4.6 Choosing the primary / partition key

The key is the most consequential modeling decision because it sets both **distribution** and **which
queries are local**:
- **Distribution:** high cardinality + even access → balanced load. Low cardinality or skewed access →
  hot partitions (§4.5).
- **Query locality:** the key should match your dominant access pattern so common queries hit one
  partition. "Get a user's orders" wants `user_id` as the partition key.
- **Write pattern:** monotonic keys (timestamps, auto-increment) concentrate writes on one partition
  (a hot "latest" partition); random/hashed keys spread writes but scatter range scans
  ([Ch 16](ch16-storage-engines.md), [Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
- **Compound keys** let you have both: partition by something distributing (e.g. `user_id`) and cluster
  by something ordering (e.g. `created_at`) for local range scans within the partition.

Because the partition key is **very expensive to change** after data exists (you must rewrite/redistribute
everything — [Ch 20](ch20-nosql-landscape.md)'s war story), get it right up front by modeling from your
access patterns.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | **Normalize** (3NF), use FKs and joins, let indexes do the work. Don't denormalize — it's premature. Keep blobs out of rows from day one. | A few hot, join-heavy read paths start to dominate latency as data grows. |
| 🟡 **Growth** | 100s–1,000s req/s | Identify hot read paths; add **denormalized read models / materialized views / caches** for them (keep the normalized source of truth). Choose keys with distribution in mind. | Duplicated data drifts (need sync); single-node joins on big tables get slow; partition keys matter now. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Query-first modeling** for hot domains; denormalize deliberately with **async sync (CDC/events)**; bound partitions; handle hot keys and fan-out explicitly; pick shard keys for locality + distribution ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)). | Cross-shard queries, dual-write consistency ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)), fan-out at celebrity scale. |
| 🔴 **Hyperscale** | global, millions QPS | Data modeled entirely around access patterns; per-query precomputed views; hybrid fan-out; sharded counters and CRDTs ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)) for hot keys; the model *is* the architecture (see [case studies](../../case-studies/README.md)). | The model's limits are the system's limits; remodeling at this scale is a massive migration. |

## 6. Trade-offs & decision guide

- **Normalized vs denormalized (the central trade).** Normalized = no duplication, no anomalies,
  flexible queries, but join cost. Denormalized = fast single-shot reads, but duplicated data to keep
  in sync and reduced flexibility. **Normalize first; denormalize specific hot paths with eyes open.**
- **Read time vs write time.** Denormalization moves work from read to write. Worth it when reads ≫
  writes and writes can be async; not worth it when writes are frequent and the copied data changes
  constantly.
- **Strong vs eventual consistency of copies.** Synchronous (same-txn) copies are consistent but limited
  to one DB and add write latency; async copies (CDC/events) scale across stores but are eventually
  consistent. Match to what the data tolerates ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Flexibility vs scale.** Normalized/relational keeps unknown future queries cheap; query-first/
  denormalized maximizes scale for *known* queries but resists new ones. Bias to flexibility while
  requirements move; commit to query-first once patterns are stable and scale demands it.
- **Embedding vs referencing (documents).** Embed bounded aggregates read together (one read, atomic
  update); reference unbounded or independently-changing data. Over-embedding creates unbounded docs.

**Decision guide:**
1. Start **normalized**; rely on indexed joins. Keep blobs in object storage.
2. Find the **actual access patterns**; for hot, join-heavy reads, add a **denormalized view/cache**
   over the normalized source.
3. Keep copies in sync via **same-txn** (one DB) or **async CDC/events** (across stores); never bare
   dual-writes.
4. Choose **partition keys** for even distribution *and* query locality; **bound partitions**;
   special-case **hot keys** and **fan-out**.
5. Don't model for queries you don't run.

## 7. Failure modes & war stories

- **The unbounded partition.** A feed system stored each user's entire timeline in one ever-growing
  partition; popular users' partitions ballooned, blew past size limits, couldn't be cached, and
  bottlenecked the cluster. Bounding by `(user_id, time_bucket)` fixed it. Unbounded rows/partitions
  are the most common wide-column modeling failure.
- **The celebrity hot key.** A view-count/like-count lived on a single row per item; a viral item drove
  millions of concurrent increments to one row, serializing on it and melting the shard. Sharded
  counters (`item:shard_n`, summed on read) or pushing the counter into Redis spread the load
  ([Ch 25](../05-caching/ch25-distributed-caching.md), [Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- **Fan-out-on-write at celebrity scale.** Copying every post into all followers' feeds worked until a
  celebrity with tens of millions of followers posted, triggering a write storm that lagged the whole
  pipeline. The hybrid pull-for-celebrities model is the standard fix
  ([Twitter case study](../../case-studies/twitter-x.md)).
- **Blobs in the database.** A team stored user-uploaded images as `bytea`/BLOB columns "for
  simplicity"; the table hit terabytes, backups took a day, replication lagged, and every query slowed.
  Moving blobs to object storage + CDN and keeping only URLs in the DB was the cure
  ([Ch 15](ch15-relational-and-acid.md)).
- **Denormalization drift via dual write.** A denormalized `author_name` copied onto posts was updated
  with a separate write from the source; the second write sometimes failed, leaving posts showing stale
  names — and nobody noticed for months. CDC/outbox-driven updates would have kept them consistent
  ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Premature denormalization.** A team denormalized aggressively on a single Postgres node "for
  performance," creating a web of duplicated data and sync bugs — when indexed joins on that node were
  already sub-millisecond. They added consistency risk for a problem they didn't have. Normalize until
  a *measured* read path demands otherwise.
- **Partition key you can't change.** A wide-column table was keyed by something that turned out not to
  match the dominant query; serving that query meant full scans, and changing the key required rewriting
  all the data. The expensive lesson: model the partition key from access patterns *before* loading
  data.

## 8. Summary & cheat sheet

- Most "scaling problems" are **data-modeling problems**: the model decides what's cheap and what's
  expensive; infrastructure can't fix a bad model.
- The shift at scale: from **entity-first** (model nouns, normalize, join) to **query-first** (enumerate
  access patterns, shape data so each query is a cheap local read).
- **Normalized = write once, assemble on read** (flexible, join cost). **Denormalized = assemble on
  write, read in one shot** (fast reads, duplication + sync cost) — moving work from **read time to
  write time**, usually a win because reads ≫ writes. **Normalize first; denormalize hot paths
  deliberately.**
- Keep duplicated data consistent via **same-transaction** (one DB) or **async CDC/events** (across
  stores) — **never bare dual-writes** ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). A common
  pattern: normalized source of truth + denormalized read models/caches.
- Avoid the scale-capping anti-patterns: **unbounded rows/partitions**, **hot keys (celebrity)**,
  **unbounded fan-out**, **blobs in rows** (→ object storage), **over-embedding**, and **modeling for
  queries you don't run**.
- The **partition/primary key** is the most consequential and least changeable choice — pick for
  **even distribution + query locality**, bound partitions, special-case hot keys.

### Quick card

```
model the QUERIES, not the nouns. normalized (write once, join on read) ↔ denormalized (assemble on write, read in one shot)
denormalize when: reads ≫ writes, hot join, copies stable/stale-ok. stay normalized when: writes churn the copy, need strong consistency, queries still evolving.
keep copies in sync: same-txn (1 DB) | async CDC/events (cross-store) — NEVER bare dual-write
anti-patterns: UNBOUNDED rows/partitions · HOT KEY (celebrity) · unbounded FAN-OUT · BLOBs in rows (→ object store) · over-embedding · modeling for unused queries
partition key = distribution + query locality + bounded; very costly to change → choose from access patterns first
pattern: normalized source of truth + denormalized read models/caches (→ CQRS, Part V/VIII)
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — data models, normalization, and the read-vs-write
  trade-offs.
- AWS, *"DynamoDB single-table design"* (Alex DeBrie, *The DynamoDB Book*) — the definitive guide to
  access-pattern-first modeling in a NoSQL store.
- Cassandra data modeling docs ("model around your queries," partition sizing) — the canonical
  wide-column modeling rules.
- "Designing Instagram / Designing Twitter" engineering write-ups — fan-out and feed modeling at scale
  (and our [case studies](../../case-studies/README.md)).
- Next: Part V ([Ch 23 — Caching Fundamentals](../05-caching/ch23-caching-fundamentals.md)) — the other
  half of making reads fast, layered on top of a good model.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 21 — Choosing a Datastore: A Decision Framework](ch21-choosing-a-datastore.md) | Next: [Ch 23 — Caching Fundamentals & the Memory Hierarchy](../05-caching/ch23-caching-fundamentals.md) | [Index](../../README.md)_
