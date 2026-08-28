---
type: chapter
chapter: 18
part: "IV - Data Storage Foundations"
title: "Transactions, Isolation Levels & Locking"
slug: transactions-and-isolation
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, storage-engines]
---

# Chapter 18 - Transactions, Isolation Levels & Locking

> **The one-line promise:** After this chapter you'll understand the concurrency anomalies that
> corrupt data (dirty reads, lost updates, write skew), the isolation levels that prevent them and
> what each costs, how MVCC lets readers and writers coexist without blocking, and how to avoid
> deadlocks and the dreaded "my isolation level wasn't strong enough" bug.

---

## 1. Why this matters

Isolation — the "I" in ACID ([Ch 15](ch15-relational-and-acid.md)) — is the guarantee most engineers
*think* they understand and most actually don't, and the gap costs real money. Here's the trap that
catches everyone once: two users click "buy the last ticket" at the same instant. Both transactions
read `seats_available = 1`, both check "1 > 0, OK," both decrement to 0, both commit. You've sold one
seat twice. The code looks correct. Each transaction in isolation is correct. The bug only appears
under **concurrency**, and only at the **isolation level you happened to be running** — which, by
default, in most databases, is *not* strong enough to prevent it.

This is why isolation is subtle and dangerous: the anomalies are invisible in testing (you don't hit
the exact interleaving), invisible in code review (each transaction reads fine), and show up in
production as irreproducible "how did we sell 101 of 100?" tickets. Worse, the default isolation
level in PostgreSQL, Oracle, and SQL Server is **Read Committed** — which permits lost updates and
write skew. Most applications run at a level weaker than their developers assume.

This chapter makes the invisible visible: the named anomalies, the levels that stop them, the cost
of each level, and the concrete patterns (`SELECT ... FOR UPDATE`, optimistic locking, serializable
isolation) to write concurrency-safe code. It's difficulty 4 because correctness under concurrency is
genuinely hard — but the payoff is never shipping the double-sold-ticket bug.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Name and recognize the concurrency **anomalies**: dirty read, non-repeatable read, phantom read, lost update, write skew.
- [ ] Map the four **isolation levels** (Read Uncommitted → Serializable) to which anomalies they prevent.
- [ ] Explain **MVCC** and why readers don't block writers (and vice versa) in modern databases.
- [ ] Distinguish **pessimistic** (locking) from **optimistic** (version-check) concurrency control.
- [ ] Prevent lost updates with `SELECT ... FOR UPDATE` or optimistic version checks.
- [ ] Diagnose and avoid **deadlocks**, and explain why **Read Committed is the default** (and its risks).

## 3. Core concepts

- **Transaction** — an all-or-nothing unit of work (`BEGIN`…`COMMIT`/`ROLLBACK`,
  [Ch 15](ch15-relational-and-acid.md)).
- **Isolation level** — how much concurrent transactions are shielded from each other's in-progress
  effects; a dial trading **correctness** for **concurrency/performance**.
- **Anomaly (phenomenon)** — a specific way concurrent transactions can produce a wrong result.
- **Serializability** — the gold standard: the outcome is equivalent to running the transactions
  *one at a time* in some order. No anomalies, period.
- **MVCC (Multi-Version Concurrency Control)** — keeping multiple versions of each row so readers see
  a consistent **snapshot** without blocking writers; how Postgres, MySQL/InnoDB, Oracle achieve
  isolation.
- **Snapshot** — a consistent view of the database as of a point in time, seen by a transaction.
- **Pessimistic locking** — prevent conflicts by acquiring **locks** up front (assume conflict).
- **Optimistic locking** — allow concurrent work, detect conflict at commit via a **version**/check
  (assume no conflict).
- **Deadlock** — two transactions each holding a lock the other needs; the database aborts one.
- **Lock granularity** — row-level vs page vs table locks; finer = more concurrency, more overhead.

## 4. Deep dive

### 4.1 The anomalies (what can go wrong)

Concurrency bugs have precise names. Learn to *see* them:

- **Dirty read:** T2 reads data T1 has written but **not committed**; if T1 rolls back, T2 read a
  value that never existed. (Reading someone's uncommitted, possibly-doomed work.)
- **Non-repeatable read:** T1 reads a row, T2 updates+commits it, T1 reads it **again** and gets a
  *different* value within the same transaction. The same query, two answers.
- **Phantom read:** T1 runs a range query (`WHERE status='pending'` → 5 rows), T2 inserts a matching
  row and commits, T1 re-runs the query and now sees 6 rows. New rows *appear* in a repeated query.
- **Lost update:** two transactions read the same value, both modify it based on what they read, both
  write — one update silently overwrites the other. (The double-sold ticket; the "increment a
  counter" race.)
- **Write skew:** two transactions read an overlapping set, each makes a decision that's valid *given
  what it read*, but together they violate an invariant. Classic: two doctors are on call; each checks
  "at least one other doctor is on call → I can go off call," both see the other, both go off call →
  **zero** doctors on call. Neither transaction broke a rule alone; together they did. (The subtlest
  and most dangerous anomaly — and the one weaker levels miss.)

### 4.2 The isolation levels (the SQL standard, and reality)

The SQL standard defines four levels by which anomalies they forbid. **Higher = safer but less
concurrent.**

| Level | Dirty read | Non-repeatable read | Phantom | Lost update / Write skew | Notes |
|-------|:----------:|:-------------------:|:-------:|:------------------------:|-------|
| **Read Uncommitted** | possible | possible | possible | possible | almost never useful; Postgres treats it as Read Committed |
| **Read Committed** | prevented | possible | possible | **possible** | **the common default** (Postgres, Oracle, SQL Server) |
| **Repeatable Read** | prevented | prevented | possible* | possible (write skew) | MySQL/InnoDB default; *Postgres's RR (snapshot) also blocks phantoms |
| **Serializable** | prevented | prevented | prevented | **prevented** | the gold standard; full correctness, highest cost |

⚠️ **Three things that bite people:**
1. **The default (Read Committed) permits lost updates and write skew.** The ticket bug runs fine at
   the default. Don't assume your default protects you.
2. **The standard's definitions are loose**, so "Repeatable Read" means *different things* in
   different databases. Postgres's "Repeatable Read" is actually **Snapshot Isolation** (prevents
   phantoms but still allows write skew); MySQL's differs again. **Know your specific engine's
   semantics**, not just the standard's label.
3. **Serializable has a cost:** it must detect/prevent all conflicts, which means either heavy locking
   or (in Postgres's **Serializable Snapshot Isolation**) aborting transactions that would violate
   serializability — so your app must be ready to **retry** aborted transactions.

### 4.3 MVCC: how readers and writers stop fighting

Old databases used **read locks** — a reader blocked writers and vice versa, killing concurrency.
Modern databases use **MVCC**: instead of overwriting a row, an update writes a **new version** and
keeps the old one. Each transaction sees a **snapshot** — the set of row versions committed as of when
it started (or each statement, depending on level).

```
Row "seats" history (versions):
  v1: seats=2  (committed, visible to txns that started before v2)
  v2: seats=1  (committed later)
  v3: seats=0  (uncommitted by T_writer)

T_reader (snapshot at v2 time): sees seats=1  — does NOT block, does NOT see v3
T_writer: works on v3 in parallel
```

Consequences:
- **Readers never block writers; writers never block readers.** A long analytical read sees a stable
  snapshot while writes proceed. This is huge for concurrency.
- **Writers still conflict with writers** on the same row (someone has to win) — handled by row locks
  or version checks.
- **The cost is garbage:** old versions accumulate and must be cleaned up. In Postgres this is
  **`VACUUM`** (autovacuum); neglect it and you get **table/index bloat** (the B-tree space-amp from
  [Ch 16](ch16-storage-engines.md)) and even transaction-ID **wraparound** danger. In InnoDB it's the
  purge thread + undo logs. MVCC's elegance is paid for in housekeeping.

### 4.4 Preventing lost updates: pessimistic vs optimistic

The ticket/counter race needs explicit handling because Read Committed won't save you. Two strategies:

**Pessimistic locking — lock the row, then act:**
```sql
BEGIN;
SELECT seats FROM events WHERE id = 7 FOR UPDATE;   -- locks the row; others wait
-- now no one else can modify row 7 until we commit
UPDATE events SET seats = seats - 1 WHERE id = 7;
COMMIT;                                              -- lock released
```
`FOR UPDATE` makes concurrent buyers **serialize** on that row — correct, simple, but holds a lock
(reduces concurrency, risks deadlocks and lock waits if held too long). Good for high-contention,
short operations.

**Optimistic locking — detect conflict at write time via a version:**
```sql
-- read: seats=1, version=42
UPDATE events SET seats = 0, version = 43
 WHERE id = 7 AND version = 42;     -- affects 0 rows if someone else already bumped version
-- if rowcount == 0 → someone changed it first → ABORT & RETRY
```
No locks held between read and write; conflicts are *rare-path* and resolved by retry. Great for
**low-contention** workloads (fewer locks, better throughput); wasteful under high contention (lots of
retries). This is also how you do safe concurrent updates over stateless HTTP (the version is the
classic ETag/`If-Match` pattern, [Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)).

> **A third option for simple counters:** push the operation into the database atomically —
> `UPDATE … SET seats = seats - 1 WHERE id = 7 AND seats > 0`. The DB applies it atomically and you
> check the row count. Often the simplest correct fix; let the database do the concurrency control.

**Pessimistic vs optimistic, in one line:** pessimistic assumes conflict and pays *upfront* with
locks (best under high contention); optimistic assumes no conflict and pays *on the rare collision*
with a retry (best under low contention).

### 4.5 Deadlocks

A **deadlock** is two transactions each holding a lock the other wants:

```
T1: locks row A ... wants row B
T2: locks row B ... wants row A     → neither can proceed
```

The database detects the cycle and **aborts one** (the "victim"), which your app must catch and
retry. Reduce deadlocks by:
- **Acquiring locks in a consistent order** everywhere (always lock A before B). The single most
  effective fix.
- **Keeping transactions short** — less time holding locks
  ([Ch 15](ch15-relational-and-acid.md)'s lock pile-up war story).
- **Lowering contention** (finer-grained operations, less hot-row sharing).
- **Being ready to retry** — deadlock aborts are normal under load; idempotent retry
  ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)) handles them gracefully.

### 4.6 Choosing a level (and keeping transactions short)

Practical guidance:
- **Default (Read Committed)** is fine for most operations *as long as you explicitly handle the
  lost-update/write-skew cases* with `FOR UPDATE`, optimistic versions, or atomic DB operations on the
  specific hot rows.
- **Bump to Serializable** for the genuinely tricky invariants (write-skew-prone logic: scheduling,
  balances with constraints across rows, "exactly N of X") — and **add retry logic**, because
  Serializable aborts conflicts.
- **Keep transactions short and tight.** Long transactions hold locks and old MVCC versions, block
  vacuum, and amplify deadlocks. Do slow work (network calls, heavy computation, waiting on a user)
  **outside** the transaction. A transaction that calls an external API while holding a row lock is a
  latent outage.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Use transactions for multi-step writes; default isolation is fine; concurrency is low so anomalies rarely fire. Just keep transactions short. | The first real concurrency (a flash sale, a popular row) surfaces a lost update you never saw in testing. |
| 🟡 **Growth** | 100s–1,000s req/s | Identify hot/contended rows; protect them with `FOR UPDATE`, optimistic versions, or atomic DB updates; understand your engine's *actual* default semantics. Watch for deadlocks; add retries. | Contention on hot rows serializes throughput; long transactions cause lock waits and vacuum/bloat. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Minimize lock scope; move hot-counter contention out of the DB where possible (Redis atomic ops, [Ch 25](../05-caching/ch25-distributed-caching.md)); use Serializable selectively with retries; tune vacuum/purge for MVCC bloat; consider sharding to reduce contention. | Cross-shard / distributed transactions lose single-node ACID ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)); global isolation gets very hard/expensive. |
| 🔴 **Hyperscale** | global, millions QPS | Distributed isolation via consensus + clocks (Spanner's TrueTime, [Ch 34](../07-distributed-theory/ch34-time-clocks-ordering.md)); design to *avoid* cross-partition transactions; contention engineered away (sharded counters, conflict-free types — [Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)). | Strong global isolation fights latency and availability (CAP, [Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)); the speed of light bounds coordination. |

## 6. Trade-offs & decision guide

- **Isolation strength vs concurrency/throughput.** Higher levels prevent more anomalies but reduce
  concurrency (more locking) or cause more aborts (Serializable Snapshot Isolation → retries). Use the
  *lowest* level that's correct **for that operation**, and protect specific hot cases explicitly.
- **Pessimistic vs optimistic locking.** Pessimistic (`FOR UPDATE`) is simple and correct under
  **high contention** but holds locks and risks deadlocks; optimistic (version check) has no held
  locks and shines under **low contention** but wastes work on retries when collisions are frequent.
  Match to contention level.
- **Correctness vs "it works in testing."** Concurrency anomalies don't show up in single-threaded
  tests. Reason about interleavings explicitly for any read-modify-write on shared rows; don't trust
  "it passed."
- **MVCC concurrency vs vacuum/bloat cost.** MVCC gives you non-blocking readers but bills you in
  background cleanup; long transactions and neglected vacuum turn that bill into bloat and outages.
- **Short transactions vs convenience.** Wrapping a lot of work (incl. external calls) in one
  transaction is convenient but holds locks/versions and breeds deadlocks and lag. Keep them short;
  do slow work outside.

**Decision guide:**
1. Read-modify-write on a row multiple clients touch (counter, balance, inventory)? → **`FOR UPDATE`**,
   an **optimistic version**, or an **atomic DB update** — never a bare read-then-write at Read
   Committed.
2. Invariant spanning multiple rows that write-skew could violate (scheduling, "at least one X")? →
   **Serializable** + **retry logic**.
3. Seeing deadlocks? → **consistent lock ordering** + **short transactions** + **retries**.
4. Always: keep transactions short; do network/heavy work outside them; know your engine's real
   default semantics.

## 7. Failure modes & war stories

- **The double-sold ticket / oversold inventory (lost update).** Two buyers read `seats=1`, both
  decrement, both commit → sold twice. Ran perfectly at the Read Committed default. Fixed with
  `SELECT … FOR UPDATE`, an optimistic version check, or an atomic `UPDATE … WHERE seats > 0`. The
  canonical isolation bug, responsible for countless oversold flights, concerts, and limited drops.
- **Write skew with no broken rule.** A scheduling system let two on-call engineers both go off-call
  because each saw the *other* was on-call; the invariant ("≥1 on call") held for each transaction
  individually but not together. Only **Serializable** prevents it — Read Committed *and* Snapshot
  Isolation (Postgres "Repeatable Read") both allow it. The anomaly that humbles experts.
- **"Repeatable Read" meant something different.** A team relied on Postgres "Repeatable Read" to
  prevent write skew (it doesn't — it's Snapshot Isolation) and shipped a subtle data-corruption bug.
  Always check your engine's *actual* guarantees, not the standard's label.
- **The lock held across a network call.** A transaction did `SELECT … FOR UPDATE`, then called a
  slow external payment API *while holding the lock*; under load, locks piled up, the connection pool
  filled, and the app went down ([Ch 15](ch15-relational-and-acid.md)). Never hold a DB lock across
  I/O you don't control.
- **Deadlock storm from inconsistent ordering.** Two code paths updated rows A and B in opposite
  orders; under concurrency they deadlocked constantly, and without retry logic, requests failed.
  Enforcing a single lock order eliminated them.
- **Vacuum neglect → bloat → outage.** A high-update Postgres table with long-running transactions
  blocked autovacuum; dead tuples accumulated, the table and indexes bloated, queries slowed, and disk
  filled — an MVCC-specific failure. Tuning autovacuum and killing long transactions fixed it.

## 8. Summary & cheat sheet

- **Isolation is subtle and the default is weaker than you think.** Most databases default to **Read
  Committed**, which permits **lost updates** and **write skew** — the bugs only appear under
  concurrency and not in tests.
- Learn the **anomalies**: dirty read, non-repeatable read, phantom, **lost update**, **write skew**
  (the subtlest). Levels **Read Uncommitted → Read Committed → Repeatable Read → Serializable** each
  forbid more, at rising cost. **Serializable** = full correctness (but may abort → **retry**).
- **Engine labels lie:** "Repeatable Read" differs across databases (Postgres RR = Snapshot Isolation,
  allows write skew). **Know your engine's real semantics.**
- **MVCC** keeps multiple row versions so **readers don't block writers** (snapshots); the cost is
  **vacuum/bloat** you must manage.
- Stop **lost updates** with **`FOR UPDATE`** (pessimistic), an **optimistic version check**, or an
  **atomic DB update**. Pessimistic for high contention; optimistic for low.
- **Deadlocks:** lock rows in a **consistent order**, keep transactions **short**, and **retry**
  victims.
- **Keep transactions short**; never hold locks across external I/O.

### Quick card

```
anomalies: dirty read · non-repeatable read · phantom · LOST UPDATE · WRITE SKEW (subtlest)
levels: Read Uncommitted < Read Committed (DEFAULT, allows lost update + write skew!) < Repeatable Read < Serializable (full, may abort→retry)
"Repeatable Read" means different things per engine — Postgres RR = Snapshot Isolation (allows write skew). Check YOUR engine.
MVCC: keep row versions → readers don't block writers; cost = VACUUM/bloat
lost update fix: SELECT...FOR UPDATE (pessimistic, high contention) | version check (optimistic, low) | atomic UPDATE...WHERE
deadlock: lock in consistent ORDER + short txns + RETRY
keep transactions SHORT; never hold a lock across a network call
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 7 ("Transactions") is the definitive,
  accessible treatment of these anomalies and levels; read it twice.
- Berenson et al., *"A Critique of ANSI SQL Isolation Levels"* (1995) — why the standard is loose and
  snapshot isolation doesn't fit it.
- *PostgreSQL Documentation* — "Transaction Isolation" and "Concurrency Control" (MVCC, SSI, VACUUM),
  exceptionally clear.
- Martin Kleppmann, *"Hermitage"* (open-source isolation test suite) — shows exactly what each
  database actually does at each level.
- Peter Bailis et al., *"Highly Available Transactions"* — isolation in the distributed setting
  (bridges to Part VII).
- Next: [Ch 19 — Query Optimization & Connection Pooling](ch19-query-optimization-pooling.md), turning
  this correctness foundation into fast, well-pooled queries.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 17 — Indexing Deep Dive](ch17-indexing-deep-dive.md) | Next: [Ch 19 — Query Optimization & Connection Pooling](ch19-query-optimization-pooling.md) | [Index](../../README.md)_
