---
type: chapter
chapter: 16
part: "IV - Data Storage Foundations"
title: "Storage Engines: B-Trees vs LSM-Trees"
slug: storage-engines
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, estimation-and-capacity]
---

# Chapter 16 - Storage Engines: B-Trees vs LSM-Trees

> **The one-line promise:** After this chapter you'll understand the two data structures that
> underpin almost every database on earth — B-trees and LSM-trees — how each lays bytes on disk, the
> read/write/space amplification trade-off that separates them, and why "which database?" is often
> really "which storage engine?"

---

## 1. Why this matters

When you choose Postgres vs Cassandra, MySQL vs RocksDB, MongoDB's WiredTiger vs its old engine —
you're mostly choosing between two ways of organizing data on disk: the **B-tree** and the
**LSM-tree**. This isn't trivia. It determines whether your database is fast at reads or writes,
whether it thrives on write-heavy workloads or chokes on them, how much disk space it wastes, and
how it behaves under sustained load. A team that picks a read-optimized B-tree engine for a
firehose of writes (metrics, logs, events) will watch it fall behind; a team that picks a
write-optimized LSM engine for a read-heavy transactional app pays a latency tax on every lookup.

The crux is a law you cannot escape: **storage engines trade read performance, write performance,
and space against each other — you can optimize two, but the third suffers.** This is the **RUM
conjecture** (Read, Update, Memory — pick your trade-offs), and it's as fundamental to databases as
CAP is to distributed systems. Understanding it turns database selection from brand loyalty into
engineering. This is one of the deepest chapters in the book; take it slowly, because once you see
the disk, everything above it makes sense.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why **sequential I/O massively beats random I/O** and how that shapes storage engines.
- [ ] Describe how a **B-tree** stores data, performs reads/writes, and updates **in place**.
- [ ] Describe how an **LSM-tree** stores data via **memtable → SSTables → compaction**, append-only.
- [ ] Define **read, write, and space amplification** and the trade-off between them.
- [ ] Match each engine to workloads (read-heavy/OLTP vs write-heavy/ingest) and name real databases that use each.
- [ ] Explain **Bloom filters**, **compaction**, and **write stalls** in LSM engines.

## 3. Core concepts

- **Storage engine** — the component of a database that actually reads/writes bytes on disk and
  manages indexes (B-tree, LSM-tree, etc.). Databases are often "an engine + a query layer + a
  distribution layer."
- **Sequential vs random I/O** — *sequential* access reads/writes contiguous blocks (fast);
  *random* access jumps around (slow, especially on disks). The single biggest factor in engine
  design ([Appendix A](../../appendices/a-numbers-to-know.md)).
- **B-tree (B+tree)** — a balanced, page-oriented tree that keeps keys sorted and is updated **in
  place**; the classic engine (Postgres, MySQL/InnoDB, most relational DBs).
- **LSM-tree (Log-Structured Merge-tree)** — buffers writes in memory and flushes them as sorted,
  immutable files, merging them in the background; **append-only**; used by Cassandra, RocksDB,
  LevelDB, ScyllaDB, HBase, and many time-series DBs.
- **Page** — a fixed-size block (commonly 4–16 KB) that is the unit of disk I/O for a B-tree.
- **Memtable** — an in-memory sorted structure where an LSM-tree buffers recent writes.
- **SSTable (Sorted String Table)** — an immutable, sorted file an LSM-tree flushes to disk.
- **Compaction** — the LSM background process that merges SSTables, discarding overwritten/deleted
  data.
- **Amplification** — extra work relative to the logical operation: **read** (disk reads per
  lookup), **write** (bytes written to disk per byte of data), **space** (disk used per byte of
  live data).
- **Bloom filter** — a compact probabilistic structure that answers "is this key *definitely not*
  here?" to skip files; key to LSM read performance.

## 4. Deep dive

### 4.1 The one fact that explains everything: sequential ≫ random

Disks (and to a lesser extent SSDs) are *dramatically* faster at sequential access than random.
From [Appendix A](../../appendices/a-numbers-to-know.md): an HDD seek is ~10 ms but it streams
sequential data at ~100+ MB/s; an SSD random read is ~16 µs but sequential throughput is multiples
higher and avoids write-amplification on flash. The ratio between random and sequential can be
**100×–1000×**.

Every storage-engine decision flows from this. B-trees and LSM-trees are two answers to the same
question: *given that random writes are expensive, how do we organize data so writes stay cheap while
keeping reads fast?* They answer it oppositely — B-trees keep data sorted in place and pay with random
writes; LSM-trees turn all writes sequential and pay with read/merge complexity.

### 4.2 The B-tree: sorted, in-place, read-optimized

A B-tree (technically B+tree in databases) keeps keys **sorted** in a balanced tree of fixed-size
**pages**. Internal pages hold keys + pointers; leaf pages hold the actual data (or row pointers),
often linked for range scans.

```
                 ┌───────────────┐
                 │   [30 | 60]    │   root (internal)
                 └──┬─────┬─────┬─┘
          ┌─────────┘     │     └─────────┐
     ┌────▼───┐      ┌────▼───┐      ┌────▼───┐
     │[10|20] │      │[40|50] │      │[70|80] │   internal
     └─┬──┬──┬┘      └─┬──┬──┬┘      └─┬──┬──┬┘
       ▼  ▼  ▼         ▼  ▼  ▼         ▼  ▼  ▼
     leaf pages (sorted key→value), linked for range scans →
```

- **Read:** start at the root, follow pointers down to the leaf — **O(log n)** with a very high
  fan-out (hundreds of keys per page), so even billions of rows are ~3–4 page reads deep. With the
  upper levels cached in the buffer pool, a lookup is typically **one disk read**. Reads are fast and
  predictable.
- **Write/update:** find the leaf and modify the page **in place**. If a page fills, it **splits**
  into two and the change propagates up. This means writes do **random I/O** (jump to the right page,
  rewrite it) and occasional page splits — more expensive than appends, and the WAL
  ([Ch 15](ch15-relational-and-acid.md)) is what makes them crash-safe.
- **Range scans:** excellent — leaves are sorted and linked, so `WHERE age BETWEEN 20 AND 40` walks
  contiguous leaves.

**Profile:** great reads, decent writes (but random I/O + write amplification from rewriting whole
pages and the WAL), low space amplification, in-place updates. The default for **OLTP / read-heavy /
transactional** workloads. Used by Postgres, MySQL (InnoDB), Oracle, SQL Server, and most relational
databases.

### 4.3 The LSM-tree: append-only, write-optimized

An LSM-tree never updates in place. Writes go to an in-memory **memtable** (sorted); when it fills,
it's flushed **sequentially** to disk as an immutable **SSTable**. Over time you accumulate many
SSTables, which a background **compaction** process merges.

```mermaid
flowchart TB
    W["Write"] --> WAL["append to WAL (durability)"]
    W --> MT["Memtable (in-memory, sorted)"]
    MT -->|fills up → flush sequentially| L0["SSTable (immutable, sorted)"]
    L0 --> L1["SSTables level 1"]
    L1 -->|compaction merges & drops overwritten/deleted| L2["SSTables level 2 ..."]
    R["Read"] -->|check| MT
    R -->|then newest→oldest, Bloom filter skips| L0 & L1 & L2
```

- **Write:** append to the WAL (durability) and insert into the in-memory memtable — both **fast,
  sequential/in-memory**. No disk seek, no page rewrite. This is why LSM engines ingest writes at
  blistering rates. An **update** is just a newer write of the same key; a **delete** writes a
  **tombstone** marker. Old values still physically exist until compaction removes them.
- **Read:** check the memtable, then SSTables from newest to oldest, returning the first (most
  recent) match. Naively that's many files per lookup — so each SSTable has a **Bloom filter** that
  says "this key is *definitely not* in this file," letting reads skip almost all files. Reads are
  inherently more work than a B-tree (multiple files + filters), but Bloom filters + caching make
  them acceptable.
- **Compaction:** background merging of SSTables sorts and combines them, **discarding overwritten
  values and tombstones**, reclaiming space and keeping read amplification bounded. Compaction is the
  engine's housekeeping — essential, but it consumes I/O and CPU and is the source of LSM's operational
  headaches (§4.5).
- **Range scans:** good (SSTables are sorted), but must merge across files.

**Profile:** outstanding write throughput (everything sequential), good-enough reads (with Bloom
filters), but **higher read amplification** and **compaction overhead**, and **space amplification**
from keeping superseded data until compaction. The default for **write-heavy / ingest / time-series /
key-value at scale**. Used by Cassandra, ScyllaDB, RocksDB/LevelDB (which themselves power many other
systems), HBase, and most time-series and modern NoSQL stores.

### 4.4 The amplification trade-off (the RUM conjecture)

The whole comparison reduces to three "amplifications," and **you cannot minimize all three at once**:

| Amplification | Meaning | B-tree | LSM-tree |
|---------------|---------|--------|----------|
| **Read** | disk reads per lookup | **Low** (1 tree traversal) | Higher (several files + Bloom filters) |
| **Write** | bytes written per byte of data | Higher (rewrite whole pages + WAL; random) | **Low-ish** (sequential), but compaction *re-writes* data repeatedly |
| **Space** | disk used per byte of live data | **Low** (in-place; ~no dead data) | Higher (superseded values + tombstones until compaction) |

A subtlety worth getting right: LSM **write amplification is nuanced.** Individual writes are cheap
and sequential, but **compaction rewrites the same data multiple times** as it merges through levels,
so total bytes-written-to-disk can actually be *high* — just sequential rather than random, and
spread over time. B-trees write less *total* data but more *randomly*. So:

- **B-tree:** optimize **reads + space**, pay in **random write I/O**.
- **LSM-tree:** optimize **write ingestion + (sequential) throughput**, pay in **read amplification +
  compaction CPU/I/O + space**.

> **The mental model:** A B-tree is a **library that re-shelves every book the instant it's returned**
> — always perfectly ordered for finding things (fast reads), but constant re-shelving work (random
> writes). An LSM-tree is a library that **dumps returns in a pile and sorts them in big batches
> overnight** (compaction) — accepting books anywhere instantly (fast writes), but you sometimes
> check several piles to find one (read amplification).

### 4.5 LSM operational realities: write stalls and compaction

LSM's elegance has a price you feel in production:
- **Write stalls / back-pressure:** if writes arrive faster than compaction can keep up, SSTables
  pile up, read amplification climbs, and the engine eventually **throttles or stalls writes** to let
  compaction catch up. Sustained write spikes can cause latency cliffs. Tuning compaction
  (strategy, concurrency) is core LSM operations.
- **Compaction strategy matters:** *size-tiered* (merge similarly-sized files — write-friendly, more
  space/read amp) vs *leveled* (strict non-overlapping levels — read/space-friendly, more write amp)
  is itself a RUM trade-off you choose per table (e.g. in Cassandra).
- **Tombstone hazards:** deletes aren't immediate; tombstones linger until compaction, and in some
  systems a flood of deletes/expirations can make reads *slower* (scanning past tombstones) — a
  classic Cassandra gotcha.

B-trees have their own pains (page splits, fragmentation, vacuum/bloat in MVCC systems like Postgres
— [Ch 18](ch18-transactions-and-isolation.md)), but they're generally more predictable under mixed
load.

### 4.6 It's a spectrum, and the engine is often pluggable

Reality is less binary than the dichotomy suggests:
- Many databases let you **choose or tune** the engine: MySQL has InnoDB (B-tree) and MyRocks (LSM);
  MongoDB's WiredTiger is B-tree-ish with LSM options; RocksDB (an LSM library) is embedded inside
  dozens of products as their engine.
- Both engines rely on the **buffer pool / page cache** and a **WAL**; both serve hot data from
  memory.
- Newer designs blur the line (fractal trees, B-ε trees, hybrid approaches) to grab points in the
  RUM space the classics miss.

The practical upshot: you rarely implement an engine, but **knowing which one your database uses
tells you its personality** — what it's fast at, what it'll choke on, and how it'll misbehave under
load.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Use whatever your default DB ships (a B-tree engine, almost certainly). Don't think about storage engines at all. | Nothing engine-related yet; you'll feel it only when a workload becomes write-heavy or huge. |
| 🟡 **Growth** | 100s–1,000s req/s | Notice your workload's shape. Read-heavy/transactional → the B-tree default is right. A new firehose (events/metrics/logs) → consider an LSM/time-series store *for that data*. | A write-heavy stream overwhelms a B-tree DB; or an LSM store's compaction/read-amp surprises you. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Match engine to workload deliberately (polyglot — [Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)): B-tree relational for core OLTP, LSM (Cassandra/Scylla/RocksDB) for high-write/KV/time-series. Tune compaction, buffer pool, Bloom filters. | Compaction I/O contention, write stalls, space amplification costs; per-engine tuning becomes specialized. |
| 🔴 **Hyperscale** | global, millions QPS | Engines are tuned to the byte; massive LSM fleets for ingest (metrics, feeds, events), B-tree/distributed-SQL for transactional cores; custom compaction tuning; the engine choice is a first-class cost/perf lever. | The RUM trade-offs become hard physical/economic limits; engineering pushes the frontier (hybrid engines, hardware-aware designs). |

## 6. Trade-offs & decision guide

- **The inescapable RUM trade-off:** you can optimize **read**, **write**, or **space** — pick two,
  the third suffers. B-trees favor read+space; LSM-trees favor write (ingest). No engine wins all
  three; choose by your dominant access pattern.
- **Read-heavy / transactional / range-query workloads → B-tree.** Predictable low-latency reads,
  in-place updates, strong with relational/OLTP. The default, and right for most apps.
- **Write-heavy / ingest / time-series / append-mostly → LSM-tree.** Absorbs huge write volumes
  cheaply; accept read amplification (mitigated by Bloom filters) and compaction overhead.
- **Space matters → B-tree** (low space amplification) unless write volume forces LSM. LSM trades
  disk for write speed.
- **Operational predictability:** B-trees are generally steadier under mixed load; LSM trees demand
  compaction tuning and can have write-stall cliffs and tombstone gotchas. Budget ops attention
  accordingly.

**Decision guide:**
1. Don't know / general app? → **B-tree** (your relational default). Correct ~most of the time.
2. Firehose of writes (events, metrics, logs, IoT, feeds), reads are recent/bounded? → **LSM**
   (Cassandra/Scylla/RocksDB/time-series).
3. Heavy random reads + range scans + transactions, moderate writes? → **B-tree.**
4. Mixed? → **polyglot:** the right engine per dataset, not one engine for everything.

## 7. Failure modes & war stories

- **B-tree engine for a write firehose.** A team stored high-volume event/metric data in a B-tree
  relational DB; the random-write + page-split + WAL cost couldn't keep up, write latency climbed, and
  replicas lagged. Moving that *specific* stream to an LSM/time-series store (which turns those writes
  sequential) fixed it. Match engine to write profile.
- **The compaction storm.** A Cassandra cluster under sustained heavy writes fell behind on
  compaction; SSTables piled up, read latency ballooned (more files per read), and disk filled with
  superseded data — eventually triggering write stalls. Tuning compaction strategy/throughput and
  adding capacity was required. Compaction is not optional background noise; it's load-bearing.
- **Tombstone-poisoned reads.** A Cassandra table used as a queue (insert then delete) accumulated
  millions of tombstones; range reads scanned past all of them and timed out — a notorious LSM
  anti-pattern. Don't use a delete-heavy LSM table like a queue; model around it.
- **Postgres bloat (the B-tree/MVCC version).** Heavy updates/deletes left dead row versions; without
  adequate `VACUUM`, tables and indexes bloated, reads slowed, and disk grew — the in-place engine's
  analog of LSM space amplification ([Ch 18](ch18-transactions-and-isolation.md)). Autovacuum tuning
  is the cure.
- **Choosing by brand, not engine.** A team picked a trendy NoSQL store for a read-heavy,
  range-query workload because it was "web scale," then fought its LSM read amplification and lack of
  rich queries forever. The workload wanted a B-tree relational DB. **Choose the engine the workload
  needs, not the logo.**

## 8. Summary & cheat sheet

- "Which database?" is often "**which storage engine?**" — **B-tree** or **LSM-tree** underlies most
  of them, and the choice sets the database's personality.
- Everything flows from **sequential I/O ≫ random I/O** (100×–1000×). B-trees keep data sorted
  in place (random writes); LSM-trees turn all writes sequential (append-only) and merge later
  (compaction).
- **B-tree:** sorted pages, in-place updates, **fast reads + low space**, pay in **random write I/O**.
  Great for **OLTP / read-heavy / range queries** (Postgres, MySQL/InnoDB, most relational).
- **LSM-tree:** memtable → immutable SSTables → compaction, append-only, **fast write ingest**, pay in
  **read amplification + compaction + space**. Great for **write-heavy / time-series / KV at scale**
  (Cassandra, Scylla, RocksDB, HBase). **Bloom filters** rescue reads; **compaction** is load-bearing.
- **The RUM conjecture:** optimize **Read, Update (write), or Memory (space) — pick two.** No engine
  wins all three; **match the engine to your dominant access pattern**, polyglot if needed.
- Watch the failure modes: **B-tree on a write firehose** (falls behind), **LSM compaction storms /
  write stalls / tombstones**, **Postgres bloat / vacuum**.

### Quick card

```
sequential I/O ≫ random I/O (100–1000×) → the root of all engine design
B-tree:  sorted pages, IN-PLACE updates → fast reads, low space, RANDOM writes  (Postgres/InnoDB) → OLTP/read-heavy
LSM-tree: memtable → immutable SSTables → compaction, APPEND-only → fast writes, read-amp+compaction+space  (Cassandra/RocksDB) → write-heavy/TS
RUM: Read / Update / Memory — pick TWO. match engine to dominant access pattern.
LSM reads saved by BLOOM FILTERS; LSM ops = COMPACTION tuning, beware write stalls + tombstones
B-tree pain = page splits, fragmentation, MVCC bloat/VACUUM
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 3 ("Storage and Retrieval") is the
  definitive accessible treatment of B-trees vs LSM-trees.
- *Database Internals*, Alex Petrov — a full book on storage engines, B-trees, and LSM-trees in depth.
- Athanassoulis et al., *"Designing Access Methods: The RUM Conjecture"* (2016) — the read/update/
  memory trade-off, formalized.
- O'Neil et al., *"The Log-Structured Merge-Tree (LSM-Tree)"* (1996) — the original paper.
- RocksDB and Cassandra documentation — real compaction strategies, Bloom filters, and tuning knobs.
- Next: [Ch 17 — Indexing Deep Dive](ch17-indexing-deep-dive.md), how these engines are used to build
  the indexes that make queries fast.

---
_Part: IV - Data Storage Foundations | Prev: [Ch 15 — Relational Databases & ACID](ch15-relational-and-acid.md) | Next: [Ch 17 — Indexing Deep Dive](ch17-indexing-deep-dive.md) | [Index](../../README.md)_
