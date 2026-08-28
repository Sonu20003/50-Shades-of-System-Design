---
type: chapter
chapter: 21
part: "IV - Data Storage Foundations"
title: "Choosing a Datastore: A Decision Framework"
slug: choosing-a-datastore
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, nosql-landscape, requirements-and-slos]
---

# Chapter 21 - Choosing a Datastore: A Decision Framework

> **The one-line promise:** After this chapter you'll have a repeatable, no-hype framework for picking
> a datastore from access patterns, consistency needs, scale, and team realities — and a strong bias
> toward the boring default that's right far more often than the exciting one.

---

## 1. Why this matters

Choosing a datastore is the **least reversible decision** in system design. You can refactor code,
swap a load balancer, change your cloud provider — but migrating a production database holding years
of data is a multi-quarter, high-risk epic that teams postpone until it becomes an emergency. Pick
wrong and you live with it for a long, painful time. Pick by hype ("everyone uses X") or résumé
("I want X on my CV") instead of by your actual requirements, and you inherit a permanent tax.

The previous chapters armed you: you know what relational gives you ([Ch 15](ch15-relational-and-acid.md)),
how engines differ ([Ch 16](ch16-storage-engines.md)), and the NoSQL families
([Ch 20](ch20-nosql-landscape.md)). This chapter turns that knowledge into a **decision process** —
the [Chapter 5](../01-foundations/ch05-design-framework.md) framework, focused on storage. Its
strongest recommendation, which the whole industry re-learns the hard way, is this: **start with a
relational database (Postgres) and only deviate when a specific, measured requirement forces it.** Not
because relational is always best, but because it's the safest default that keeps the most doors open
— and because the cost of the wrong "exciting" choice dwarfs the cost of the "boring" one.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Run a **datastore decision framework** driven by access patterns, consistency, scale, and team.
- [ ] Identify the **access pattern** as the primary driver of the choice.
- [ ] Apply the **"Postgres until proven otherwise"** default and recognize legitimate reasons to deviate.
- [ ] Weigh **operational cost** (managed vs self-hosted, team expertise) as a first-class factor.
- [ ] Evaluate a specific product's **real guarantees** instead of its marketing category.
- [ ] Avoid hype-driven and résumé-driven datastore decisions.

## 3. Core concepts

- **Access pattern** — *how* you read and write the data: by key? by range? by relationship? by time?
  with ad-hoc queries? The single most important input.
- **Consistency requirement** — does this data need **strong** consistency (always the latest) or
  tolerate **eventual** consistency, *per dataset* ([Ch 2](../01-foundations/ch02-requirements-and-slos.md),
  [Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md))?
- **Read:write ratio & shape** — read-heavy vs write-heavy; point lookups vs range scans vs analytics
  ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)).
- **Scale** — current and 12-month-projected data volume and throughput; does it fit one (replicated)
  node?
- **Operational cost** — the human cost of running it: team expertise, managed-service availability,
  on-call burden ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)'s complexity budget).
- **Polyglot persistence** — using different stores for different data domains
  ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)).
- **Boring technology** — mature, well-understood tech you spend few "innovation tokens" on (Dan
  McKinley); the default-bias of this chapter.

## 4. Deep dive

### 4.1 The framework

Work top to bottom; stop as soon as the default clearly fits.

```mermaid
flowchart TB
    Q0["0. Default: PostgreSQL.<br/>Does anything below FORCE a deviation?"] --> Q1
    Q1{"1. Access pattern?"} -->|relational, ad-hoc queries, joins| REL["Relational / Postgres"]
    Q1 -->|lookup by key, speed| KV["Key-value (Redis/DynamoDB)"]
    Q1 -->|whole flexible objects| DOC["Document (or Postgres JSONB)"]
    Q1 -->|massive writes, query-by-partition| WC["Wide-column (Cassandra/Scylla)"]
    Q1 -->|relationships / traversal| GR["Graph (Neo4j)"]
    Q1 -->|timestamped metrics| TS["Time-series (Timescale)"]
    REL --> Q2{"2. Consistency need met?"}
    Q2 -->|strong needed| REL2["keep relational / distributed SQL"]
    Q2 -->|eventual ok at scale| Q3{"3. Scale exceeds one node?"}
    Q3 -->|no| DONE["Stay simple. Done."]
    Q3 -->|yes, measured| SCALE["Shard / distributed SQL / right NoSQL"]
    SCALE --> Q4{"4. Team can operate it?"}
    Q4 -->|no| MANAGED["Prefer managed / familiar tech"]
```

The questions, in order of weight:

**0. Start from the default: PostgreSQL.** Until something below *forces* you off it, you're done.
Postgres covers relational + JSON documents (`JSONB`) + time-series (TimescaleDB) + full-text +
geospatial (PostGIS) + queues — an astonishing range in one boring, battle-tested system.

**1. What's the access pattern?** This is the primary driver (map from [Ch 20](ch20-nosql-landscape.md)):
ad-hoc queries/joins → relational; key lookup → KV; whole objects → document; massive write +
partition-key queries → wide-column; traversal → graph; time-range → time-series. **If you don't yet
know your access patterns, that's itself a reason to stay relational** (it's the most flexible).

**2. What consistency does *this data* need?** Money, inventory, bookings, permissions → strong/ACID
→ relational or distributed SQL. Feeds, view counts, recommendations, activity → eventual is fine →
opens up AP-leaning NoSQL. Decide **per dataset**, not globally — most systems have both kinds.

**3. Does the scale *actually* exceed one (replicated) node?** Run the [Ch 3](../01-foundations/ch03-estimation-and-capacity.md)
math. If your writes fit a single primary and data fits one disk for the foreseeable horizon,
**you do not need a distributed store** — and adopting one buys you eventual consistency and
operational pain you don't need. Only a *measured* single-primary write ceiling
([Ch 15](ch15-relational-and-acid.md)) justifies sharding/distributed SQL/wide-column.

**4. Can your team actually operate it?** A database you can't run well is worse than a less-perfect
one you can. Favor **managed services** and **technology your team knows**. A self-hosted Cassandra
cluster nobody can tune is a liability; a managed Postgres your team understands is an asset. This
factor quietly overrides "theoretically optimal" all the time.

### 4.2 Why "Postgres until proven otherwise"

The default bias isn't laziness — it's risk management and option-preservation:
- **It does almost everything, well enough.** Relational + `JSONB` documents + TimescaleDB +
  full-text + PostGIS + LISTEN/NOTIFY + (increasingly) good enough scale. One system, one set of
  backups, one body of expertise.
- **It keeps doors open.** Flexible queries mean you can serve access patterns you haven't thought of
  yet — crucial early, when requirements are still moving.
- **It's boring** ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)). Decades of
  tooling, hiring pool, docs, and battle-tested reliability. You spend your scarce innovation tokens
  elsewhere.
- **It scales further than the myth says.** Read replicas, partitioning, and connection pooling
  (Parts IV–VI) take a single Postgres remarkably far; many large companies still run on it.

So the question isn't "why Postgres?" It's "**what specific, measured requirement forces me off
Postgres?**" If you can't name one, you have your answer.

### 4.3 Legitimate reasons to deviate (and to what)

Deviating is *correct* when a real requirement demands it. The honest list:

| Real reason | Deviate to |
|-------------|-----------|
| Need sub-ms point lookups / caching / sessions | **Key-value** (Redis) — usually *alongside* Postgres, not instead |
| Genuinely write-heavy at a scale one primary can't take (measured) | **Wide-column** (Cassandra/Scylla) or sharded/distributed SQL |
| Truly schema-fluid, document-shaped data dominating the app | **Document** (MongoDB) — *or just `JSONB`* |
| Relationships/traversal are the core product feature | **Graph** (Neo4j/Neptune) |
| High-volume timestamped metrics + range queries | **Time-series** (TimescaleDB/Influx/Prometheus) |
| Full-text search / relevance ranking at scale | **Search** (Elasticsearch — [Ch 31](../06-scaling-data/ch31-search-at-scale.md)), often alongside |
| Need ACID *and* horizontal write scale + global distribution | **Distributed SQL** (Spanner/CockroachDB/Vitess) |

Notice how many are **"alongside, not instead"** — the realistic end state is **polyglot persistence**
([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)): Postgres for the transactional core,
Redis for caching, a TSDB for metrics, maybe Cassandra for a feed. Each store earns its place by a
specific need, and you pay the multi-store operational tax knowingly.

### 4.4 Evaluate real guarantees, not categories

"NoSQL" and even "SQL" tell you little; the *specific product's* properties are what matter
([Ch 20](ch20-nosql-landscape.md)'s convergence point). For any candidate, ask:
- **Consistency model:** strong? eventual? tunable? read-your-writes available?
- **Transactions:** single-record only? multi-record? cross-partition? at what cost?
- **Query capability:** key-only? secondary indexes? joins? aggregations? ad-hoc?
- **Scaling model:** single primary + replicas? sharded? how is rebalancing handled
  ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md))?
- **Failure behavior:** what happens on a node/partition/region failure (CAP,
  [Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md))?
- **Operability:** managed option? backup/restore story? observability? your team's familiarity?
- **Cost:** at *your* projected scale, including egress and ops time
  ([Appendix C](../../appendices/c-performance-and-cost.md)).

A two-day spike testing the candidate against your *actual* access patterns and failure scenarios is
cheap insurance against a multi-quarter migration.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | **One Postgres.** Use `JSONB` for flexible bits. Don't add stores. The framework's job here is to stop you over-choosing. | A specific access pattern or a measured ceiling appears; or you need a cache. |
| 🟡 **Growth** | 100s–1,000s req/s | Add **Redis** for caching/sessions; maybe a **TSDB** for metrics. Core stays Postgres (now with replicas). First real polyglot, each store justified by a need. | One data domain genuinely outgrows the relational core (write scale, traversal, search). |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Deliberate **polyglot**: wide-column for a write-heavy feed, search engine for relevance, distributed SQL or sharding for the core if writes saturate. Each choice tied to a measured requirement. | Cross-store consistency/sync ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)); operating many databases; migrations. |
| 🔴 **Hyperscale** | global, millions QPS | Specialized store per domain, each at scale; dedicated teams per critical datastore; data placement and cost are first-class. The "default" is now "the right tool per domain." | Coordinating many distributed databases; global consistency and cost dominate the architecture. |

## 6. Trade-offs & decision guide

- **Boring default vs optimal fit.** The perfect specialized store may serve one access pattern better,
  but it costs an extra system to operate, less query flexibility, and (often) eventual consistency.
  The boring default is *usually* the better total-cost decision until a requirement clearly forces a
  change. Bias toward boring.
- **One store vs polyglot.** One database = simplest ops, easy consistency, but compromises on
  specialized workloads. Polyglot = best fit per domain, at the cost of operational and consistency
  complexity ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md), [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
  Stay single as long as you can; go polyglot per *justified* need.
- **Managed vs self-hosted.** Managed = less ops burden, faster, but costs more and less control;
  self-hosted = cheaper at scale and flexible, but you own the 3 a.m. pages. Default to managed unless
  you have the expertise *and* the scale to justify self-hosting.
- **Strong vs eventual consistency.** Strong is simpler to reason about (no stale-read bugs) but
  limits scale/availability; eventual scales but pushes correctness work into your app. Choose **per
  dataset** by what the data can tolerate.
- **Now vs future scale.** Designing for 1000× current scale is the over-engineering trap
  ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)); ignoring a *known, imminent* 100×
  is negligence. Design for your realistic 12-month horizon, with an escape path.

**Decision guide (the whole chapter in five steps):**
1. **Default to Postgres.**
2. Name the **access pattern**; if it's clearly KV/document/wide-column/graph/time-series *and*
   dominant, consider that family.
3. Set **consistency per dataset** (strong → relational/distributed SQL; eventual ok → NoSQL options).
4. Check **scale** with real numbers — only a *measured* ceiling justifies a distributed store.
5. Confirm your **team can operate** the choice; prefer **managed + familiar**. Spike before
   committing.

## 7. Failure modes & war stories

- **Hype-driven adoption.** A team adopted the trendy NoSQL database of the year for a standard
  relational app because of conference buzz; they lost joins/transactions, hit modeling walls, and
  migrated *back* to Postgres a year later at great cost. "Everyone's using it" is not a requirement.
- **Résumé-driven development.** An engineer chose a graph DB + a wide-column store + a document store
  for a CRUD app to learn them; the system paid in operational complexity and consistency bugs while
  the engineer got the experience and left. The org inherited a polyglot mess no requirement justified
  ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).
- **The irreversible wrong pick.** A company built on a store that fit early but couldn't support the
  relational queries the product evolved to need; the migration was so costly they delayed for years,
  accumulating workarounds. Because the datastore is the least reversible choice, a wrong default
  compounds.
- **Distributed before needed.** A startup at a few hundred writes/sec adopted a sharded distributed
  database "to be ready," inheriting eventual consistency, no joins, and heavy ops — for scale they
  were years from needing. A single Postgres would have been faster to build on and simpler to run.
- **Category over guarantees.** A team picked a database because it was "ACID" without checking that
  its ACID was *single-record only*; their multi-record invariant silently wasn't protected. Evaluate
  the *specific product's* real guarantees, not the label.
- **Self-hosting beyond the team.** A team self-hosted a complex distributed datastore to save money,
  then suffered repeated outages because nobody could tune compaction/repair/failover. The managed
  version (or a simpler store) would have been cheaper once on-call time was counted.

## 8. Summary & cheat sheet

- The datastore is the **least reversible decision** — choose by **requirements**, never by hype or
  résumé.
- **Default to PostgreSQL.** It covers relational + JSON (`JSONB`) + time-series + search + geo, is
  boring/battle-tested, keeps query options open, and scales further than the myth. The real question
  is "**what specific, measured requirement forces me off it?**"
- Drive the choice by, in order: **access pattern** (primary) → **consistency need (per dataset)** →
  **measured scale** → **team's ability to operate it** (prefer **managed + familiar**).
- **Deviate for real reasons** (sub-ms KV, measured write-scale ceiling, dominant document/graph/
  time-series patterns, search, ACID-at-global-scale) — and notice most are **"alongside, not
  instead"** → **polyglot persistence**, adopted per justified need.
- Evaluate a candidate's **real guarantees** (consistency, transactions, queries, scaling, failure,
  ops, cost), not its marketing category. **Spike before committing.**
- Don't design for 1000× imaginary scale; don't ignore a known imminent 100×. Build for the realistic
  horizon with an escape path.

### Quick card

```
DEFAULT = PostgreSQL. Ask: "what MEASURED requirement forces me off it?"  (covers relational+JSONB+timeseries+search+geo)
drivers (in order): ACCESS PATTERN → CONSISTENCY (per dataset) → MEASURED SCALE → TEAM/OPERABILITY
access pattern → family: ad-hoc/joins=relational · key=KV · objects=document · big-writes/partition=wide-column · traversal=graph · time=TSDB
strong consistency (money/inventory) → relational/distributed SQL | eventual ok (feeds/counts) → NoSQL options
only a MEASURED single-primary write ceiling justifies distributed/sharded. prefer MANAGED + FAMILIAR.
realistic end state = POLYGLOT (Postgres core + Redis cache + TSDB + ...), each store justified.
evaluate real guarantees, not the category. SPIKE before committing. NO hype/résumé-driven picks.
```

## 9. Further reading

- Dan McKinley, *"Choose Boring Technology"* — the innovation-token argument; the philosophical spine
  of this chapter.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 1–3 give the criteria; the whole book is
  the deep version of "evaluate real guarantees."
- "Just Use Postgres" essays (various) and the PostgreSQL extension ecosystem (JSONB, TimescaleDB,
  PostGIS, `pg_trgm`) — how far the default really stretches.
- Chris Richardson, *microservices.io* — "Database per Service" and polyglot persistence patterns.
- Next: [Ch 22 — Data Modeling for Scale](ch22-data-modeling-for-scale.md), how to model the data once
  you've chosen the store.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 20 — The NoSQL Landscape](ch20-nosql-landscape.md) | Next: [Ch 22 — Data Modeling for Scale](ch22-data-modeling-for-scale.md) | [Index](../../README.md)_
