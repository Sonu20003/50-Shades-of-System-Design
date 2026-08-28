---
type: chapter
chapter: 30
part: "VI - Scaling the Data Tier"
title: "Change Data Capture, the Outbox & the Dual-Write Problem"
slug: cdc-and-outbox
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [polyglot-and-federation, replication, cache-strategies]
---

# Chapter 30 - Change Data Capture, the Outbox & the Dual-Write Problem

> **The one-line promise:** After this chapter you'll understand why "write to the database, then write
> to the queue/cache/search" is a silent data-corruption bug (the dual-write problem), and the two
> patterns that fix it — the **transactional outbox** and **Change Data Capture** — that keep all your
> derived stores reliably in sync with the source of truth.

---

## 1. Why this matters

Polyglot persistence ([Ch 29](ch29-polyglot-and-federation.md)) left us with a problem: data lives in
many stores, and they must stay in sync without a transaction to span them. The naïve solution is what
almost everyone writes first, and it's broken:

```python
# ❌ THE DUAL-WRITE BUG — looks reasonable, corrupts data
db.save(order)                  # write 1: to the database
kafka.publish(OrderCreated)     # write 2: to the message broker
```

What happens when the process **crashes between the two writes**? Or the database commit succeeds but
Kafka is briefly unavailable? You get an order in the database that **no downstream system ever hears
about** — the email never sends, the search index never updates, the analytics never count it. Flip the
order and it's worse: publish the event, then the DB write fails, and now downstream systems act on an
order that **doesn't exist**. There's no atomicity across two systems, so *any* two separate writes can
partially fail and leave them inconsistent — silently, intermittently, and in ways that are
near-impossible to debug after the fact.

This **dual-write problem** is one of the most common and damaging mistakes in distributed systems, and
it hides behind code that looks obviously correct. It's the same demon that drifts your cache
([Ch 24](../05-caching/ch24-cache-strategies.md)), your search index
([Ch 29](ch29-polyglot-and-federation.md)), and your denormalized copies
([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)) out of sync. This chapter presents the
two patterns that actually solve it — the **transactional outbox** and **Change Data Capture (CDC)** —
which together are the backbone of reliable data propagation in modern systems, and the bridge from "I
have many stores" to "they stay consistent." Difficulty 4 because the failure modes are subtle and the
correct solutions are non-obvious.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain the **dual-write problem** and why ordering the two writes either way doesn't fix it.
- [ ] Implement the **transactional outbox** pattern (write data + event in one DB transaction).
- [ ] Explain **Change Data Capture (CDC)** and how it reads the DB log to emit change events.
- [ ] Compare **outbox vs CDC** and when to use each.
- [ ] Reason about **delivery semantics** (at-least-once, idempotency, ordering) in change streams.
- [ ] Use change events to sync caches, search indexes, read models, and other services correctly.

## 3. Core concepts

- **Dual write** — performing two independent writes to two systems (DB + broker/cache/index) with no
  shared transaction; the classic source of cross-store inconsistency.
- **Transactional outbox** — write the business change *and* an "event to publish" row to an **outbox
  table** in the **same database transaction**; a separate process reads the outbox and publishes the
  events. Atomicity comes from the single DB transaction.
- **Change Data Capture (CDC)** — capturing row-level changes by reading the database's **replication
  log / WAL** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md), [Ch 26](ch26-replication.md))
  and emitting them as a stream of change events.
- **Message relay / publisher** — the process that moves outbox rows (or CDC events) to the broker.
- **At-least-once delivery** — events may be delivered more than once (never lost), so consumers must be
  **idempotent** ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Idempotent consumer** — one that processes the same event twice with no additional effect.
- **Log-based propagation** — using the DB's change log as the single ordered source from which all
  derived stores are built (the unifying idea, [Ch 38](../08-async-event-driven/ch38-the-log-kafka.md)).

## 4. Deep dive

### 4.1 Why the dual write can't be fixed by reordering

The instinct is "just order the writes carefully" — but **every ordering fails differently**:

```
Order A: DB first, then publish        Order B: publish first, then DB
  ✓ db.save(order)                        ✓ kafka.publish(event)
  ✗ kafka.publish() — CRASH/fail          ✗ db.save() — CRASH/fail
  → order exists, NO event                → event exists, NO order
  → downstream never learns               → downstream acts on a ghost
```

Retrying doesn't save you either: if you crash *before* the retry, it never happens; if you retry the
second write, the first might have a different outcome by then. The root cause is fundamental: **there is
no atomic transaction spanning two separate systems**, so any "two writes" sequence has a window where
one succeeded and the other didn't. (True cross-system atomicity would need a distributed transaction /
2PC — [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md) — which is slow, blocking, and
usually not worth it; most brokers don't even support it.) The fix isn't better ordering — it's making
the two changes part of **one** atomic write.

### 4.2 The transactional outbox

The key realization: you *can* write atomically to **two tables in the same database** (that's just a
normal ACID transaction, [Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)). So instead
of writing to the DB and the broker, write the business data **and** the event-to-publish into the
**same database**, in **one transaction**:

```mermaid
flowchart LR
    APP[App] -->|ONE transaction| TX[(DB)]
    subgraph TX
      O["orders table (the change)"]
      OB["outbox table (the event to publish)"]
    end
    REL["Relay / publisher<br/>polls or tails outbox"] -->|reads new rows| TX
    REL -->|publishes| K[(Kafka / broker)]
    REL -->|marks sent| OB
```

```sql
BEGIN;
  INSERT INTO orders (...) VALUES (...);                 -- the business change
  INSERT INTO outbox (event_type, payload, created_at)  -- the event to publish
         VALUES ('OrderCreated', '{...}', now());
COMMIT;   -- both succeed or both fail. ATOMIC. No window.
```

A separate **relay** process then reads new outbox rows and publishes them to the broker, marking each
as sent (or deleting it). Crucially:
- **Atomicity is real:** the order and the outbox event commit together — there's no state where one
  exists without the other.
- **The relay is retry-safe:** if it crashes mid-publish, it just re-reads unsent rows and tries again →
  **at-least-once** delivery (an event may publish twice, never zero times). Consumers must therefore be
  **idempotent** (§4.5).
- **The relay reads the outbox** either by **polling** (simple: `SELECT ... WHERE NOT sent`) or by
  **CDC on the outbox table** (efficient: tail the DB log, §4.3).

The outbox turns an unsolvable cross-system atomicity problem into a solved single-database transaction
problem. It's the workhorse pattern for "do X and reliably tell others about it."

### 4.3 Change Data Capture (CDC)

CDC attacks the same problem from a different angle: instead of the *application* writing events, **read
the database's own change log** and turn every committed row change into an event. The database already
writes every change to its **WAL / replication log** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md),
[Ch 26](ch26-replication.md)) — CDC tools (Debezium is the canonical one) connect as if they were a
replica, **tail that log**, and emit a stream of `INSERT/UPDATE/DELETE` events to Kafka or similar:

```mermaid
flowchart LR
    APP[App] -->|normal writes| DB[(Postgres/MySQL)]
    DB -->|WAL / binlog| CDC["CDC (Debezium)<br/>tails the log"]
    CDC --> K[(Kafka)]
    K --> S1[Search index]
    K --> S2[Cache invalidation]
    K --> S3[Read models]
    K --> S4[Analytics / warehouse]
    K --> S5[Other services]
```

Properties:
- **The app does nothing special** — it just writes to its database normally; CDC captures the changes
  out-of-band. No outbox table, no event-publishing code.
- **Nothing is missed:** the log *is* the record of every committed change, in commit order — so the
  change stream is **complete and ordered** (per table/partition). The source of truth and the stream
  can't diverge because the stream is *derived from* the source's own log.
- **It's "the log is the source of truth" again** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)):
  the same WAL that gives crash recovery and replication now feeds caches, search, read models, and
  analytics. One log, many derived views — the foundational idea behind
  [Ch 38–39](../08-async-event-driven/ch38-the-log-kafka.md).

The trade vs outbox: CDC emits *raw row changes* (low-level: "row X column Y changed"), not
business/domain events ("OrderShipped") — so consumers may need to interpret them, and coupling to the DB
schema can leak. The outbox lets you emit *meaningful domain events* you control. (A common hybrid: write
domain events to an outbox table, then use CDC *on the outbox table* to publish them — you get domain
semantics + efficient log-based delivery.)

### 4.4 Outbox vs CDC — choosing

| | **Transactional Outbox** | **Change Data Capture** |
|---|--------------------------|-------------------------|
| Who creates events | the application (explicit) | the DB log (automatic) |
| Event shape | **domain events** you design | **raw row changes** (schema-coupled) |
| App changes needed | yes (write to outbox table) | none (transparent) |
| Infra needed | a relay/poller | a CDC connector (Debezium) + the DB's logical replication |
| Best when | you want clean domain events; few event types; full control | you want *all* changes, many tables, zero app changes, or to bootstrap analytics/search |
| Gotcha | extra table + relay; you must publish events explicitly | events mirror your schema (coupling); needs logical replication enabled |

**Rule of thumb:** use the **outbox** when services should emit deliberate **domain events** as part of
their contract; use **CDC** when you want to **mirror a database's changes** broadly (sync search,
caches, warehouses, replicas) with no application changes. Many large systems use **both** — and the
hybrid (CDC on an outbox table) is increasingly the default.

### 4.5 Delivery semantics: at-least-once + idempotency + ordering

Both patterns give **at-least-once** delivery (events can repeat on retry/crash, never vanish) — exactly
the right guarantee, *if* you handle the consequences:
- **Idempotent consumers are mandatory.** Since an event may arrive twice, processing it twice must be a
  no-op beyond the first. Use the event's unique ID / a dedup table / an upsert keyed on the event, or
  natural idempotency (setting a value is idempotent; incrementing is not)
  ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)). This single requirement is what makes
  at-least-once safe.
- **Ordering** matters for correctness (process `OrderUpdated` after `OrderCreated`). The DB log and a
  partitioned broker preserve order **per key/partition** (e.g. all events for one order in order) but
  not globally — so partition by the entity key ([Ch 38](../08-async-event-driven/ch38-the-log-kafka.md)).
- **Eventual consistency:** derived stores lag the source by the propagation delay (usually ms–seconds).
  Consumers (and your users) must tolerate that window ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).

### 4.6 What change streams are *for*

Once you have a reliable, ordered stream of every change, an enormous amount falls out of it — this is
why CDC/outbox is foundational:
- **Sync search indexes** (Elasticsearch) reliably from the DB — no dual-write drift
  ([Ch 29](ch29-polyglot-and-federation.md), [Ch 31](ch31-search-at-scale.md)).
- **Invalidate/update caches** from the change log — robust cache coherence
  ([Ch 24](../05-caching/ch24-cache-strategies.md)) that beats the stale-set race.
- **Build read models / materialized views** (CQRS, [Ch 39](../08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)).
- **Feed data warehouses / lakes** for analytics (CDC → warehouse is the modern ETL,
  [Ch 41](../08-async-event-driven/ch41-batch-and-pipelines.md)).
- **Integrate microservices** via events instead of a shared database
  ([Ch 29](ch29-polyglot-and-federation.md), [Ch 45](../10-architecture-delivery/ch45-monolith-vs-microservices.md)).
- **Replicate across heterogeneous stores/regions.**

The change log becomes the **single, ordered, reliable nervous system** that keeps a polyglot estate
coherent. That's the payoff.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One DB, no derived stores → no dual-write problem yet. If you must update two things, do it in one DB transaction. | The first derived store (search/cache/another service) appears, and the naïve dual-write quietly corrupts data. |
| 🟡 **Growth** | 100s–1,000s req/s | Replace dual-writes with the **transactional outbox** (or CDC) to reliably sync the first derived stores (search index, cache, an event for another service). Make consumers **idempotent**. | Many event types / stores; ordering and replay; outbox relay throughput; schema coupling (CDC). |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **CDC (Debezium) → Kafka** as the backbone feeding search, caches, read models, warehouse, and services; outbox for domain events; partitioned for per-key ordering; idempotent consumers everywhere. | Stream scale, exactly-once-effect processing, schema evolution, lag of derived stores, operational complexity of the pipeline. |
| 🔴 **Hyperscale** | global, millions QPS | The change log is the central nervous system; all derived data is rebuilt from it; CDC/outbox + stream processing ([Ch 40](../08-async-event-driven/ch40-stream-processing.md)) power the whole data platform; global, multi-region propagation. | Global ordering/consistency, pipeline reliability as a tier-0 dependency, replay/bootstrapping huge datasets. |

## 6. Trade-offs & decision guide

- **Dual-write (don't) vs outbox/CDC (do).** The naïve dual-write is simplest to *write* and silently
  corrupts data; outbox/CDC add a table/connector and a relay but make propagation **reliable**. There is
  no safe "just be careful with ordering" — use a real pattern.
- **Outbox vs CDC.** Outbox = clean **domain events** you control, but app code + a relay; CDC = **all
  changes, zero app changes**, but raw schema-coupled events and logical replication setup. Outbox for
  deliberate contracts; CDC for broad mirroring; **hybrid (CDC-on-outbox)** for both.
- **At-least-once + idempotency vs exactly-once.** True exactly-once is hard/expensive; **at-least-once
  delivery + idempotent consumers** achieves exactly-once *effect* and is the standard, robust choice.
  Build idempotency in from the start.
- **Strong vs eventual consistency of derived stores.** Log-based propagation is **asynchronous** →
  derived stores (search, cache, read models) lag by ms–seconds. You trade immediate consistency for
  reliability and decoupling; ensure your UX tolerates the window
  ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Pipeline as a dependency.** A CDC/outbox backbone is powerful but becomes critical infrastructure
  (its lag/outage stalls all derived data). Monitor lag and treat it as tier-0
  ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

**Decision guide:**
1. Updating a DB **and** another system (broker/cache/index/service)? → **never dual-write.**
2. Want deliberate **domain events** as a service contract? → **transactional outbox.**
3. Want to **mirror all DB changes** to search/cache/warehouse/services with no app changes? → **CDC
   (Debezium → Kafka).**
4. Want both clean events *and* efficient log delivery? → **CDC on an outbox table** (hybrid).
5. **Always:** at-least-once delivery → **idempotent consumers**; partition by entity key for **per-key
   ordering**; monitor propagation **lag**.

## 7. Failure modes & war stories

- **The classic dual-write data loss.** A service saved an order to Postgres then published `OrderPlaced`
  to Kafka as a second write; a deploy/restart killed the process between the two, so the order existed
  but **no downstream system knew** — no confirmation email, no fulfillment, no analytics. Intermittent,
  unreproducible, and discovered only via customer complaints. The outbox (atomic with the order) would
  have made it impossible.
- **The ghost event.** Another service published the event *first*, then wrote the DB; the DB write
  failed, so downstream services processed an order that **never existed**, charging a card for a
  nonexistent purchase. Reordering doesn't fix dual-write — only atomicity does.
- **Search index drift.** Dual-writing to Postgres and Elasticsearch left the index diverged whenever the
  ES write failed; search showed deleted items and missed new ones for days. CDC from the Postgres WAL
  made the index a reliable derived view that **cannot** diverge from the source.
- **Non-idempotent consumer double-counted.** A consumer incremented a revenue counter per `Payment`
  event; at-least-once redelivery (a retry after a transient failure) processed one payment twice and
  inflated revenue. Making the consumer idempotent (dedup on payment ID) fixed it — at-least-once
  *requires* idempotency.
- **Out-of-order processing.** Events for one order were spread across Kafka partitions, so `OrderShipped`
  was processed before `OrderCreated`, and the consumer errored/!created bad state. Partitioning by
  `order_id` (per-key ordering) fixed it.
- **Unbounded outbox table.** The relay published events but never deleted/marked them; the outbox table
  grew to billions of rows and slowed the DB. Outbox rows must be cleaned up (delete-after-publish or a
  retention job).
- **CDC schema coupling bites.** Consumers parsed raw CDC row events tied to the DB schema; a column
  rename in the source broke every downstream consumer at once. Emitting versioned **domain events** (via
  outbox) or a schema-registry/anti-corruption layer decouples them.

## 8. Summary & cheat sheet

- The **dual-write problem:** writing to a DB *and* a second system (broker/cache/index/service) as **two
  separate writes** has no atomicity — a crash/failure between them silently corrupts state. **Reordering
  doesn't fix it; only making the two changes one atomic write does.**
- **Transactional outbox:** write the business change **and** an event row to an **outbox table** in the
  **same DB transaction** (atomic), then a **relay** publishes outbox rows to the broker. Gives reliable,
  **at-least-once** delivery of **domain events** you control.
- **Change Data Capture (CDC):** tail the DB's **WAL/replication log** (Debezium) and emit every committed
  row change as an event — **no app changes**, complete and ordered, "the log is the source of truth."
  Events are raw/schema-coupled.
- **Choose:** outbox for deliberate **domain events**; CDC for **broad mirroring** of all changes;
  **hybrid (CDC-on-outbox)** for both. Many large systems use both.
- Both are **at-least-once** → **idempotent consumers are mandatory** (dedup on event ID / upsert);
  **partition by entity key** for per-key ordering; derived stores are **eventually consistent** (lag).
- The change stream becomes the **reliable, ordered nervous system** syncing search, caches, read models
  (CQRS), warehouses, and services across a polyglot estate ([Ch 29](ch29-polyglot-and-federation.md)) —
  the payoff that makes Part VI's many stores coherent.

### Quick card

```
DUAL-WRITE (db.save THEN kafka.publish) = BROKEN: crash between = corruption. reordering doesn't help — no cross-system atomicity.
OUTBOX: INSERT business row + INSERT event row in ONE db txn (atomic) → relay publishes outbox → broker. domain events, at-least-once.
CDC: tail WAL/binlog (Debezium) → emit every row change → Kafka. no app changes, complete+ordered, raw/schema-coupled. "log is source of truth."
choose: outbox=domain events you control · CDC=mirror all changes, zero app code · hybrid=CDC-on-outbox (both).
at-least-once → consumers MUST be IDEMPOTENT (dedup on event id / upsert). partition by entity key for ORDER. derived = eventually consistent.
change stream feeds: search · cache invalidation · read models (CQRS) · warehouse · service integration. the polyglot nervous system.
```

## 9. Further reading

- Chris Richardson, *microservices.io* — "Transactional Outbox" and "Polling Publisher / Transaction Log
  Tailing" patterns; the canonical reference.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 11 (change data capture, derived data, the log
  as the unifying abstraction). Essential.
- Debezium documentation — production CDC for Postgres/MySQL/Mongo into Kafka.
- Martin Kleppmann, *"Turning the database inside out"* and *"Using logs to build a solid data
  infrastructure"* — the log-centric worldview behind this chapter.
- Next: [Ch 31 — Search at Scale & Inverted Indexes](ch31-search-at-scale.md), a derived store CDC is
  perfect for feeding.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 29 — Polyglot Persistence & Database Federation](ch29-polyglot-and-federation.md) | Next: [Ch 31 — Search at Scale & Inverted Indexes](ch31-search-at-scale.md) | [Index](../../README.md)_
