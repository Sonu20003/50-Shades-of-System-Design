---
type: chapter
chapter: 19
part: "IV - Data Storage Foundations"
title: "Query Optimization & Connection Pooling"
slug: query-optimization-pooling
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [indexing-deep-dive, transactions-and-isolation, concurrency-models]
---

# Chapter 19 - Query Optimization & Connection Pooling

> **The one-line promise:** After this chapter you'll be able to read an `EXPLAIN` plan to find why a
> query is slow, fix the worst offenders (N+1, missing indexes, bad joins), and size a connection
> pool so your app doesn't melt the very database it depends on.

---

## 1. Why this matters

You've got the right database ([Ch 15](ch15-relational-and-acid.md)), the right engine
([Ch 16](ch16-storage-engines.md)), and indexes ([Ch 17](ch17-indexing-deep-dive.md)). Now the
day-to-day reality: **one bad query, or one badly-sized connection pool, can take down a database
that's otherwise perfectly healthy.** This is the operational coalface of the data tier, and two
problems dominate it.

First, the **slow query**. The database has an optimizer that decides *how* to execute your SQL, and
it usually does well — until it doesn't (stale statistics, a missing index, a query shaped so it can't
use one). The difference between a good and bad plan for the same query is often 1000×, and the only
way to know which you got is to **read the plan**. Engineers who can read `EXPLAIN` fix in minutes
what others escalate for days.

Second, the **connection pool** — and here lies one of the most counterintuitive truths in this book:
*a bigger pool is usually slower.* Teams instinctively crank up connections to "handle more load" and
instead drive the database off a cliff, because a database serves a *limited* number of queries truly
in parallel and drowns when you exceed it. The fix — a small pool fronting a queue — feels wrong and
is right. Get these two things (query plans and pool sizing) under control and you've prevented the
majority of self-inflicted database outages.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Read an **`EXPLAIN` / `EXPLAIN ANALYZE`** plan and spot seq scans, bad joins, and bad row estimates.
- [ ] Diagnose and fix the **N+1 query** problem.
- [ ] Explain how the **query optimizer** uses statistics and why it sometimes picks a bad plan.
- [ ] Recognize common anti-patterns (`SELECT *`, non-sargable predicates, OFFSET pagination, implicit casts).
- [ ] Explain why databases have a **connection limit** and why **a smaller pool is often faster**.
- [ ] Size a connection pool with Little's Law and deploy an external pooler (PgBouncer) when needed.

## 3. Core concepts

- **Query optimizer / planner** — the database component that turns declarative SQL into an execution
  **plan**, choosing access methods (scan vs index) and join strategies based on cost estimates.
- **`EXPLAIN`** — shows the planned execution; **`EXPLAIN ANALYZE`** *runs* it and shows actual time
  and row counts (the truth).
- **Sequential (seq) scan vs index scan** — reading the whole table vs using an index
  ([Ch 17](ch17-indexing-deep-dive.md)).
- **Statistics** — the optimizer's summary of data distribution (row counts, value frequencies) used
  to estimate cost; stale stats → bad plans.
- **N+1 query** — issuing 1 query to get N rows, then N more queries (one per row) — a latency
  killer, usually from ORMs.
- **Sargable** (Search ARGument ABLE) — a predicate that can use an index (e.g. `col = ?`); a
  *non-sargable* one (e.g. `WHERE LOWER(col) = ?` or `col + 1 = ?`) defeats the index.
- **Connection** — a stateful session between app and database; each consumes server memory and a
  backend process/thread.
- **Connection pool** — a reusable set of open connections shared across app requests
  ([Ch 10](../02-scaling-compute/ch10-concurrency-models.md), [Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)).
- **External pooler** — a proxy (PgBouncer, ProxySQL) that multiplexes many client connections onto
  few database connections.

## 4. Deep dive

### 4.1 The optimizer: declarative SQL → an execution plan

SQL is **declarative** — you say *what* you want, not *how* to get it
([Ch 15](ch15-relational-and-acid.md)). The **optimizer** decides the *how*: for each table, scan or
use which index; for joins, which algorithm and order; whether to sort, hash, or stream. It estimates
the **cost** of alternatives using **statistics** about your data and picks the cheapest.

It's usually smart — but it's only as good as its statistics and the options your schema gives it.
When it goes wrong, it's almost always one of: **stale statistics** (it thinks a table has 1,000 rows
but it has 10M), **a missing index** (no good option exists), or **a query shape that can't use the
index** (non-sargable predicates, §4.4). Your job isn't to out-think the optimizer; it's to **give it
good stats and good indexes, then verify its choice**.

### 4.2 Reading `EXPLAIN` — the single most useful DB skill

`EXPLAIN ANALYZE <query>` shows the plan the database *actually executed*, with estimated vs real
rows and timings. You read it bottom-up / inside-out. What to hunt for:

```
EXPLAIN ANALYZE SELECT * FROM orders WHERE customer_id = 42;

❌ BAD:  Seq Scan on orders  (rows=10,000,000)  (actual time=2400ms ...)
            Filter: (customer_id = 42)
            Rows Removed by Filter: 9,999,990         ← read 10M to return 10!

✅ GOOD: Index Scan using idx_orders_customer on orders  (actual time=0.05ms ...)
            Index Cond: (customer_id = 42)
```

Red flags in a plan:
- **`Seq Scan` on a big table** with a selective filter → missing/unused index
  ([Ch 17](ch17-indexing-deep-dive.md)).
- **Estimated rows ≫ or ≪ actual rows** → stale statistics; run `ANALYZE` to refresh them. Bad
  estimates cascade into bad join choices.
- **`Nested Loop` over many rows** → often should be a hash/merge join; frequently a sign of an N+1
  or a bad estimate.
- **A `Sort` or `Hash` that spills to disk** → not enough work memory, or you're sorting more than you
  need (missing an index that provides order).
- **Big "Rows Removed by Filter"** → you read far more than you returned.

> **The workflow:** slow endpoint → find the query (slow query log / APM) → `EXPLAIN ANALYZE` it →
> see the seq scan / bad estimate / wrong join → fix (add index, refresh stats, rewrite) → re-EXPLAIN
> to confirm an index scan. This loop resolves the vast majority of "the database is slow" tickets.

### 4.3 The N+1 problem (the ORM's favorite footgun)

You fetch 100 blog posts, then loop and fetch each post's author:

```
1 query:   SELECT * FROM posts LIMIT 100;
100 queries: SELECT * FROM users WHERE id = ?;   -- once per post  ← N+1!
= 101 queries, 101 round-trips
```

Each query is a network round-trip ([Ch 4](../01-foundations/ch04-life-of-a-request.md)); 101 of them
turns a 5 ms operation into a 500 ms one, and it gets *worse* as your list grows. ORMs cause this
silently by lazy-loading relationships. Fixes:
- **Eager-load / join:** fetch posts and authors in one query (`JOIN`, or the ORM's `include`/
  `prefetch`/`JOIN FETCH`).
- **Batch:** collect the IDs and issue *one* `WHERE author_id IN (...)` query (1+1 instead of 1+N).

N+1 is so common it's worth proactively detecting (log query counts per request; many frameworks have
"strict loading" modes that raise on lazy loads). It is probably the single most common application-
level database performance bug.

### 4.4 Query anti-patterns that defeat indexes and waste work

- **Non-sargable predicates.** `WHERE LOWER(email) = ?`, `WHERE created_at::date = ?`, `WHERE col + 1
  = ?`, leading-wildcard `LIKE '%foo'` — wrapping the column in a function or arithmetic prevents the
  index from being used (it's sorted on `col`, not `f(col)`). Fix: rewrite to compare the bare column
  (`email = ?`), or build an **expression index** on `LOWER(email)`
  ([Ch 17](ch17-indexing-deep-dive.md)).
- **`SELECT *`.** Fetches columns you don't need (more I/O, more network, defeats covering indexes,
  breaks when schema changes). Select only what you use.
- **`OFFSET`-based pagination at depth.** `LIMIT 20 OFFSET 100000` still scans and discards 100,000
  rows — gets linearly slower the deeper you page. Use **keyset/cursor pagination** (`WHERE id >
  last_seen_id ORDER BY id LIMIT 20`) for stable, fast deep pages
  ([Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)).
- **Implicit type casts.** Comparing a `bigint` column to a string literal can force a cast that
  defeats the index. Match types.
- **Over-fetching then filtering in app code.** Pull 100k rows to count or filter in the app instead
  of `COUNT`/`WHERE` in SQL — let the database do set work; it's built for it.
- **Functions/joins hiding huge intermediate results.** A join that explodes to millions of rows
  before a `GROUP BY` — check the plan's row counts.

### 4.5 Connection pooling — and why bigger is slower

Every database connection costs server resources: memory, and in Postgres a **backend process** per
connection. A database can only execute a limited number of queries *truly in parallel* — bounded by
CPU cores and disk concurrency. Past that point, more connections don't mean more throughput; they
mean more **context-switching, lock contention, and memory pressure** — throughput *drops* and latency
spikes. This is the **connection-count cliff**.

```
Throughput vs connections (typical):
  thru │        ___________
       │      _/           \___          ← past the sweet spot, MORE connections = LESS throughput
       │    _/                 \____
       │  _/                        \_____
       └────────────────────────────────────  connections
          sweet spot (~ small)
```

So you **don't** open a connection per request (recall [Ch 14](../03-edge-and-network/ch14-tls-and-connections.md):
setup cost too). You use a **pool**: a small, fixed set of reusable connections. Requests borrow one,
run their query, and return it; if all are busy, the request **waits briefly in a queue**. The
counterintuitive result, well-documented (e.g. PostgreSQL/HikariCP guidance): **a small pool with a
queue outperforms a large pool** because it keeps the database in its efficient zone and lets queries
finish fast rather than thrashing.

**Sizing (Little's Law, [Ch 3](../01-foundations/ch03-estimation-and-capacity.md)):** `pool ≈
arrival_rate × avg_query_time`. A common starting point for Postgres is roughly
`connections ≈ (CPU cores × 2) + effective_spindle_count` — i.e. *small*, often just tens, not
hundreds. Then measure and adjust. Key sizing facts:
- The pool should be sized to what the **database** can handle, not what the app "wants."
- **Many app instances × a per-instance pool** can sum to a huge total — 100 instances × 50
  connections = 5,000 connections, which obliterates the database. Account for the *fleet total*.
- This is exactly the [Ch 10](../02-scaling-compute/ch10-concurrency-models.md) lesson: the app can be
  massively concurrent while the DB pool stays small; the queue reconciles them.

### 4.6 External poolers (PgBouncer & friends)

When you have many app instances (or serverless functions that each open connections), even
well-sized per-instance pools sum to too many. An **external pooler** (PgBouncer for Postgres,
ProxySQL for MySQL) sits between app and database and **multiplexes** thousands of client connections
onto a *few* database connections:

```mermaid
flowchart LR
    A1[App inst 1] --> PB[PgBouncer<br/>multiplexes]
    A2[App inst 2] --> PB
    A3[App inst N] --> PB
    PB -->|small number of real conns| DB[(Postgres)]
```

In **transaction pooling** mode, a DB connection is assigned only for the duration of a transaction,
so a handful of real connections serve enormous client concurrency. This is essential for serverless
and large fleets — but it has caveats (session-level features, prepared statements, and `SET` don't
survive across transactions in transaction-pooling mode). Know the mode you're in.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Use your framework's default pool; don't worry about plans until something's slow. `EXPLAIN` occasionally. | First slow query (often N+1 or a missing index) as data grows; default pool fine. |
| 🟡 **Growth** | 100s–1,000s req/s | `EXPLAIN ANALYZE` slow queries; kill N+1s; add indexes; right-size the pool with Little's Law; turn on the slow-query log. This is where most DB perf wins live. | Many app instances summing to too many connections; deep `OFFSET` pagination; stats drift. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **External pooler** (PgBouncer) in front of the DB; keyset pagination; read replicas to offload reads ([Ch 26](../06-scaling-data/ch26-replication.md)); cache hot queries (Part V); monitor plan regressions. | Single primary's write/query ceiling; replica lag; cross-shard queries; pooler becomes critical infra. |
| 🔴 **Hyperscale** | global, millions QPS | Query patterns co-designed with sharding/access paths; aggressive caching; poolers everywhere; automated slow-query detection and plan management; the DB protected behind many layers. | The database is a precious, protected resource; further scale comes from architecture (sharding, CQRS), not query tuning. |

## 6. Trade-offs & decision guide

- **Bigger pool vs database health.** More connections feel like more capacity but past the sweet
  spot reduce throughput and risk the connection-count cliff. **Size small, queue the rest**; tune to
  the database, count the *fleet total*.
- **Eager vs lazy loading.** Eager loading (joins/batching) kills N+1 but can over-fetch if you don't
  need the related data; lazy loading is convenient but causes N+1. Default to batching for lists;
  lazy-load single objects.
- **Normalized joins vs denormalized reads.** Joins are usually cheap when indexed on one node, but
  hot, expensive joins are a denormalization signal ([Ch 22](ch22-data-modeling-for-scale.md)) — trade
  join cost for read speed deliberately.
- **Let the optimizer work vs hint/rewrite.** Usually: feed it good stats + indexes and trust it.
  Occasionally a query needs rewriting (sargability, join order) or, rarely, a hint. Reach for
  rewrites before hints; verify with `EXPLAIN`.
- **OFFSET vs keyset pagination.** OFFSET is simple and fine for shallow pages; keyset is fast at any
  depth but can't jump to "page 5000" arbitrarily. Use keyset for infinite scroll / deep lists.

**Decision guide (a slow query):**
1. `EXPLAIN ANALYZE` it. Seq scan on a big table? → **add/fix an index** ([Ch 17](ch17-indexing-deep-dive.md)).
2. Estimates wildly off actuals? → **refresh statistics** (`ANALYZE`).
3. Many similar queries per request? → **N+1** → batch/eager-load.
4. Predicate wraps the column? → **make it sargable** or add an expression index.
5. Deep pagination? → **keyset**, not OFFSET.
6. Database saturating under load with healthy queries? → **check pool sizing** and add a pooler.

## 7. Failure modes & war stories

- **The pool that killed the database.** Under traffic, a team raised the connection pool (and added
  app instances) to "handle load"; total connections blew past what Postgres could serve, the DB
  thrashed on context-switching and memory, latency spiked, and everything fell over. **Shrinking**
  the pool and adding PgBouncer *fixed* it — the counterintuitive cure. The connection-count cliff is
  one of the most common self-inflicted outages.
- **The silent N+1.** An ORM lazy-loaded an association inside a loop rendering a list page; in
  development (10 rows) it was fine, in production (500 rows) it fired 500 queries per request and the
  database melted under list views. Eager-loading collapsed it to 2 queries. Log query-per-request
  counts to catch these.
- **Missing index found via EXPLAIN.** A "mysteriously slow" report ran a seq scan over tens of
  millions of rows; `EXPLAIN ANALYZE` showed "Rows Removed by Filter: 30M"; one index turned seconds
  into milliseconds. The plan told the whole story in one line.
- **Non-sargable date filter.** `WHERE created_at::date = '2026-06-21'` ignored the index on
  `created_at` (function on the column); rewriting as a range `created_at >= '2026-06-21' AND <
  '2026-06-22'` used the index and sped up 1000×.
- **OFFSET 1,000,000.** A "load more" feature used `OFFSET`; by page 50,000 each request scanned and
  discarded a million rows and timed out. Keyset pagination made every page equally fast.
- **Stale stats after a bulk load.** A nightly import 100×'d a table's size, but statistics still
  reflected the old small size; the optimizer chose nested loops appropriate for 1k rows on 100k rows,
  and queries crawled until `ANALYZE` refreshed the stats and plans corrected.
- **Serverless connection storm.** Each serverless function instance opened its own DB connections;
  a traffic spike spawned thousands of instances and exhausted the database's connection limit
  instantly. A transaction-mode pooler (PgBouncer/RDS Proxy) multiplexing onto few real connections
  was mandatory.

## 8. Summary & cheat sheet

- The **optimizer** turns SQL into a plan from **statistics + available indexes**; it's usually smart
  but fails on **stale stats, missing indexes, or non-sargable queries**. **Read `EXPLAIN ANALYZE`** —
  the single most useful database skill — and hunt seq scans, bad estimates, and big "rows removed."
- **N+1 queries** (1 + N round-trips, usually from ORMs) are the most common app-level DB perf bug —
  fix with **eager-loading/joins** or **batching** (`IN (...)`).
- Avoid anti-patterns: **non-sargable predicates** (function-wrapped columns), **`SELECT *`**, deep
  **`OFFSET`** pagination (→ keyset), **implicit casts**, filtering in app instead of SQL.
- **A bigger connection pool is usually slower.** Databases serve limited true parallelism; past the
  sweet spot you hit the **connection-count cliff**. **Size small + queue** (Little's Law), tune to the
  *database* and the *fleet total*, not per-app wishes.
- Use an **external pooler** (PgBouncer/ProxySQL) to multiplex many app/serverless connections onto a
  few DB connections — essential at fleet/serverless scale (mind transaction-pooling caveats).

### Quick card

```
slow query → EXPLAIN ANALYZE → look for: Seq Scan on big table · est≠actual rows (stale stats→ANALYZE) · big "Rows Removed by Filter" · Nested Loop over many rows
N+1 = 1 + N queries (ORM lazy load) → eager-load/JOIN or batch WHERE id IN (...)
sargable: WHERE col = ?  ✅   non-sargable: WHERE f(col) = ? ❌ → rewrite or expression index
no SELECT *; keyset pagination not deep OFFSET; do set-work in SQL not app
POOL: bigger = SLOWER past the cliff. size = arrival_rate × query_time (SMALL). count FLEET total.
   per-Postgres rough start ≈ cores×2 (+disk). many app instances → external pooler (PgBouncer)
```

## 9. Further reading

- *Use The Index, Luke!* (Markus Winand) — pairs indexing with reading execution plans.
- PostgreSQL docs: "Using EXPLAIN" and "Performance Tips"; the `pg_stat_statements` extension for
  finding slow queries.
- HikariCP wiki, *"About Pool Sizing"* and the PostgreSQL wiki on connections — the definitive case for
  small pools (with the throughput-vs-connections data).
- PgBouncer / ProxySQL / RDS Proxy docs — connection multiplexing and pooling modes.
- *High Performance MySQL* / *The Art of PostgreSQL* (Dimitri Fontaine) — query optimization in depth.
- Next: [Ch 20 — The NoSQL Landscape](ch20-nosql-landscape.md), what to use when a relational DB isn't
  the right shape.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 18 — Transactions, Isolation Levels & Locking](ch18-transactions-and-isolation.md) | Next: [Ch 20 — The NoSQL Landscape](ch20-nosql-landscape.md) | [Index](../../README.md)_
