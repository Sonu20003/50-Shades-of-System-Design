---
type: chapter
chapter: 29
part: "VI - Scaling the Data Tier"
title: "Polyglot Persistence & Database Federation"
slug: polyglot-and-federation
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [choosing-a-datastore, partitioning-and-sharding]
---

# Chapter 29 - Polyglot Persistence & Database Federation

> **The one-line promise:** After this chapter you'll know how to split your data across the *right
> store per job* (polyglot persistence) and across *separate databases per function* (federation) —
> the scaling move that usually comes **before** sharding a single table — along with the real cost:
> you now own consistency across systems that don't share a transaction.

---

## 1. Why this matters

[Chapter 27](ch27-partitioning-and-sharding.md) showed how to split *one huge table* across nodes —
powerful but painful. But there's a gentler, earlier move most teams should reach for first: instead of
splitting one dataset by *rows* (sharding), split your data by *function* — put different **kinds** of
data in different **databases**, each chosen for its job. Your transactional core stays in Postgres,
your sessions and hot reads live in Redis, your metrics go to a time-series DB, your search lives in
Elasticsearch, your event log in Kafka. This is **polyglot persistence** ("the right tool for each
job," [Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)) and its structural cousin **database
federation** (splitting databases by function/domain). It relieves the single database — fewer tables,
fewer competing workloads, independent scaling — usually *before* you need the heavy machinery of
sharding.

It's also the natural data architecture of microservices ("database per service"), and it's how every
large system actually stores data: not one magnificent database, but a constellation of specialized
ones. The catch — and it's the throughline of this whole part — is that the moment your data spans
multiple stores, **you own the consistency between them**, with no transaction to span them. Keeping the
search index in sync with the database, the cache coherent with the source, the read model matching the
write model — these become *your* problem ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md),
[Ch 24](../05-caching/ch24-cache-strategies.md)), and they're exactly what [Chapter 30](ch30-cdc-and-outbox.md)
exists to solve. This chapter is about doing polyglot/federation deliberately, getting its benefits
without drowning in its consistency tax.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Define **polyglot persistence** and **database federation (functional partitioning)** and distinguish both from sharding.
- [ ] Apply the **scaling ladder**: optimize → cache → replicate → **federate/split by function** → shard.
- [ ] Map data domains to the right store (transactional, cache, search, analytics, blobs, events).
- [ ] Reason about the cost: **cross-store consistency, no distributed transactions, operational overhead**.
- [ ] Connect federation to **microservices' "database per service"** and its trade-offs.
- [ ] Decide when polyglot/federation is worth it — and when one boring database still wins.

## 3. Core concepts

- **Polyglot persistence** — using **multiple, different database technologies**, each for the data and
  access pattern it fits best ([Ch 20–21](../04-data-foundations/ch20-nosql-landscape.md)).
- **Database federation (functional partitioning)** — splitting data across **separate databases by
  function/domain** (e.g. users DB, orders DB, analytics DB), often the *same* technology, sometimes
  different.
- **Functional vs horizontal partitioning** — *functional* (federation) splits by **table/domain**;
  *horizontal* (sharding, [Ch 27](ch27-partitioning-and-sharding.md)) splits **one table's rows** across
  nodes. Complementary.
- **Database per service** — the microservices pattern where each service owns its own database; no
  other service touches it directly ([Ch 45](../10-architecture-delivery/ch45-monolith-vs-microservices.md)).
- **Source of truth** — the authoritative store for a piece of data; other stores hold **derived**
  copies (indexes, caches, read models).
- **Cross-store consistency** — keeping derived stores in sync with the source without a shared
  transaction (the dual-write problem, [Ch 30](ch30-cdc-and-outbox.md)).

## 4. Deep dive

### 4.1 Three ways to split data (and how they compose)

```
FEDERATION (functional)         SHARDING (horizontal)            POLYGLOT (by technology)
split by TABLE/DOMAIN           split ONE table's ROWS            split by DATA MODEL fit
┌────────┐ ┌────────┐           ┌───────┐┌───────┐┌───────┐      Postgres ─ transactions
│users DB│ │orders DB│          │users  ││users  ││users  │      Redis ──── cache/sessions
└────────┘ └────────┘           │A–H    ││I–P    ││Q–Z    │      Elastic ── search
                                └───────┘└───────┘└───────┘      Timescale ─ metrics
                                                                  S3 ─────── blobs
                                                                  Kafka ──── event log
```

- **Federation** relieves a database by moving *whole tables/domains* to *separate databases* — each
  smaller, with its own workload, scalable independently. Same or different technology.
- **Sharding** splits *one* big table's rows ([Ch 27](ch27-partitioning-and-sharding.md)).
- **Polyglot** picks a *different technology* per data type's access pattern.

These **compose**: a real system federates by domain, picks polyglot technologies per domain, and shards
the few domains that individually outgrow a node. The point: **you have a whole toolbox of "split"
moves, and federation/polyglot are usually cheaper and earlier than sharding.**

### 4.2 The canonical polyglot map

Most large systems converge on a similar constellation — each store doing what it's best at
([Ch 20](../04-data-foundations/ch20-nosql-landscape.md)):

| Data / job | Store | Why |
|------------|-------|-----|
| Core transactional data (users, orders, money) | **Relational (Postgres)** | ACID, joins, correctness ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) |
| Cache / sessions / counters | **Redis** | sub-ms KV, data structures (Part V) |
| Full-text / relevance search | **Elasticsearch / OpenSearch** | inverted index ([Ch 31](ch31-search-at-scale.md)) |
| Metrics / monitoring | **Time-series (Prometheus/Timescale)** | range+aggregate over time ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)) |
| High-write feeds / events | **Wide-column (Cassandra)** | massive writes, partition-key queries ([Ch 16](../04-data-foundations/ch16-storage-engines.md)) |
| Media / files / backups | **Object storage (S3)** + CDN | cheap durable blobs ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)) |
| Event log / streams | **Kafka** | the durable log, source of derived data ([Ch 38](../08-async-event-driven/ch38-the-log-kafka.md)) |
| Recommendations / fraud (relationships) | **Graph (Neo4j)** | traversals ([Ch 20](../04-data-foundations/ch20-nosql-landscape.md)) |
| Analytics / reporting | **Data warehouse / lakehouse** | OLAP scans, separate from OLTP ([Ch 41](../08-async-event-driven/ch41-batch-and-pipelines.md)) |

A crucial special case: **separate OLTP from OLAP.** Don't run heavy analytical queries against your
transactional database — they contend for resources and lock things up ([Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)'s
noisy-neighbor). Replicate/ETL transactional data into a **warehouse** ([Ch 41](../08-async-event-driven/ch41-batch-and-pipelines.md))
for analytics. This OLTP/OLAP split is the most common and valuable federation move.

### 4.3 Where federation sits on the scaling ladder

Federation/polyglot is a *middle* rung — cheaper than sharding, reached after the basics
([Ch 27](ch27-partitioning-and-sharding.md)'s ladder):

```
1. Optimize (indexes, queries)         ← cheapest
2. Cache (offload reads)
3. Replicate (read replicas, HA)
4. FEDERATE / go POLYGLOT  ← split by function; move analytics/search/sessions OUT of the core DB  ← THIS CHAPTER
5. Shard (split one table's rows)      ← most painful, last resort
```

The reason federation comes before sharding: moving "search" to Elasticsearch and "metrics" to a TSDB
and "sessions" to Redis can *dramatically* relieve your primary database — removing whole workloads —
**without** the cross-shard query/transaction pain of horizontal sharding. Often, federating away the
heavy non-transactional workloads is enough, and you never have to shard the transactional core at all.

### 4.4 The cost: consistency across stores

Here's the bill, and it's the same bill that runs through this whole part: **the moment data lives in
two stores, you lose the single-node transaction that kept them in sync.** Concretely:
- **No cross-store transactions.** You can't atomically "write to Postgres AND update Elasticsearch AND
  invalidate Redis" — there's no transaction spanning them. If one succeeds and another fails, they
  diverge (the **dual-write problem**, [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md),
  [Ch 30](ch30-cdc-and-outbox.md)).
- **Derived stores drift.** Your search index, cache, and read models are *copies* of the source of
  truth; keeping them current is now an explicit pipeline, not a free guarantee.
- **No cross-store joins.** Data in Postgres and data in Cassandra can't be joined by the database; you
  join in the application or pre-combine.
- **Operational multiplication.** Each store is another system to deploy, monitor, back up, secure,
  patch, and learn ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)'s complexity budget).
  Five datastores = five on-call runbooks.

The disciplined answer: pick **one source of truth** per piece of data; treat the other stores as
**derived** and keep them in sync via **asynchronous, log-driven propagation** (CDC / events / the
outbox pattern, [Ch 30](ch30-cdc-and-outbox.md)) rather than fragile dual-writes; and accept that
derived stores are **eventually consistent** with the source. This is the same "normalized source of
truth + derived read models" pattern from [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)
and [Ch 24](../05-caching/ch24-cache-strategies.md), now at the database level — and it's the seed of
**CQRS** ([Ch 39](../08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)).

### 4.5 Federation and microservices: database per service

When you split a system into microservices ([Ch 45](../10-architecture-delivery/ch45-monolith-vs-microservices.md)),
each service **owns its own database** and no other service touches it directly — federation taken to its
logical extreme, aligned with team/service boundaries. Benefits: services scale, deploy, and choose
technology independently (a true polyglot estate). Costs (steep): there's **no joining across service
databases** (you call the owning service's API or maintain a local denormalized copy fed by events), and
**no distributed transactions** across services (you use **sagas** with compensation,
[Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)). This is why microservices are
fundamentally a *data* decision, and why splitting a database is often the hardest part of splitting a
monolith — covered fully in [Ch 45](../10-architecture-delivery/ch45-monolith-vs-microservices.md).

### 4.6 Anti-patterns: the shared database and the integration database

Two traps:
- **The shared database.** Multiple services reading/writing the *same* tables directly couples them at
  the schema level — one service's migration breaks others, and no one owns the data. It defeats the
  point of service boundaries. Each service should own its data and expose it via an API/events.
- **The integration database.** Using a database as the integration point between systems (System A
  writes, System B reads the same tables) creates the same hidden coupling and is brittle. Integrate via
  **APIs and events**, not by sharing a schema.

Both are the easy-but-wrong shortcut; the right path is clear ownership + asynchronous, event-driven
sync.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | **One database** for everything (maybe + Redis cache). Polyglot/federation here is premature complexity. | One workload (analytics, search, a write firehose) starts contending with the rest in the single DB. |
| 🟡 **Growth** | 100s–1,000s req/s | **Federate the obvious wins:** move analytics to a warehouse/replica, search to Elasticsearch, sessions/cache to Redis, metrics to a TSDB — relieving the core DB. First real polyglot. | Cross-store consistency (search/cache drift); dual-writes; operational overhead of multiple stores. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Deliberate polyglot estate; **CDC/event-driven sync** keeps derived stores current ([Ch 30](ch30-cdc-and-outbox.md)); OLTP/OLAP firmly separated; shard the few domains that individually need it. | Many stores to operate; cross-store consistency at scale; eventual-consistency reasoning; data governance. |
| 🔴 **Hyperscale** | global, millions QPS | Database-per-service across many teams; the right specialized store per domain, each scaled; everything fed by a central log/CDC pipeline; data platform team owns the constellation. | Coordinating consistency and governance across dozens of stores; cost and data lineage dominate. |

## 6. Trade-offs & decision guide

- **Federation/polyglot vs one database.** One DB is simplest (joins, transactions, one runbook);
  polyglot fits each job better and scales independently, at the cost of cross-store consistency and
  operational multiplication. **Stay single as long as you can; split by function before sharding by
  row.**
- **Federation before sharding.** Splitting by *function* (move search/analytics/sessions out) is
  usually cheaper and earlier than splitting one table by *rows*; it often removes the need to shard the
  transactional core at all. Reach for it first.
- **Best-fit store vs operational cost.** Each specialized store is better at its job *and* another
  system to run. Add a store only when a workload genuinely justifies it; don't collect databases
  ([Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)'s résumé-driven trap).
- **Consistency: source of truth + derived, async.** Pick one authoritative store per datum; sync
  derived stores via **CDC/events**, not dual-writes; accept eventual consistency for derived data. This
  is the only sane way to run polyglot at scale ([Ch 30](ch30-cdc-and-outbox.md)).
- **Service ownership vs shared schema.** Database-per-service with API/event integration scales teams;
  a **shared/integration database** couples them and rots — avoid it.

**Decision guide:**
1. Single DB contended by mixed workloads? → **federate the heavy non-transactional ones out**
   (analytics → warehouse, search → ES, sessions/cache → Redis, metrics → TSDB) **before** sharding.
2. A data domain fits a different model better? → **polyglot** that domain (graph, wide-column, TSDB).
3. Multiple stores now? → designate **one source of truth** per datum; sync derived stores via
   **CDC/events** ([Ch 30](ch30-cdc-and-outbox.md)); never bare dual-writes; never a **shared DB**.
4. Microservices? → **database per service**, integrate by **API + events**, transactions via **sagas**
   ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)).
5. Don't add a store you can't operate, or that no workload justifies.

## 7. Failure modes & war stories

- **Analytics melting the production DB.** A team ran heavy reporting queries against the transactional
  Postgres; the analytical scans locked tables and starved user requests of resources, causing latency
  spikes every time finance ran a report. Federating analytics to a read replica / warehouse (OLTP/OLAP
  split) fixed it — the most common and valuable federation move.
- **Search index drift (dual-write).** The app wrote to Postgres and *separately* to Elasticsearch; when
  the ES write failed (or the process crashed between the two), the index silently diverged from the DB,
  so search returned stale/missing/ghost results. CDC-driven indexing from the DB log
  ([Ch 30](ch30-cdc-and-outbox.md)) made the index a reliable derived view.
- **The shared database coupling.** Two "independent" services read and wrote the same tables; a schema
  migration by one team broke the other in production, and nobody owned the data. Establishing clear
  ownership (one service owns the table, others use its API/events) untangled them.
- **Database collection (résumé-driven polyglot).** A team adopted six datastores for a modest app;
  operational overhead (backups, monitoring, patching, expertise) ballooned and consistency bugs
  multiplied — for capabilities they didn't need. Consolidating back to Postgres (+ Redis) was a relief.
  Polyglot is justified **per workload**, not per technology you want to learn
  ([Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)).
- **Cross-store "transaction" that wasn't.** An operation updated Postgres, Redis, and Elasticsearch as
  three separate writes, assuming all-or-nothing; a mid-sequence failure left the three stores in three
  different states with no rollback. There is no transaction across stores — design for partial failure
  with idempotent, event-driven sync ([Ch 30](ch30-cdc-and-outbox.md)).

## 8. Summary & cheat sheet

- **Polyglot persistence** = the right **store technology per job**; **federation (functional
  partitioning)** = splitting data across **separate databases by function/domain**. Both differ from
  **sharding** (splitting one table's rows) — and they **compose**.
- On the scaling ladder, **federate/go polyglot *before* you shard**: moving search, analytics,
  sessions, and metrics *out* of the core DB relieves it without cross-shard pain — and often removes the
  need to shard the transactional core at all.
- The **canonical map:** Postgres (transactions), Redis (cache/sessions), Elasticsearch (search),
  TSDB (metrics), Cassandra (feeds), S3+CDN (blobs), Kafka (event log), warehouse (analytics). **Always
  separate OLTP from OLAP.**
- The **cost is cross-store consistency**: no cross-store transactions/joins, derived stores drift, and
  operational multiplication. Manage it with **one source of truth + derived stores synced via
  CDC/events** (not dual-writes), accepting **eventual consistency** for derived data
  ([Ch 30](ch30-cdc-and-outbox.md)).
- **Microservices = database per service** (federation by team), integrated via **API + events**, with
  **sagas** for cross-service transactions ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)).
- **Avoid** the **shared/integration database** (hidden coupling) and **database collection** (polyglot
  without justification). Add a store only when a workload demands it and you can operate it.

### Quick card

```
FEDERATION = split by FUNCTION/domain (separate DBs) | POLYGLOT = best STORE per job | SHARDING = split one table's ROWS. they compose.
LADDER: optimize → cache → replicate → FEDERATE/polyglot (move search/analytics/sessions OUT) → shard (last). federate BEFORE sharding.
map: Postgres=txns · Redis=cache/sessions · Elastic=search · TSDB=metrics · Cassandra=feeds · S3=blobs · Kafka=log · warehouse=analytics. SEPARATE OLTP/OLAP.
cost = cross-store consistency: NO cross-store txn/join, derived stores DRIFT, ops × N. → 1 source of truth + derived via CDC/events (Ch30), eventual consistency. NO dual-writes.
microservices = DB per service, integrate via API+events, sagas for txns (Ch35).
AVOID: shared/integration DB (coupling) · collecting databases (justify per workload).
```

## 9. Further reading

- Martin Fowler & Pramod Sadalage, *NoSQL Distilled* and Fowler's "PolyglotPersistence" article — the
  concept's clearest articulation.
- *Designing Data-Intensive Applications*, Kleppmann — derived data, systems of record vs derived
  systems (the conceptual backbone).
- Chris Richardson, *microservices.io* — "Database per Service," "Shared Database" anti-pattern, and the
  saga pattern.
- Engineering posts on OLTP→warehouse pipelines (e.g. Airbnb, Stripe) and CDC-driven search indexing.
- Next: [Ch 30 — Change Data Capture, the Outbox & the Dual-Write Problem](ch30-cdc-and-outbox.md), the
  machinery that keeps all these stores in sync correctly.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 28 — Consistent Hashing](ch28-consistent-hashing.md) | Next: [Ch 30 — Change Data Capture, the Outbox & the Dual-Write Problem](ch30-cdc-and-outbox.md) | [Index](../../README.md)_
