---
type: chapter
chapter: 20
part: "IV - Data Storage Foundations"
title: "The NoSQL Landscape: KV, Document, Wide-Column, Graph, TS"
slug: nosql-landscape
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, storage-engines]
---

# Chapter 20 - The NoSQL Landscape: KV, Document, Wide-Column, Graph, Time-Series

> **The one-line promise:** After this chapter you'll know the five major NoSQL families, what each is
> genuinely good at (and what it sacrifices), and how to recognize the specific access patterns that
> make a non-relational store the right tool instead of a fad.

---

## 1. Why this matters

"NoSQL" is one of the worst names in tech — it lumps wildly different databases under a single
negative label ("not SQL"), and that confusion has caused enormous damage. Teams adopt "a NoSQL
database" as if it were one thing, usually to "scale," then discover they picked a graph database for
a key-value problem, or a document store for highly relational data, and spend years fighting their
own choice. The reality: **NoSQL is not one technology; it's five-plus very different families, each
born to optimize a *specific* access pattern that relational databases handle awkwardly.**

The honest framing, building on [Chapter 15](ch15-relational-and-acid.md): relational is the right
default for most apps. You reach for NoSQL when you have a *specific* reason — a particular access
pattern, a scale requirement, a data shape, or a consistency/availability trade-off — that a
relational database serves poorly. This chapter is the map of those families so that when you *do*
have such a reason, you reach for the *right* one. And the modern twist: the NoSQL-vs-SQL war is
largely over — relational databases absorbed JSON and horizontal scaling, NoSQL databases added
transactions and SQL-like queries, so the question is less "SQL or NoSQL?" and more "which data model
fits this access pattern?"

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain what "NoSQL" actually spans and why it's a family, not a product.
- [ ] Describe the five families — **key-value, document, wide-column, graph, time-series** — with real examples.
- [ ] Match each family to the **access patterns** it's built for.
- [ ] Explain **BASE** vs **ACID** and the consistency trade-offs many (not all) NoSQL stores make.
- [ ] Recognize when relational (incl. Postgres `JSONB`) beats a dedicated NoSQL store.
- [ ] Avoid the classic mistake: choosing a NoSQL family that doesn't fit the workload.

## 3. Core concepts

- **NoSQL** — a broad label for non-relational databases that relax some relational guarantees
  (fixed schema, joins, single-node ACID) to gain scale, flexibility, or a model fit for a specific
  access pattern.
- **BASE** — **B**asically **A**vailable, **S**oft state, **E**ventually consistent: the philosophy
  many distributed NoSQL stores adopt as the counterpoint to ACID (favoring availability over strong
  consistency — preview of [Ch 32 CAP](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Key-value store** — a giant distributed hash map: `key → opaque value`. (Redis, DynamoDB,
  Memcached.)
- **Document store** — stores semi-structured documents (JSON/BSON), queryable by fields. (MongoDB,
  Couchbase, Postgres `JSONB`.)
- **Wide-column store** — rows with flexible, sparse columns grouped into column families, partitioned
  by key. (Cassandra, ScyllaDB, HBase, Bigtable.)
- **Graph database** — stores nodes and edges, optimized for traversing relationships. (Neo4j,
  Neptune, JanusGraph.)
- **Time-series database (TSDB)** — optimized for timestamped, append-heavy data and time-range
  queries. (InfluxDB, TimescaleDB, Prometheus.)
- **Denormalization / query-first modeling** — designing the data layout around the queries you'll
  run, often duplicating data (the NoSQL norm; [Ch 22](ch22-data-modeling-for-scale.md)).

## 4. Deep dive

### 4.1 The five families at a glance

```mermaid
flowchart TB
    KV["KEY-VALUE<br/>key → value<br/>Redis, DynamoDB"]
    DOC["DOCUMENT<br/>JSON docs, query by field<br/>MongoDB, Couchbase, JSONB"]
    WC["WIDE-COLUMN<br/>sparse columns, partitioned<br/>Cassandra, Scylla, Bigtable"]
    GR["GRAPH<br/>nodes + edges, traversals<br/>Neo4j, Neptune"]
    TS["TIME-SERIES<br/>timestamped, append-heavy<br/>InfluxDB, Timescale, Prometheus"]
```

| Family | Data model | Killer access pattern | Famous for | Engine ([Ch 16](ch16-storage-engines.md)) |
|--------|-----------|----------------------|-----------|--------|
| Key-value | `key → blob` | get/put by exact key, O(1) | caching, sessions, carts | hash / LSM |
| Document | JSON documents | fetch/update a whole object by id or field | catalogs, content, user profiles | B-tree / LSM |
| Wide-column | partitioned rows, sparse cols | huge writes + queries by partition key | feeds, events, IoT at massive scale | LSM |
| Graph | nodes + edges | multi-hop relationship traversal | social graphs, recommendations, fraud | specialized |
| Time-series | (time, value, tags) | append + range/aggregate over time | metrics, monitoring, sensors | LSM / columnar |

### 4.2 Key-value stores

The simplest model: a distributed hash map. You `put(key, value)` and `get(key)` — O(1), blazing fast,
trivially partitionable by key (consistent hashing, [Ch 28](../06-scaling-data/ch28-consistent-hashing.md)).
The value is **opaque** to the store (it doesn't query inside it).

- **Strengths:** extreme speed and scale for point lookups; dead-simple to shard.
- **Weaknesses:** you can only find things by key — no rich queries, no "find all where…", limited
  relationships.
- **Use for:** caching (Part V), session storage, shopping carts, feature flags, rate-limit counters
  ([Ch 42](../09-resilience/ch42-rate-limiting.md)), any "look up X by its id, fast."
- **Examples:** **Redis** (in-memory, also data structures/pub-sub — the Swiss-army knife), **DynamoDB**
  (managed, massive scale), **Memcached** (pure cache).

### 4.3 Document stores

Store semi-structured **documents** (usually JSON/BSON); unlike KV, the store *understands* the
document and can index and query by its fields. A document collapses what would be several relational
tables into one nested object — great when you usually read/write the whole thing together.

- **Strengths:** flexible/evolving schema (no migrations to add a field); natural fit for object-shaped
  data; one read gets a whole aggregate (no joins).
- **Weaknesses:** relationships across documents are awkward (no rich joins); easy to duplicate data
  and create consistency problems; "schemaless" really means "schema enforced in your app code,"
  which can rot.
- **Use for:** product catalogs, CMS/content, user profiles, event payloads, anything where each
  record is a self-contained object with varying fields.
- **Examples:** **MongoDB** (the prototypical one; now with multi-document transactions), **Couchbase**,
  and — importantly — **PostgreSQL `JSONB`**, which gives you document storage *inside* a relational
  database (often the best of both: relational where you need it, schemaless columns where you don't).

### 4.4 Wide-column stores

Often confused with relational tables, but different: data is grouped into **column families** and
**partitioned by a key**, with each row free to have different, sparse columns. Built on LSM-trees
([Ch 16](ch16-storage-engines.md)) for **massive write throughput** and **linear horizontal scale**
across many nodes, typically with tunable, eventual consistency (Dynamo-style,
[Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).

- **Strengths:** enormous write volume; predictable performance at scale; queries by partition key are
  fast; no single point of failure (peer-to-peer).
- **Weaknesses:** you must **design tables around your queries up front** (query-first modeling) —
  ad-hoc queries, joins, and aggregations are weak or impossible; getting the partition key wrong is
  very costly to fix; eventual consistency by default.
- **Use for:** write-heavy workloads at scale — activity feeds, messaging, time-stamped events, IoT,
  product/usage logs — where you know your access patterns.
- **Examples:** **Cassandra** / **ScyllaDB** (peer-to-peer, AP-leaning), **HBase** / **Bigtable**
  (on top of distributed file systems). Twitter, Instagram, and Discord famously use this family for
  feeds/messages ([case studies](../../case-studies/README.md)).

### 4.5 Graph databases

When the **relationships are the point** — and you traverse many hops — relational joins explode
combinatorially (each hop is another join). Graph databases store **nodes** and **edges** as
first-class citizens and make multi-hop traversal cheap ("friends of friends who like X").

- **Strengths:** fast, expressive multi-hop traversals; natural modeling of networks; pathfinding,
  recommendations, fraud-ring detection.
- **Weaknesses:** niche; harder to scale horizontally (graphs resist partitioning — an edge can cross
  any partition); a learning curve (Cypher/Gremlin); overkill unless traversal is central.
- **Use for:** social graphs, recommendation engines, fraud detection, knowledge graphs, network/
  dependency analysis.
- **Examples:** **Neo4j**, **Amazon Neptune**, **JanusGraph**. (Note: many large social networks
  actually store the graph in *other* stores with custom indexing — e.g. Facebook's TAO over MySQL —
  rather than a dedicated graph DB, because partitioning a giant graph is hard.)

### 4.6 Time-series databases

Optimized for the specific shape of **timestamped, append-mostly** data queried by **time range and
aggregation**. Data almost never updates (it arrives in time order), so TSDBs exploit that with
time-bucketed, often columnar, heavily compressed storage and built-in downsampling/retention.

- **Strengths:** very high ingest of timestamped points; efficient range + aggregate queries
  (rollups, windows); automatic retention/downsampling; great compression of regular data.
- **Weaknesses:** specialized — bad at non-time-series workloads; updates/deletes of old points are
  awkward.
- **Use for:** metrics/monitoring ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)),
  IoT/sensor data, financial ticks, any "values over time."
- **Examples:** **InfluxDB**, **TimescaleDB** (a Postgres extension — time-series *inside* relational),
  **Prometheus** (monitoring-native), **QuestDB**.

### 4.7 ACID vs BASE — and the great convergence

Many distributed NoSQL stores historically chose **BASE** (Basically Available, Soft state, Eventually
consistent) over **ACID**: prioritize availability and partition tolerance, accept that replicas
converge *eventually* ([Ch 32 CAP](../07-distributed-theory/ch32-cap-pacelc-consistency.md)). That
trade buys scale and availability but means a read might return stale data and your app must tolerate
it.

But the binary has blurred:
- NoSQL grew up: MongoDB added **multi-document ACID transactions**; DynamoDB added transactions;
  Cassandra has lightweight transactions; many offer **tunable consistency**
  ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- Relational scaled out: Postgres `JSONB` gives schemaless documents; **NewSQL/distributed SQL**
  (Spanner, CockroachDB, Vitess) deliver ACID *and* horizontal scale.

So **don't assume "NoSQL = no transactions" or "relational = can't scale."** Evaluate the *specific*
product's guarantees. The decision is about **data model fit and access patterns**, not tribal labels
— which is exactly what [Chapter 21](ch21-choosing-a-datastore.md) operationalizes.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Relational for everything; maybe Redis as a cache. You almost never *need* dedicated NoSQL yet. Postgres `JSONB` covers "flexible schema." | A specific access pattern (huge writes, deep traversals, metrics firehose) starts to fight the relational model. |
| 🟡 **Growth** | 100s–1,000s req/s | Add a NoSQL store **for a specific job**: Redis (cache/sessions), a TSDB (metrics), a document store (flexible catalog) — alongside, not replacing, relational. **Polyglot persistence** begins ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)). | Operating multiple stores; keeping them in sync; choosing wrong family for a workload. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Wide-column (Cassandra/Scylla) for write-heavy feeds/events; graph for relationship-heavy features; each store chosen by access pattern and scaled (sharding, replication, Part VI). | Cross-store consistency, dual-writes ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)), operational complexity of many databases. |
| 🔴 **Hyperscale** | global, millions QPS | Deeply polyglot: the right specialized store per data domain (feeds → wide-column, graph → custom, metrics → TSDB, core txns → distributed SQL); each tuned to the byte. | Managing many distributed databases; data placement, consistency across them, and cost dominate. |

## 6. Trade-offs & decision guide

- **Relational default vs NoSQL specialization.** Relational gives flexible queries, joins, and ACID —
  right for *most* apps and unknown/evolving query needs. NoSQL trades some of those away for a
  specific win (scale, model fit, flexibility). **Have a specific reason** before leaving relational.
- **Schema flexibility vs safety.** Document/schemaless eases evolution but moves schema enforcement
  into (error-prone) app code; relational schemas catch errors but need migrations. Postgres `JSONB`
  often gives both.
- **Scale/availability vs consistency (BASE vs ACID).** Many NoSQL stores favor availability + scale
  with eventual consistency; great for data that tolerates staleness (feeds, counters), wrong for data
  that doesn't (money, inventory). Decide per dataset.
- **Query-first vs flexible querying.** Wide-column/KV demand you design around known queries (fast,
  scalable, but rigid); relational/document support ad-hoc queries (flexible, but less extreme scale).
  Pick based on how well you know your access patterns.
- **One store vs polyglot.** One database is simpler to operate; polyglot fits each job better but
  multiplies operational and consistency burden ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)).
  Add a store only when a real workload justifies it.

**Decision guide (which family, if not relational):**
1. Look up by key, need speed/cache? → **key-value** (Redis/DynamoDB).
2. Object-shaped, flexible-schema records read/written whole? → **document** (or Postgres `JSONB`).
3. Massive writes, known query-by-partition, linear scale? → **wide-column** (Cassandra/Scylla).
4. Relationships and multi-hop traversal are the core feature? → **graph** (Neo4j/Neptune).
5. Timestamped metrics/events queried by time range? → **time-series** (Timescale/Influx/Prometheus).
6. None clearly fit / unknown future queries / need ACID + joins? → **stay relational.**

## 7. Failure modes & war stories

- **NoSQL to "scale" prematurely.** A startup at a few hundred req/s rebuilt on a document store to
  "scale," lost joins and transactions, and reimplemented referential integrity and multi-record
  consistency in app code — badly, with bugs. They had a *modeling* problem a single Postgres solved.
  ([Ch 15](ch15-relational-and-acid.md)'s war story, recurring because it's so common.)
- **Wrong family for the workload.** A team chose a **graph** database for what was really key-value
  lookups (no traversals), inheriting graph's scaling difficulty for zero benefit; another used a
  **document** store for highly relational data and drowned in manual joins and duplicate-data
  inconsistencies. Match the *family* to the *access pattern*.
- **Wide-column with the wrong partition key.** A Cassandra table was partitioned so that one
  partition (a celebrity, a hot tenant) received a huge share of traffic — a **hot partition** that
  bottlenecked the cluster. And changing a partition key after the fact meant rewriting all the data.
  In wide-column, the partition key *is* the design ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
- **Eventual consistency surprise.** An app assumed read-your-writes on an eventually-consistent store;
  users updated a value and immediately read the *old* one from a lagging replica, filing "it didn't
  save" bugs. The data needed stronger consistency (or read-your-writes routing) — a conscious choice
  the team hadn't made ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Tombstone/queue anti-pattern.** Using a wide-column store as a delete-heavy queue piled up
  tombstones and poisoned reads ([Ch 16](ch16-storage-engines.md)) — the LSM gotcha, met again because
  the wrong tool was used for a queue (use a real queue, [Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)).
- **"Schemaless" rot.** A document collection accumulated five years of inconsistent shapes (fields
  renamed, types drifting) because nothing enforced structure; queries had to handle every historical
  variant. Schemaless isn't free — you pay in application-code discipline.

## 8. Summary & cheat sheet

- "NoSQL" is **not one thing** — it's **five+ families**, each optimized for a *specific* access
  pattern relational handles awkwardly. Relational stays the **default**; reach for NoSQL with a
  **specific reason**.
- **Key-value** (Redis/DynamoDB): O(1) lookup by key — caching, sessions, counters. **Document**
  (MongoDB / Postgres `JSONB`): whole flexible-schema objects by id/field — catalogs, profiles,
  content. **Wide-column** (Cassandra/Scylla/Bigtable): massive writes, query-by-partition, linear
  scale — feeds, events, IoT. **Graph** (Neo4j/Neptune): multi-hop relationship traversal — social,
  recommendations, fraud. **Time-series** (Timescale/Influx/Prometheus): timestamped data by range —
  metrics, sensors.
- **BASE** (basically available, eventually consistent) is many NoSQL stores' trade vs **ACID** —
  scale/availability for staleness. Fine for tolerant data, wrong for money/inventory. Decide per
  dataset.
- The **SQL-vs-NoSQL war is over**: relational absorbed JSON + scale (Postgres `JSONB`, NewSQL); NoSQL
  added transactions + SQL. **Choose by data model & access pattern, not tribe** — and check the
  *specific* product's real guarantees.
- The recurring failure is **wrong family / premature adoption**: graph for KV, document for relational
  data, wide-column with a hot partition key. Match family to access pattern.

### Quick card

```
KEY-VALUE   key→value, O(1)        Redis/DynamoDB     → cache, sessions, counters
DOCUMENT    JSON objects by field  MongoDB/JSONB      → catalogs, profiles, content (flexible schema)
WIDE-COLUMN partitioned, LSM       Cassandra/Scylla   → huge writes, feeds/events (query-first, hot-key danger)
GRAPH       nodes+edges traversal  Neo4j/Neptune      → social, recs, fraud (multi-hop), hard to shard
TIME-SERIES (time,val,tags)        Timescale/Influx   → metrics, IoT, range+aggregate
ACID vs BASE: many NoSQL = eventual consistency (avail/scale over freshness) — decide per dataset
default = relational. Postgres JSONB + Timescale = NoSQL-ish INSIDE relational. Choose by ACCESS PATTERN, not hype.
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 2 ("Data Models and Query Languages")
  contrasts relational, document, and graph models rigorously.
- *NoSQL Distilled*, Sadalage & Fowler — a concise tour of the families and aggregate-oriented modeling.
- DynamoDB, Cassandra, MongoDB, Neo4j, and TimescaleDB documentation — each family's data-modeling
  guide (read the "data modeling" chapter, it's where people go wrong).
- The Dynamo paper (Amazon, 2007) — the intellectual root of KV/wide-column + eventual consistency
  ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- Next: [Ch 21 — Choosing a Datastore](ch21-choosing-a-datastore.md), a decision framework that turns
  this map into a pick.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 19 — Query Optimization & Connection Pooling](ch19-query-optimization-pooling.md) | Next: [Ch 21 — Choosing a Datastore: A Decision Framework](ch21-choosing-a-datastore.md) | [Index](../../README.md)_
