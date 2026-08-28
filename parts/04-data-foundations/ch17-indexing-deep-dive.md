---
type: chapter
chapter: 17
part: "IV - Data Storage Foundations"
title: "Indexing Deep Dive"
slug: indexing-deep-dive
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [storage-engines, relational-and-acid]
---

# Chapter 17 - Indexing Deep Dive

> **The one-line promise:** After this chapter you'll be able to read a query and know which index
> would make it fast, design composite and covering indexes that turn full-table scans into instant
> lookups, and recognize when an index is silently hurting you instead of helping.

---

## 1. Why this matters

Indexing is the highest-leverage performance skill in all of backend engineering, and the most
common reason a "slow database" is actually a "missing index." A query scanning 50 million rows to
find 10 takes seconds and pins CPU and disk; the *same* query with the right index touches a handful
of pages and returns in under a millisecond. That's a **million-fold** difference from one `CREATE
INDEX`. The number of production fires resolved by adding a single index is staggering — and so is
the number *caused* by adding the wrong ones.

Because indexes feel free ("just add an index!"), they're abused in both directions. Too few, and
your queries scan whole tables and fall over as data grows. Too many, and every write must update
every index — so your write throughput collapses, your storage balloons, and the optimizer gets
confused. Indexes are the canonical space/write-for-read trade-off from
[Chapter 16](ch16-storage-engines.md), made concrete and put in your hands. This chapter teaches you
to wield them deliberately: to look at a query's `WHERE`, `JOIN`, `ORDER BY`, and `SELECT` clauses
and *design* the index that serves it — and to know the cost you're paying.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain what an index **is** and why it turns O(n) scans into O(log n) lookups.
- [ ] Distinguish **clustered (primary)** vs **secondary** indexes and how each stores data.
- [ ] Design **composite (multi-column)** indexes and apply the **leftmost-prefix rule** and column order.
- [ ] Use **covering indexes** (index-only scans) to avoid touching the table at all.
- [ ] Reason about **selectivity / cardinality** and why an index on a low-cardinality column is useless.
- [ ] Recognize the **costs** of indexes (write/space/maintenance) and avoid over-indexing.
- [ ] Name specialized index types: **hash, B-tree, GIN/GiST (inverted), partial, expression**.

## 3. Core concepts

- **Index** — an auxiliary data structure that maps column value(s) → row location, kept sorted (or
  hashed) so the database can find rows without scanning the whole table. Built on the engine's data
  structure ([Ch 16](ch16-storage-engines.md): usually a B-tree).
- **Full table scan (seq scan)** — reading every row to satisfy a query; O(n), fine for tiny tables,
  catastrophic for large ones.
- **Clustered index / primary index** — determines the **physical order** of the table's rows;
  the table *is* the index (leaf pages hold the rows). One per table.
- **Secondary index** — a separate structure mapping a value → a pointer (primary key or row id)
  back to the row. Many per table.
- **Composite index** — an index on multiple columns, sorted by the first, then the second, etc.
- **Covering index** — an index that contains *all* columns a query needs, so the query is answered
  from the index alone (**index-only scan**) without reading the table.
- **Selectivity / cardinality** — how many *distinct* values a column has; high-cardinality (e.g.
  email) = selective = good to index; low-cardinality (e.g. boolean) = poor index target.
- **Leftmost-prefix rule** — a composite index `(a, b, c)` can serve queries filtering on `a`,
  `a,b`, or `a,b,c` — a *left prefix* — but **not** on `b` or `c` alone.
- **Write amplification (of indexes)** — every `INSERT`/`UPDATE`/`DELETE` must also update every
  affected index, multiplying write cost.

## 4. Deep dive

### 4.1 What an index actually does

Without an index, finding `WHERE email = 'x@y.com'` means reading every row (O(n)). An index keeps
the values **sorted** (in a B-tree, [Ch 16](ch16-storage-engines.md)), so the database binary-searches
down to the match in **O(log n)** — a handful of page reads even for billions of rows. It's the exact
same idea as the index at the back of a book: instead of reading every page to find "mitochondria,"
you jump to the sorted index, find the term, and go straight to the page.

```
No index:   scan 50,000,000 rows ......................... ~seconds, full I/O
B-tree idx: traverse ~4 levels → leaf → row ............... ~sub-millisecond
```

The cost: the index is a second structure that must be **stored** (space) and **kept in sync on every
write** (write amplification). That's the trade you're always making.

### 4.2 Clustered vs secondary indexes (where the data lives)

This distinction trips up many engineers and differs across databases.

**Clustered (primary) index:** the table's rows are physically stored **in the index itself**, in
primary-key order. The leaf nodes *are* the rows. Consequences:
- Looking up by primary key is maximally fast (you're already at the data).
- Range scans on the PK are fast (rows are physically contiguous).
- There can be only **one** (data can only be physically sorted one way).
- *InnoDB (MySQL)* always clusters on the primary key — choose your PK wisely (a random UUID PK
  scatters inserts across the tree, causing page splits and fragmentation; a monotonic key appends
  cleanly).

**Secondary index:** a separate B-tree mapping the indexed value → a pointer to the row. To fetch
other columns, the database does a second lookup back to the table (a "**bookmark lookup**" — in
InnoDB it stores the PK and re-traverses the clustered index; in Postgres a heap fetch via the row's
physical location).

```
Secondary index lookup (non-covering):
  1. find value in secondary index → get row pointer (PK / heap location)
  2. follow pointer to the actual row to read remaining columns   ← extra I/O
```

That second hop is why **covering indexes** (§4.4) are powerful — they let you skip it.

> **Postgres nuance:** Postgres tables are heap-organized (not clustered by PK by default); all its
> indexes are "secondary" pointing at heap tuples, and it relies on the visibility map for index-only
> scans. MySQL/InnoDB clusters on the PK. The *concepts* are universal; the mechanics vary — know your
> engine.

### 4.3 Composite indexes and the leftmost-prefix rule

A composite index `(a, b, c)` is sorted by `a`, then `b` within equal `a`, then `c`. Think of a phone
book sorted by (last_name, first_name): you can find "all Smiths" or "Smith, John," but you **cannot**
efficiently find "all Johns" — first name alone isn't the sort order.

**The leftmost-prefix rule:** index `(a, b, c)` can satisfy queries on:
- `a` ✅
- `a, b` ✅
- `a, b, c` ✅
- `a` with a range on `b` ✅ (range on the last used column)

but **not**:
- `b` alone ❌
- `c` alone ❌
- `b, c` ❌

**Column order is therefore a design decision, not an afterthought.** Guidelines:
- Put **equality** columns before **range** columns. For `WHERE tenant_id = ? AND created_at > ?`,
  index `(tenant_id, created_at)` — equality first, then the range walks contiguous entries. Reverse
  the order and the range can't be used efficiently.
- Lead with the column that appears in the **most** queries (so the prefix is reusable).
- Consider **selectivity**: a highly selective leading column narrows fastest.
- A well-ordered composite index can replace several single-column indexes (fewer indexes to
  maintain) — but only for queries that match its prefix.

### 4.4 Covering indexes (index-only scans): the pro move

If an index contains **every column a query references** (in `WHERE`, `ORDER BY`, *and* `SELECT`),
the database can answer the query **from the index alone**, never touching the table — an
**index-only scan**. This eliminates the secondary-index bookmark hop (§4.2) entirely.

```sql
-- Query:
SELECT status FROM orders WHERE customer_id = 42 ORDER BY created_at;

-- Covering index (Postgres syntax with INCLUDE):
CREATE INDEX idx_orders_cust ON orders (customer_id, created_at) INCLUDE (status);
-- Now: filter by customer_id, already sorted by created_at, status is right there.
-- → index-only scan, zero heap/table fetches.
```

Covering indexes are one of the most effective query optimizations: a hot query that did "index seek
+ N table fetches" becomes a single contiguous index read. The cost is a wider index (more space, more
write amplification), so reserve them for your **hottest** queries
([Ch 19](ch19-query-optimization-pooling.md) shows how to spot them in `EXPLAIN`).

### 4.5 Selectivity: why an index can be useless

An index helps only if it **narrows the search a lot**. **Selectivity** (fraction of distinct values)
decides this:
- **High cardinality** (email, user_id, UUID): an index lookup eliminates almost all rows → great.
- **Low cardinality** (boolean `is_active`, `gender`, `status` with 3 values): the index points to
  ~half/third of the table; the database may *ignore the index and scan anyway* because a seq scan is
  cheaper than millions of random bookmark lookups. Indexing a boolean is usually pointless.

The fix for low-cardinality-but-skewed columns is the **partial index**: index only the rows that
matter. `CREATE INDEX ON orders (created_at) WHERE status = 'pending'` indexes just pending orders —
tiny, selective, and perfect for a queue-like query, instead of indexing all statuses.

### 4.6 Index types beyond the default B-tree

The B-tree is the default and serves equality + range + sort. But databases offer specialized indexes:

| Type | Good for | Notes |
|------|----------|-------|
| **B-tree** | equality, range, sorting, prefix | the default; ~everything OLTP |
| **Hash** | exact equality only | O(1) point lookups, no ranges; niche (B-tree usually fine) |
| **GIN / inverted** | "value within a document/array" — full-text, JSONB, arrays | the inverted index of [Ch 31](../06-scaling-data/ch31-search-at-scale.md); powers search |
| **GiST / R-tree** | geospatial, ranges, nearest-neighbor | "find points near X," bounding boxes |
| **Partial** | a hot subset of rows | `WHERE status='pending'` — small & selective |
| **Expression / functional** | queries on a computed value | index `LOWER(email)` to serve `WHERE LOWER(email)=...` |
| **Full-text** | language-aware text search | tokenization, stemming ([Ch 31](../06-scaling-data/ch31-search-at-scale.md)) |

Knowing these exist means you won't bolt a separate search system onto a problem Postgres `GIN` +
`JSONB` or full-text could solve in-place ([Ch 20](ch20-nosql-landscape.md)).

### 4.7 The cost side: why not index everything?

Every index is a liability on the **write path** and in **space**:
- **Write amplification:** each `INSERT`/`UPDATE`/`DELETE` must update *every* affected index. A table
  with 10 indexes does ~10× the index-maintenance work per write. Over-indexing is a leading cause of
  slow writes ([Ch 16](ch16-storage-engines.md)'s write amplification, applied).
- **Space:** indexes can collectively exceed the size of the table itself.
- **Optimizer confusion:** too many overlapping indexes make the planner's job harder and can lead to
  worse plan choices.
- **Maintenance:** indexes fragment/bloat and need rebuilding/vacuuming
  ([Ch 18](ch18-transactions-and-isolation.md)).

> **The discipline:** index for your **actual query patterns** (read `EXPLAIN`,
> [Ch 19](ch19-query-optimization-pooling.md)), prefer a few well-ordered **composite** indexes over
> many single-column ones, add **covering** indexes for hot paths, and **drop unused indexes** (most
> databases can report index usage). Index deliberately, not reflexively.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Index your primary keys and obvious lookup columns (foreign keys, email). Small tables forgive almost anything. | As tables grow past ~tens of thousands of rows, missing indexes turn into full scans and visible slowness. |
| 🟡 **Growth** | 100s–1,000s req/s | Read `EXPLAIN` on slow queries; add **composite** indexes ordered for your `WHERE`/`ORDER BY`; index FKs; drop unused indexes. This is where most "DB is slow" issues are solved. | Over-indexing slows writes; hot queries still do table fetches; low-cardinality indexes ignored. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Covering indexes** for hottest paths (index-only scans); **partial/expression** indexes for skewed data; careful PK choice (monotonic vs UUID) to avoid fragmentation; index maintenance (vacuum/rebuild) automated. | Index maintenance cost on huge tables; write amplification; indexes that don't fit in RAM; cross-shard indexing. |
| 🔴 **Hyperscale** | global, millions QPS | Indexing strategy is co-designed with sharding ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)) and access patterns; specialized engines for search/geo/time; every index justified against its write cost; "index the query, model the data around it." | Global secondary indexes across shards (expensive/eventually consistent); the index *is* part of the data model ([Ch 22](ch22-data-modeling-for-scale.md)). |

## 6. Trade-offs & decision guide

- **Read speed vs write speed + space (the core trade).** Indexes make reads fast and writes slower
  + bigger. Add them for read patterns that matter; remove ones that don't earn their write cost.
- **Few composite vs many single-column.** A well-ordered composite index serves multiple prefix
  queries and costs one index's maintenance; several single-column indexes cost more writes and the
  optimizer may only combine them awkwardly. Prefer designed composites.
- **Covering vs lean.** Covering indexes eliminate table fetches (big read win) but are wider (more
  write/space). Reserve for hot queries.
- **Index vs no index on low cardinality.** On a low-cardinality column, an index often *won't be
  used*; a **partial index** on the selective subset is usually the right tool instead.
- **PK choice: monotonic vs random.** Monotonic PKs (auto-increment, time-ordered IDs) append cleanly;
  random UUIDs scatter writes and fragment a clustered index. If you need UUIDs, prefer time-ordered
  variants (UUIDv7/ULID) to keep inserts localized.

**Decision guide (designing an index for a query):**
1. Look at the query's `WHERE`, `JOIN`, `ORDER BY`, `SELECT`.
2. Put **equality** filter columns first, then **range/sort** columns (leftmost-prefix rule).
3. If the query reads few columns, consider making it **covering** (`INCLUDE` the selected columns).
4. Check **selectivity** — if the leading column is low-cardinality, rethink (partial index?).
5. Verify with `EXPLAIN` ([Ch 19](ch19-query-optimization-pooling.md)); confirm an index seek /
   index-only scan, not a seq scan.
6. Periodically **drop unused indexes**.

## 7. Failure modes & war stories

- **The missing index (the eternal classic).** A query on a multi-million-row table ran a full
  sequential scan because the filtered column wasn't indexed; it took seconds, pinned the DB, and
  cascaded into pool exhaustion under load. One `CREATE INDEX` cut it to sub-millisecond. The
  single most common database performance fix in existence.
- **Wrong composite column order.** A team indexed `(created_at, tenant_id)` but queried
  `WHERE tenant_id = ? AND created_at > ?`; because the *range* column led, the index barely helped.
  Reordering to `(tenant_id, created_at)` — equality first — made it an instant seek. Column order is
  the whole game.
- **Over-indexing killed writes.** A table accumulated 15 indexes (every column someone once
  filtered on); ingestion throughput cratered because each insert maintained all 15, and storage
  doubled. Auditing index usage and dropping the unused two-thirds restored write performance.
- **Indexing a boolean.** An index on `is_deleted` (two values) was never used by the optimizer — it
  pointed at half the table, so a scan was cheaper. A **partial index** `WHERE is_deleted = false` on
  the columns actually queried was the right tool.
- **Random UUID primary key fragmentation.** Using random UUIDv4 as a clustered PK scattered inserts
  across the whole B-tree, causing constant page splits, fragmentation, and bloated indexes that no
  longer fit in cache. Switching to a time-ordered ID (ULID/UUIDv7) made inserts append-friendly and
  restored cache locality.
- **The "add an index" that locked the table.** Creating an index on a huge hot table with a blocking
  `CREATE INDEX` locked writes for minutes, causing an outage. Production index builds must be
  **online/concurrent** (`CREATE INDEX CONCURRENTLY` in Postgres) — building indexes is itself an ops
  hazard at scale.

## 8. Summary & cheat sheet

- An **index** turns O(n) table scans into O(log n) lookups — often a **million-fold** speedup from
  one `CREATE INDEX`. Missing indexes are the #1 cause of "slow database."
- **Clustered (primary) index** = the table physically stored in PK order (one per table, PK lookups
  fastest); **secondary index** = value → pointer, needing a second hop to the row (unless covering).
- **Composite indexes** obey the **leftmost-prefix rule**: `(a,b,c)` serves `a`, `a,b`, `a,b,c` — not
  `b` or `c` alone. **Order columns equality-first, then range/sort.** Column order is a design
  decision.
- **Covering indexes** (index-only scans) answer a query from the index alone — eliminate the table
  fetch for hot paths; cost is a wider index.
- **Selectivity matters:** index high-cardinality columns; an index on a low-cardinality (boolean)
  column is usually ignored — use a **partial index** on the selective subset instead.
- **Every index costs writes + space + maintenance** — each write updates every index. **Don't index
  everything;** index your real query patterns (verify with `EXPLAIN`), prefer designed composites,
  and drop unused indexes.
- Know the **specialized types**: hash, GIN/inverted (search/JSONB), GiST (geo), partial, expression.
- Watch ops hazards: **random-UUID PK fragmentation**, **blocking index builds** (use
  `CONCURRENTLY`).

### Quick card

```
index = sorted map(value → row) → O(log n) instead of O(n). Missing index = #1 slow-DB cause.
clustered = table stored in PK order (1/table) | secondary = value→pointer (+1 hop unless covering)
composite (a,b,c): leftmost-prefix → serves a / a,b / a,b,c, NOT b or c alone
   → order columns EQUALITY first, then RANGE/SORT
covering index (INCLUDE cols) = index-only scan, no table fetch → for HOT queries
selectivity: high-cardinality = index; low (boolean) = ignored → use PARTIAL index
cost: every write updates EVERY index → don't over-index; drop unused; verify with EXPLAIN
ops: time-ordered PKs (ULID/UUIDv7) not random UUID; build with CONCURRENTLY
```

## 9. Further reading

- Markus Winand, *Use The Index, Luke!* (use-the-index-luke.com) — the best practical guide to
  indexing and composite-index design, free online.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 3 on indexes atop storage engines.
- *PostgreSQL Documentation* — index types (B-tree, GIN, GiST, BRIN), partial/expression indexes,
  `CREATE INDEX CONCURRENTLY`.
- *High Performance MySQL* — clustered indexes, covering indexes, and InnoDB specifics.
- Next: [Ch 18 — Transactions, Isolation Levels & Locking](ch18-transactions-and-isolation.md), and
  [Ch 19 — Query Optimization & Connection Pooling](ch19-query-optimization-pooling.md) where you'll
  read `EXPLAIN` to verify these indexes.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 16 — Storage Engines: B-Trees vs LSM-Trees](ch16-storage-engines.md) | Next: [Ch 18 — Transactions, Isolation Levels & Locking](ch18-transactions-and-isolation.md) | [Index](../../README.md)_
