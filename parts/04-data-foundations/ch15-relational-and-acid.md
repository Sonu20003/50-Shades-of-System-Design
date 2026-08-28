---
type: chapter
chapter: 15
part: "IV - Data Storage Foundations"
title: "Relational Databases & ACID"
slug: relational-and-acid
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [life-of-a-request, single-server-and-its-limits]
---

# Chapter 15 - Relational Databases & ACID

> **The one-line promise:** After this chapter you'll understand precisely what ACID guarantees
> (and what it doesn't), how a relational database actually keeps your data safe and consistent via
> the write-ahead log and constraints, and why "just use Postgres" is the correct default answer far
> more often than the internet admits.

---

## 1. Why this matters

The data tier is where systems live or die. You can lose a cache, restart an app server, or drop a
request — annoying but recoverable. **Corrupt or lose committed data and you may never get it back,
and your users may never forgive you.** This is why the database is the most consequential choice in
your architecture, why so much of this book orbits protecting it, and why we start the data part
with the technology that has earned the default slot for fifty years: the **relational database**.

Here's the scenario that makes ACID visceral. A user transfers $100 from account A to B. Your code:
(1) subtract $100 from A, (2) add $100 to B. The server crashes *between* step 1 and step 2. Without
ACID, $100 has simply vanished — debited from A, never credited to B. Multiply by millions of
transactions and concurrent access, add a power failure mid-write, and you understand why databases
are paranoid, complicated pieces of software. ACID is the set of promises that makes "money can't
vanish" *true* even when everything goes wrong — crashes, concurrency, power loss.

The industry spent the 2010s declaring SQL dead and chasing NoSQL, then quietly came back: NoSQL
databases added transactions and SQL interfaces; relational databases (Postgres especially) scaled
further than anyone expected. The mature take this chapter argues: **start relational, understand
what ACID buys you, and leave it only when you have a specific, measured reason** — which the rest of
Part IV will help you recognize.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Define the **relational model** (tables, rows, keys, relationships, the schema) and why it endures.
- [ ] Explain **ACID** — Atomicity, Consistency, Isolation, Durability — precisely, with examples of each.
- [ ] Describe how the **write-ahead log (WAL)** delivers atomicity and durability and enables crash recovery.
- [ ] Explain **normalization** (1NF→3NF) and why we sometimes deliberately denormalize.
- [ ] Use **constraints, foreign keys, and transactions** to push correctness into the database.
- [ ] Articulate when a relational DB is the right default and the early signs you're outgrowing one.

## 3. Core concepts

- **Relational model** — data organized as **tables** (relations) of **rows** (tuples) and
  **columns** (attributes), with a fixed **schema** (types/constraints), related by **keys**.
- **Primary key** — a column (or set) uniquely identifying each row. **Foreign key** — a column
  referencing another table's primary key, enforcing **referential integrity**.
- **SQL** — the declarative language for defining and querying relational data; you say *what* you
  want, the engine decides *how* ([Ch 19](ch19-query-optimization-pooling.md)).
- **Transaction** — a unit of work that executes **all-or-nothing**; bounded by `BEGIN` … `COMMIT`/
  `ROLLBACK`.
- **ACID** — the four guarantees a transaction provides: **A**tomicity, **C**onsistency,
  **I**solation, **D**urability.
- **Write-Ahead Log (WAL)** — an append-only log of changes written *before* the data files are
  updated; the mechanism behind durability, atomicity, and crash recovery (also called the redo log
  / journal / xlog).
- **Normalization** — organizing data to eliminate redundancy so each fact is stored **once**;
  formalized as normal forms (1NF, 2NF, 3NF…).
- **Constraint** — a rule the database enforces on data (NOT NULL, UNIQUE, CHECK, FK), making
  invalid states *impossible to store*.
- **OLTP vs OLAP** — **OLTP** (Online Transaction Processing): many small read/write transactions
  (the app database). **OLAP** (Online Analytical Processing): large analytical scans (the warehouse).
  Relational DBs do both, but are tuned differently.

## 4. Deep dive

### 4.1 Why the relational model won (and stays won)

The relational model (Codd, 1970) made a radical bet: **separate the logical data from the physical
storage.** You describe *what* data you have and *what* you want; the engine handles *how* it's stored
and retrieved. That decoupling bought durability of a different kind — the model outlived decades of
hardware and access-pattern changes. Its enduring strengths:

- **Declarative queries (SQL):** express complex questions (joins, aggregates, filters) without
  writing traversal code; the optimizer finds an efficient plan.
- **A schema as a contract:** types and constraints catch errors at write time and document the data's
  shape. Structure is enforced, not hoped for.
- **Relationships and joins:** model real-world connections (users → orders → items) and query across
  them without duplicating data.
- **ACID transactions:** the correctness guarantees below — the crown jewels.
- **Maturity:** decades of battle-tested optimizers, tooling, expertise, and operational knowledge.
  Boring, in the best sense ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md): "choose
  boring technology").

The NoSQL movement traded some of these away for scale/flexibility; much of Part IV–VI is about *when*
that trade is worth it ([Ch 20](ch20-nosql-landscape.md), [Ch 21](ch21-choosing-a-datastore.md)). But
the default remains relational, because most applications genuinely have related, structured data that
must stay correct.

### 4.2 ACID, precisely

ACID is four distinct promises. People blur them; you shouldn't.

**A — Atomicity: all-or-nothing.**
A transaction's operations either *all* take effect or *none* do. The money transfer either debits A
*and* credits B, or does neither — never half. If anything fails (crash, error, `ROLLBACK`), the
database undoes every partial change. Atomicity is what makes the opening "$100 vanished" scenario
impossible.

**C — Consistency: invariants preserved.**
A transaction moves the database from one *valid* state to another, never leaving it violating its
declared rules (constraints, foreign keys, triggers). If a transaction would violate `balance >= 0`
or an FK, it's rejected. ⚠️ Note: this "C" is the weakest/most-debated letter — it's really about
*your* defined invariants (and partly the app's responsibility), and is a different concept from the
"consistency" in CAP ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)). Don't
conflate them.

**I — Isolation: concurrent transactions don't corrupt each other.**
Transactions running at the same time produce results *as if* they ran one after another (the gold
standard, *serializability*). Without isolation, two concurrent transfers can interleave and produce
a wrong balance (a *race condition*). Isolation is so rich it gets its own chapter — there are
**levels** of it, each trading correctness for concurrency
([Ch 18](ch18-transactions-and-isolation.md)).

**D — Durability: committed means permanent.**
Once the database says `COMMIT` succeeded, the data survives crashes, power loss, and restarts. You
can pull the plug the instant after commit and the data is there on reboot. Durability is delivered by
the WAL (next).

> **The one-sentence test:** *Atomicity* = all-or-nothing within a txn; *Consistency* = rules never
> broken; *Isolation* = concurrency is safe; *Durability* = committed survives crashes.

### 4.3 The Write-Ahead Log: how atomicity + durability actually work

Here's the engineering crux, and it's beautiful. The database can't safely update its data files in
place — a crash mid-update would leave them half-written and corrupt. The solution is the
**Write-Ahead Log (WAL)**: the *rule that you write the change to an append-only log on durable
storage* ***before*** *touching the actual data pages.*

```mermaid
flowchart TB
    T["Transaction: UPDATE accounts ..."] --> WAL["1. Append change record to WAL<br/>(sequential write → fsync to disk)"]
    WAL --> COMMIT["2. WAL durable → COMMIT acknowledged to client"]
    COMMIT --> MEM["3. Update in-memory pages (buffer pool)"]
    MEM --> FLUSH["4. Dirty pages flushed to data files LATER<br/>(checkpoint, in background)"]
```

Why this works:
- **Durability:** the commit is acknowledged only *after* the WAL record is safely on disk
  (`fsync`). Even if the machine dies before the data files are updated, the change is in the log.
- **Crash recovery:** on restart, the database **replays** the WAL — re-applying committed changes
  that hadn't reached the data files (**redo**) and rolling back uncommitted ones (**undo**). It
  reconstructs a consistent state from the log.
- **Atomicity:** a transaction's WAL records are tied to its commit; if it never committed, recovery
  undoes its effects entirely.
- **Performance bonus:** WAL writes are **sequential appends** (fast even on disks — recall
  [Appendix A](../../appendices/a-numbers-to-know.md): sequential ≫ random), while the random updates
  to data files are batched and deferred to **checkpoints** in the background. The log makes the
  database both *safe* and *fast*.

This single mechanism — log first, apply later, replay on recovery — recurs everywhere in distributed
systems: it's the heart of database replication ([Ch 26](../06-scaling-data/ch26-replication.md)),
the inspiration for the Kafka log ([Ch 38](../08-async-event-driven/ch38-the-log-kafka.md)), and the
basis of event sourcing ([Ch 39](../08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)). **The log
is the source of truth; the data files are just a fast cache of it.** Internalize that.

### 4.4 fsync, the buffer pool, and the durability dial

Two implementation details that matter operationally:

- **The buffer pool** is the database's in-memory cache of data pages. Reads and writes hit memory;
  pages are flushed to disk lazily. A well-sized buffer pool (often most of the machine's RAM) is why
  a "disk database" mostly runs at memory speed for hot data. Sizing it is the #1 DB tuning knob.
- **`fsync` is the durability boundary.** Durability requires forcing the WAL to *physical* disk, not
  just the OS cache. This is the cost of "D" — a real disk sync per commit (mitigated by group commit,
  battery-backed caches, NVMe). Some systems let you **relax** durability (async/▁delayed fsync) for
  throughput, accepting that the last few milliseconds of commits could be lost on a crash. That's a
  legitimate dial — *if you choose it consciously* (e.g. fine for non-critical telemetry, never for
  payments).

### 4.5 Normalization vs denormalization

**Normalization** organizes data so each fact lives in exactly **one place**, related by keys:

```
DENORMALIZED (redundant)                NORMALIZED (3NF)
orders(id, customer_name,               customers(id, name, email, address)
       customer_email,                  orders(id, customer_id → customers.id, total)
       customer_address, total)         order_items(id, order_id, product_id, qty)
       repeated for every order!        products(id, name, price)
```

The normal forms, briefly: **1NF** (atomic values, no repeating groups), **2NF** (no partial
dependency on part of a composite key), **3NF** (no transitive dependencies — non-key columns depend
only on the key). The practical payoff of 3NF: **no update anomalies** — change a customer's email in
*one* row, not in every order they ever placed; no risk of contradictory copies.

The cost: **joins**. Reading an order with its customer and items now requires joining several tables.
For OLTP that's usually cheap (indexed joins on a single box). At scale, joins across huge or
sharded tables get expensive, which is when teams **deliberately denormalize** — store redundant
copies to avoid joins, trading write complexity and consistency risk for read speed
([Ch 22](ch22-data-modeling-for-scale.md)). The discipline: **normalize by default, denormalize on
purpose** with eyes open.

### 4.6 Push correctness into the database

A relational database is not just storage — it's a **correctness engine**. Use it:
- **Constraints** (NOT NULL, UNIQUE, CHECK, FK) make invalid states *unstorable*. A `UNIQUE(email)`
  prevents duplicate accounts even under concurrent signups — something app code alone races on.
- **Foreign keys** enforce that references are valid (no orphan order pointing at a deleted customer).
- **Transactions** wrap multi-step operations so partial failures can't corrupt state.
- **The schema** documents and enforces the shape of your data.

A recurring junior mistake is to enforce these rules only in application code "for flexibility,"
then discover the database is full of impossible data (negative balances, orphaned rows, duplicate
emails) because two requests raced or a code path forgot the check. The database enforces invariants
*atomically and for everyone*. Let it.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One relational DB (Postgres/MySQL), normalized schema, real constraints + transactions. Often colocated with the app. This carries you remarkably far. | The DB is a SPOF; backups untested; one slow query or lock stalls everything. |
| 🟡 **Growth** | 100s–1,000s req/s | DB on its own box; right-sized buffer pool; **read replicas** for read scaling; connection pooling ([Ch 19](ch19-query-optimization-pooling.md)); WAL-based backups + PITR. Still one primary for writes — fine for most. | Write throughput on the single primary; replica lag; big tables; expensive joins. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Tune heavily (indexes, query plans); cache aggressively (Part V); consider **denormalization** for hot reads; partition large tables; evaluate sharding ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)) or distributed SQL when the single primary's writes saturate. | Single-primary write ceiling; cross-shard transactions; ACID gets harder as you distribute. |
| 🔴 **Hyperscale** | global, millions QPS | Sharded relational (Vitess/Citus) or **NewSQL/distributed SQL** (Spanner, CockroachDB) that preserve ACID across nodes via consensus ([Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md)); polyglot persistence ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)); data tiered by access pattern. | Distributed ACID's latency cost; global consistency vs availability (CAP); data placement and the speed of light. |

> The throughline: a single relational primary scales **up** and **out for reads** easily; the hard
> wall is **write throughput on one primary**, which is what pushes you toward sharding or distributed
> SQL — the central tension of Part VI.

## 6. Trade-offs & decision guide

- **ACID safety vs performance.** Strong durability (`fsync` per commit) and isolation cost latency
  and limit concurrency. You can dial them down (relaxed durability, lower isolation levels) for
  throughput — but only where the data tolerates it. Default to safe; relax consciously.
- **Normalized vs denormalized.** Normalized = no anomalies, less storage, but join cost. Denormalized
  = fast reads, but redundant data you must keep in sync (a consistency liability). Normalize first.
- **Schema rigidity vs flexibility.** A fixed schema catches errors and documents intent but makes
  rapid/loose data shapes awkward (migrations needed). This is the main pull toward document stores —
  though modern Postgres `JSONB` gives you schemaless columns *inside* a relational DB, often the best
  of both ([Ch 20](ch20-nosql-landscape.md)).
- **Relational vs NoSQL (the big one).** Relational wins for related, structured data needing
  correctness and flexible queries — i.e. *most apps*. NoSQL wins for specific access patterns,
  extreme scale, or flexible schemas (Ch 20–21). Don't reach for NoSQL to "scale" before you've hit a
  *measured* relational ceiling.

**Decision guide:**
1. Building almost anything with related, structured data that must stay correct? → **relational by
   default** (Postgres is the safe pick).
2. Need correctness under concurrency/failure (money, inventory, bookings)? → relational + real
   **transactions and constraints**, non-negotiable.
3. Hitting a *measured* single-primary **write** ceiling? → read on to sharding/distributed SQL (Part
   VI) — not before.

## 7. Failure modes & war stories

- **The non-atomic money transfer.** App code debited account A, then crashed before crediting B,
  with no transaction wrapping the two — money vanished, and reconciliation was a nightmare. Wrapping
  both writes in a single transaction (atomicity) makes this *impossible*. The canonical reason ACID
  exists.
- **Invariants in app code, not the DB.** A team enforced "unique email" only in application logic;
  two concurrent signups raced past the check and created duplicate accounts, breaking login. A
  `UNIQUE` constraint enforces it atomically for all callers. Push invariants into the database.
- **Relaxed durability surprise.** A service ran with `fsync` effectively disabled (or
  `synchronous_commit=off`) for speed; a power loss lost the last seconds of "committed" orders, which
  customers had been charged for. Relaxed durability is a valid choice — but only when you've decided
  the data can tolerate it.
- **The unindexed lock pile-up.** A long-running transaction held locks on a hot table while doing
  slow work; concurrent transactions queued behind it and the app's connection pool filled, cascading
  into a full outage. Keep transactions **short**; do slow work outside them
  ([Ch 18](ch18-transactions-and-isolation.md), [Ch 19](ch19-query-optimization-pooling.md)).
- **Untested backups.** A company had nightly backups but had never tested a restore; when they
  needed it, the backups were corrupt/incomplete and they lost data. The WAL enables point-in-time
  recovery — but only if you *test* restores. A backup you haven't restored is a hope, not a backup.
- **"NoSQL will scale better" — prematurely.** A startup rebuilt on a NoSQL store to "scale" at a
  few hundred req/s, lost transactions and joins, and spent months reimplementing referential
  integrity and consistency in application code — badly. They didn't have a scale problem; they had a
  modeling problem a single Postgres would have solved.

## 8. Summary & cheat sheet

- The **database is the most consequential component** — you can lose almost anything *but* committed
  data. Start **relational**; it's the right default for related, structured, correctness-critical
  data (most apps).
- **ACID, precisely:** **A**tomicity (all-or-nothing), **C**onsistency (invariants preserved — and ≠
  CAP's consistency), **I**solation (safe concurrency, has *levels*, [Ch 18](ch18-transactions-and-isolation.md)),
  **D**urability (committed survives crashes).
- The **Write-Ahead Log** is the engine of atomicity + durability + crash recovery: **log the change
  before applying it**, ack commit after the WAL is `fsync`'d, replay on restart. **The log is the
  source of truth; data files are a cache of it** — a pattern that recurs across the whole book.
- **Normalize by default** (each fact stored once → no update anomalies); **denormalize on purpose**
  for read speed, accepting the consistency cost.
- **Push correctness into the DB**: constraints, foreign keys, transactions make invalid states
  unstorable — don't enforce invariants only in app code.
- The scaling wall is **write throughput on a single primary** (reads scale via replicas); that's
  what eventually pushes you to sharding or distributed SQL (Part VI).

### Quick card

```
ACID: Atomic (all-or-nothing) · Consistent (invariants, ≠ CAP-C) · Isolated (safe concurrency, see Ch18) · Durable (survives crash)
WAL: write change to append-only log → fsync → ack COMMIT → apply to pages later (checkpoint); replay on crash
"the log is truth, data files are its cache"     buffer pool = in-RAM page cache (size it big)
normalize (fact stored once, no anomalies) → denormalize ONLY on purpose for read speed
push invariants into DB: UNIQUE/FK/CHECK/transactions (app-only checks race)
default = Postgres. Leave relational only for a MEASURED single-primary WRITE ceiling.
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 7 (transactions) is the best modern
  treatment of ACID and isolation.
- E. F. Codd, *"A Relational Model of Data for Large Shared Data Banks"* (1970) — the founding paper.
- *PostgreSQL Documentation* — WAL, MVCC, and the buffer pool internals, exceptionally well written.
- *Database Internals*, Alex Petrov — storage engines, WAL, and recovery in depth (pairs with
  [Ch 16](ch16-storage-engines.md)).
- "Choose Boring Technology," Dan McKinley — why the mature relational DB is usually the right call.
- Next: [Ch 16 — Storage Engines: B-Trees vs LSM-Trees](ch16-storage-engines.md), how the bytes are
  actually laid out under the WAL.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 14 — TLS, mTLS & the Economics of Connections](../03-edge-and-network/ch14-tls-and-connections.md) | Next: [Ch 16 — Storage Engines: B-Trees vs LSM-Trees](ch16-storage-engines.md) | [Index](../../README.md)_
