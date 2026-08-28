---
type: chapter
chapter: 27
part: "VI - Scaling the Data Tier"
title: "Partitioning & Sharding"
slug: partitioning-and-sharding
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [replication, data-modeling-for-scale]
---

# Chapter 27 - Partitioning & Sharding

> **The one-line promise:** After this chapter you'll understand how to split one dataset across many
> machines to scale **writes** and storage beyond a single node, how to choose a shard key that avoids
> hot spots, why cross-shard queries and transactions are the painful tax you pay, and when sharding is
> worth it (later than you think).

---

## 1. Why this matters

Replication ([Ch 26](ch26-replication.md)) scaled your reads and gave you availability — but every
replica still holds the *entire* dataset and applies *every* write. So two walls remain that
replication can't break: **write throughput** (one leader handling all writes) and **storage** (the
whole dataset must fit on one machine). When you hit those — a firehose of writes the single primary
can't absorb, or a dataset too big for one disk — you've reached the technique of last resort:
**partitioning (sharding)**, splitting the data itself across many machines so each holds only a slice
and handles only its slice's writes.

Sharding is genuinely powerful — it's how systems scale to billions of rows and millions of writes per
second — and genuinely painful, which is why this chapter's strongest advice is **shard as late as you
possibly can.** The moment you shard, you give up the things that made a single database pleasant:
cross-shard joins become hard or impossible, transactions across shards lose single-node ACID
([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md), [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)),
and the **shard key** you choose — a decision that's brutally expensive to reverse — determines whether
your load spreads evenly or piles onto one **hot shard**. Get the shard key right and you scale almost
linearly; get it wrong and you've built a distributed system with all the pain and none of the scale.
This is difficulty 4 because the mechanics are simple but the consequences are deep and hard to undo.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Distinguish **partitioning/sharding** (split data) from **replication** (copy data) and explain how they combine.
- [ ] Compare partitioning strategies: **range**, **hash**, **directory/lookup**, and **geo**.
- [ ] Choose a **shard key** that distributes load and supports your queries, and recognize **hot shards / hot spots**.
- [ ] Explain the costs: **cross-shard queries, joins, transactions**, and **fan-out reads**.
- [ ] Describe **rebalancing** when adding/removing shards and why it's hard.
- [ ] Decide *when* to shard (and prefer the alternatives first).

## 3. Core concepts

- **Partitioning / sharding** — splitting a dataset into disjoint pieces (**partitions / shards**), each
  on a different node, so the data and write load are divided. (We use the terms interchangeably;
  "partition" is often logical, "shard" often a physical node.)
- **Shard key (partition key)** — the field whose value decides which shard a row goes to. The most
  consequential choice ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)).
- **Range partitioning** — assign contiguous key ranges to shards (A–F, G–M…). Great for range scans;
  prone to hot spots.
- **Hash partitioning** — hash the key and assign by hash value; spreads load evenly but destroys range
  locality.
- **Directory/lookup-based** — a lookup service maps keys → shards explicitly; flexible, but the lookup
  is a dependency/SPOF.
- **Hot shard / hot spot** — a single shard receiving a disproportionate share of data or traffic
  (skew), bottlenecking the system.
- **Cross-shard query / scatter-gather** — a query that must touch many/all shards and combine results
  (fan-out, fan-in).
- **Rebalancing** — moving partitions between nodes when you add/remove capacity or fix skew.
- **Sharding + replication** — each shard is itself replicated for HA; the two techniques compose.

## 4. Deep dive

### 4.1 Sharding vs replication (they solve different problems, and combine)

```
REPLICATION: copy the WHOLE dataset to N nodes   → scales READS + availability (every node has everything)
SHARDING:    split the dataset across N nodes     → scales WRITES + storage (each node has a slice)

Real systems do BOTH: shard for write/storage scale, replicate EACH shard for HA/read scale.
```

```mermaid
flowchart TB
    R{shard router<br/>key → shard} --> S1
    R --> S2
    R --> S3
    subgraph S1["Shard 1 (keys A–H)"]
      L1[leader] --> r1[replica]
    end
    subgraph S2["Shard 2 (keys I–P)"]
      L2[leader] --> r2[replica]
    end
    subgraph S3["Shard 3 (keys Q–Z)"]
      L3[leader] --> r3[replica]
    end
```

Each shard is an independent database (with its own leader + replicas, [Ch 26](ch26-replication.md));
the **router** directs each operation to the right shard by the shard key. Add shards → more total
write capacity and storage. This composition is how every large-scale data tier is built.

### 4.2 Partitioning strategies

**1. Range partitioning** — contiguous key ranges per shard (e.g. usernames A–F → shard 1).
- ✅ **Range scans are efficient** (a range lives on one/few shards); easy to reason about.
- ❌ **Hot spots from skew:** if the key is time (`created_at`) or sequential, *all new writes* hit the
  "latest" shard while others idle — a classic hot shard. Uneven data distribution if ranges aren't
  chosen well.
- *Used by:* HBase, Bigtable, MongoDB (ranged), and time-series partitioning.

**2. Hash partitioning** — assign by `hash(key)` (often `hash(key) mod N`, or better, a ring —
[Ch 28](ch28-consistent-hashing.md)).
- ✅ **Even distribution** — hashing spreads keys uniformly, avoiding most hot spots (for
  high-cardinality keys).
- ❌ **Destroys range locality** — adjacent keys land on different shards, so range scans become
  scatter-gather across all shards. ❌ Naive `mod N` reshuffles almost everything when N changes (→
  consistent hashing, [Ch 28](ch28-consistent-hashing.md)).
- *Used by:* Cassandra, DynamoDB, most KV stores.

**3. Directory / lookup-based** — an explicit service maps each key (or key range) to a shard.
- ✅ Maximum flexibility (move any key anywhere; rebalance precisely; handle special cases).
- ❌ The lookup service is an extra hop and a **dependency/SPOF** (must be highly available + cached).
- *Used by:* many bespoke large-scale systems (e.g. a "shard map" service).

**4. Geo partitioning** — partition by region to keep data near users and satisfy **data residency**
laws (GDPR). Combines with the above (EU users → EU shards). Adds compliance value and latency wins,
at cross-region query complexity.

> **A subtle but vital point:** even hash partitioning can't save you from a **hot *key***. Hashing
> distributes *different* keys evenly, but one celebrity/viral key is still a single key on a single
> shard ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../05-caching/ch25-distributed-caching.md)).
> Hot keys need separate handling (caching, key splitting), not just a good partitioning scheme.

### 4.3 Choosing the shard key — the decision you can't take back

The shard key determines **distribution** (even load?) *and* **query locality** (which queries hit one
shard vs all). Criteria:
- **High cardinality + even access** → balanced shards. Low cardinality (e.g. `country` with most users
  in one) or skewed access → **hot shards.**
- **Match the dominant access pattern** so common queries are **single-shard.** If you mostly query "a
  user's data," shard by `user_id` and a user's data lives on one shard (fast). Shard by something
  orthogonal and every user query becomes a cross-shard scatter-gather.
- **Avoid monotonic keys** (timestamps, auto-increment) as the *sole* shard key — they concentrate all
  new writes on one shard (range) or are fine but lose locality (hash). **Compound keys** help: e.g.
  `(tenant_id, created_at)` shards by tenant (distribution + tenant-local queries) and orders by time
  within.

Because changing the shard key means **rewriting and redistributing the entire dataset**
([Ch 20](../04-data-foundations/ch20-nosql-landscape.md)'s war story), you model it from your access
patterns *before* you load data. This is the same query-first discipline as
[Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), now load-bearing.

### 4.4 The tax: cross-shard queries, joins, and transactions

Sharding makes single-shard operations fast and **everything that spans shards painful**:

- **Cross-shard queries (scatter-gather):** a query not constrained by the shard key must hit **every**
  shard, gather partial results, and combine them — latency is bounded by the *slowest* shard (tail
  amplification, [Ch 2](../01-foundations/ch02-requirements-and-slos.md)), and it scales poorly. Design
  so your hot queries are single-shard; push cross-shard analytics to a separate system
  ([Ch 41](../08-async-event-driven/ch41-batch-and-pipelines.md), [Ch 31](ch31-search-at-scale.md)).
- **Cross-shard joins:** joining data on different shards is expensive or unsupported — you either
  **denormalize** so related data co-locates ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)),
  shard related tables by the *same* key so they co-locate, or join in the application.
- **Cross-shard transactions:** the big one. A transaction spanning shards loses single-node ACID; you
  need **distributed transactions** (2PC — slow, blocking) or **sagas** (eventual, compensating) —
  [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md). The pragmatic move is to design so
  transactions stay **within one shard** (e.g. shard by `user_id` so a user's operations are local).
- **Secondary indexes across shards:** an index on a non-shard-key column is either **local** (per-shard,
  so a lookup is scatter-gather) or **global** (its own distributed index, expensive to keep consistent).

> **The unifying design principle:** **co-locate data that's accessed together** by choosing a shard
> key that keeps your common queries and transactions on a single shard. Most sharding pain is the
> result of operations that cross shards; the cure is a data model and shard key that make crossing
> rare.

### 4.5 Rebalancing — adding and removing shards

When you add capacity (or fix a hot shard), partitions must move — and moving data while serving live
traffic is delicate:
- **Don't use `hash mod N`:** changing N remaps almost *every* key, requiring a near-total reshuffle.
  Use **consistent hashing** ([Ch 28](ch28-consistent-hashing.md)) or **fixed partitions** (pre-create
  many more partitions than nodes and move whole partitions between nodes — the approach in Cassandra's
  vnodes, Elasticsearch shards, etc.).
- **Rebalancing is I/O- and coordination-heavy:** moving terabytes while keeping reads/writes consistent
  and not overloading the cluster takes careful throttling and routing updates.
- **Automatic vs manual:** automatic rebalancing is convenient but can trigger at bad times (cascading
  during an incident); many systems prefer human-in-the-loop for big moves.

### 4.6 When to shard (spoiler: later than you think)

Sharding is the **last** scaling lever for the data tier, after you've exhausted the cheaper ones:
1. **Optimize:** indexes, queries, schema ([Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md),
   [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
2. **Cache:** offload reads (Part V).
3. **Replicate:** read replicas for read scale ([Ch 26](ch26-replication.md)).
4. **Scale up:** a bigger primary ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)) — buys
   a lot of write headroom cheaply.
5. **Functional partitioning / federation:** split *different tables* onto different databases
   ([Ch 29](ch29-polyglot-and-federation.md)) before splitting *one* table across nodes.
6. **Then** shard — when **write throughput** or **storage** genuinely exceeds one (big, replicated)
   node, measured ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)).

And consider whether **distributed SQL / NewSQL** (Vitess, Citus, CockroachDB, Spanner) can shard *for*
you, preserving SQL and (some) cross-shard transactions, so you don't hand-roll sharding logic
([Ch 15](../04-data-foundations/ch15-relational-and-acid.md), [Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One database, no sharding. Sharding here is pure premature complexity. | Nothing yet — you're nowhere near a single-node ceiling. |
| 🟡 **Growth** | 100s–1,000s req/s | Still don't shard. Optimize, cache, add read replicas, scale up the primary. Maybe functional split (move a big table to its own DB). | The single primary's **write** throughput or **storage** approaches its limit despite all the above. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Shard** the write-bottlenecked dataset by a carefully chosen key (hash for distribution, compound for locality); replicate each shard; keep hot queries/transactions single-shard; push cross-shard analytics elsewhere. | Hot shards from skew/celebrities; cross-shard joins/transactions; rebalancing; operational complexity. |
| 🔴 **Hyperscale** | global, millions QPS | Many replicated shards (+ geo partitioning for residency/latency); consistent-hashing/fixed-partition rebalancing; distributed SQL or custom shard layers; cross-shard ops engineered away by data modeling. | Global cross-shard consistency (CAP, [Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)); hot keys at celebrity scale; the speed of light. |

## 6. Trade-offs & decision guide

- **Sharding scales writes/storage, at the cost of everything cross-shard.** You trade single-node
  simplicity (joins, transactions, ad-hoc queries) for horizontal write/storage scale. Only make the
  trade when a *measured* single-node ceiling forces it.
- **Range vs hash partitioning.** Range = efficient range scans but hot-spot-prone (esp. time/sequential
  keys); hash = even distribution but range scans become scatter-gather. Choose by whether your dominant
  access is range scans (range) or point/by-key (hash).
- **Shard-key locality vs distribution.** A key that co-locates related data (single-shard queries/
  transactions) may distribute less evenly; a key that distributes perfectly may scatter your queries.
  Compound keys often balance both. **The shard key is the whole design.**
- **Cross-shard transactions: distributed txn vs design-around.** 2PC gives atomicity but is slow and
  blocking; sagas are available but eventually consistent and complex
  ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)). Far better to **design so
  transactions stay within one shard.**
- **Hand-rolled sharding vs distributed SQL.** Rolling your own gives control but you own routing,
  rebalancing, and cross-shard logic forever; distributed SQL (Vitess/Citus/CockroachDB/Spanner) does
  much of it for you at the cost of adopting that system. Strongly prefer the latter unless you have a
  reason.

**Decision guide:**
1. Hitting a single-node ceiling? First exhaust **optimize → cache → replicate → scale up → functional
   split.** Shard only when **writes or storage** genuinely exceed one node (measured).
2. Choose a shard key for **even distribution + single-shard hot queries/transactions** (compound keys
   help). Model it from access patterns *before* loading data — it's near-irreversible.
3. Range scans dominate? → **range** (mind hot spots). Point/by-key dominates? → **hash** (mind range
   queries).
4. Cross-shard transactions needed? → **redesign to single-shard** first; sagas/2PC only if unavoidable.
5. Prefer **distributed SQL** over hand-rolled sharding when you can.

## 7. Failure modes & war stories

- **The hot shard from a sequential key.** A team sharded events by `timestamp` (range); since all new
  writes have "now" as the key, **every write hit the single newest shard** while the others sat idle —
  zero write-scaling benefit and an overloaded shard. A high-cardinality/compound key (e.g. hash of
  `device_id`, or `(device_id, time)`) spread writes properly.
- **The celebrity hot key survives sharding.** Hashing distributed users evenly, but one celebrity's
  row/partition still lived on one shard and got hammered by millions of requests. Sharding distributes
  *keys*, not *load within a key*; the fix was caching + key splitting
  ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../05-caching/ch25-distributed-caching.md)),
  not a different partition scheme.
- **Cross-shard query meltdown.** A common query filtered on a non-shard-key column, so it
  scatter-gathered across all 100 shards every time; latency tracked the slowest shard and the system
  buckled. They added a denormalized, differently-sharded read model (or a search index,
  [Ch 31](ch31-search-at-scale.md)) for that access pattern.
- **`hash mod N` reshard catastrophe.** Adding shards with modulo hashing remapped almost every key at
  once; the cluster spent days moving data and hit-ratios/consistency cratered during the move.
  Consistent hashing / fixed partitions ([Ch 28](ch28-consistent-hashing.md)) move only ~1/N of keys.
- **Irreversible bad shard key.** A product sharded by a key that no longer matched how it queried data
  a year later; serving the new pattern meant full scatter-gather, and changing the shard key required
  rewriting the entire multi-terabyte dataset — a multi-quarter migration. Model the key from access
  patterns up front.
- **Premature sharding.** A startup sharded at a few hundred writes/sec "to be ready," inheriting
  cross-shard pain, no joins, and heavy ops — for scale they were years from needing. A bigger
  replicated Postgres would have been simpler and faster. Shard *late*.

## 8. Summary & cheat sheet

- **Sharding splits the dataset across nodes** to scale **writes** and **storage** beyond one machine —
  the wall **replication can't break** (replicas all hold everything and apply every write). Real
  systems **shard *and* replicate** (each shard replicated).
- **Strategies:** **range** (efficient range scans, hot-spot-prone with sequential keys), **hash** (even
  distribution, kills range locality), **directory** (flexible, lookup is a dependency), **geo**
  (residency + latency).
- The **shard key is the most consequential, near-irreversible choice**: pick for **even distribution +
  single-shard hot queries/transactions** (compound keys balance both); avoid monotonic keys; model it
  from access patterns *before* loading data.
- The **tax is everything cross-shard**: scatter-gather queries, cross-shard joins, and cross-shard
  transactions (→ 2PC/sagas, [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)). **Cure:
  co-locate data accessed together** so common ops stay single-shard.
- **Rebalancing** is hard — never `hash mod N` (use **consistent hashing**
  [Ch 28](ch28-consistent-hashing.md) / fixed partitions); even hashing can't fix a **hot *key***.
- **Shard last** — after optimize → cache → replicate → scale up → functional split — and only on a
  *measured* write/storage ceiling. Prefer **distributed SQL** (Vitess/Citus/CockroachDB/Spanner) over
  hand-rolled sharding.

### Quick card

```
replication = copy all (scale READS) | sharding = split data (scale WRITES + storage). real systems do BOTH.
strategies: RANGE (range scans, hot-spot on sequential keys) · HASH (even, kills range locality) · DIRECTORY (flexible, SPOF) · GEO (residency/latency)
SHARD KEY = the whole design: even distribution + single-shard hot queries/txns; compound keys; avoid monotonic; near-IRREVERSIBLE → model first
tax = cross-shard: scatter-gather queries · cross-shard joins · cross-shard txns (2PC/sagas Ch35). cure: CO-LOCATE data accessed together.
rebalance: never hash%N → CONSISTENT HASHING (Ch28) / fixed partitions. hashing ≠ fix for HOT KEY (one key=one shard).
SHARD LAST: optimize→cache→replicate→scale up→functional split→shard (measured ceiling). prefer distributed SQL (Vitess/Citus/Cockroach/Spanner).
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 6 ("Partitioning") covers strategies, hot
  spots, secondary indexes, and rebalancing definitively.
- Vitess (YouTube/PlanetScale), Citus (Postgres), and CockroachDB / Spanner docs — production sharding
  and distributed SQL.
- The Bigtable and Dynamo papers — range vs hash partitioning at scale.
- Instagram / Pinterest / Notion engineering posts on sharding their Postgres — real shard-key choices
  and migrations (and the [case studies](../../case-studies/README.md)).
- Next: [Ch 28 — Consistent Hashing](ch28-consistent-hashing.md), the algorithm that makes
  adding/removing shards (and cache nodes) cheap.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 26 — Replication](ch26-replication.md) | Next: [Ch 28 — Consistent Hashing](ch28-consistent-hashing.md) | [Index](../../README.md)_
