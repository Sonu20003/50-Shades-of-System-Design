---
type: chapter
chapter: 38
part: "VIII - Asynchronous & Event-Driven Systems"
title: "The Log: Apache Kafka Deep Dive"
slug: the-log-kafka
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [message-queues-and-brokers, partitioning-and-sharding, replication]
---

# Chapter 38 - The Log: Apache Kafka Deep Dive

> **The one-line promise:** After this chapter you'll understand the one idea behind Kafka — the
> distributed, append-only **log** — how partitions, offsets, and consumer groups give it massive
> throughput, ordering, and replay, why "the log is the source of truth" unifies databases, messaging,
> and stream processing, and how to design topics and partition keys without shooting yourself in the
> foot.

---

## 1. Why this matters

[Chapter 37](ch37-message-queues-and-brokers.md) introduced the **log** as a distinct messaging topology
— retained, ordered, replayable — and Apache Kafka is its definitive implementation, now the de facto
backbone of event-driven data infrastructure at essentially every large company. But Kafka matters for a
reason deeper than "it's a popular message broker": it's the concrete realization of an idea that runs
through this entire book — **the log as the universal source of truth.** You've already met it three
times: the database **WAL** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) where "the log
is truth, the tables are a cache of it"; database **replication** ([Ch 26](../06-scaling-data/ch26-replication.md))
which ships that log to replicas; and **Change Data Capture** ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md))
which turns the log into a stream feeding caches, search, and analytics. Kafka takes that idea and makes
it a first-class, distributed, durable, replayable system that any number of services can produce to and
consume from independently.

The payoff is profound. Because the log **retains** events (not deletes-on-read like a traditional queue),
many independent consumers can read it at their own pace, you can **replay** history to rebuild state or
fix a bug, and the same stream simultaneously feeds real-time consumers, batch jobs, search indexes, and
ML pipelines. This single abstraction unifies messaging, storage, and stream processing — which is why
Kafka became the central nervous system of modern data architectures and the foundation for event
sourcing, CQRS ([Ch 39](ch39-eda-event-sourcing-cqrs.md)), and stream processing
([Ch 40](ch40-stream-processing.md)). This chapter is how the log actually works, and how to use it well.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain the **append-only log** abstraction and why it's so powerful (retention + replay + ordering).
- [ ] Describe Kafka's model: **topics, partitions, offsets, producers, consumers, consumer groups, brokers**.
- [ ] Explain how **partitioning** gives throughput and **per-partition ordering**, and how the **partition key** matters.
- [ ] Reason about **replication (ISR, leader/follower)** and durability (acks, min.insync.replicas).
- [ ] Explain **consumer groups, offset management, and rebalancing**, and how replay works.
- [ ] Describe **log compaction** vs retention, and Kafka's **exactly-once** semantics (and their bounds).

## 3. Core concepts

- **Log (commit log)** — an **append-only**, totally-ordered, immutable sequence of records; readers track
  a position (**offset**). The single abstraction Kafka is built on.
- **Topic** — a named log (stream of records), e.g. `orders`, `clicks`.
- **Partition** — a topic is split into partitions; **each partition is an independent ordered log** on
  disk. Partitions are the unit of parallelism and ordering ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
- **Offset** — a record's monotonically increasing position within a partition; consumers commit their
  offset to track progress.
- **Producer** — writes records to a topic; chooses the partition (by **key** hash or round-robin).
- **Consumer / consumer group** — consumers in a **group** share the partitions of a topic (each partition
  consumed by **one** member) → parallel, load-balanced consumption; **different groups** each get **all**
  records (pub/sub fan-out).
- **Broker** — a Kafka server holding partitions; a **cluster** of brokers; partitions are **replicated**
  across brokers for durability.
- **ISR (In-Sync Replicas)** — the set of replicas currently caught up to the leader; used for durability
  guarantees.
- **Log compaction** — retention mode that keeps only the **latest value per key** (a changelog/snapshot)
  rather than time-based retention.

## 4. Deep dive

### 4.1 The log abstraction — why append-only is magic

A Kafka partition is just a file you can only **append** to, with each record getting the next sequential
**offset**:

```
partition (append-only log):
  offset:  0      1      2      3      4      5   →  (new writes append here)
  record: [e0]   [e1]   [e2]   [e3]   [e4]   [e5]
  consumer A reads at offset 3 ─┐
  consumer B reads at offset 0 ─┘   (independent positions; records NOT deleted on read)
```

Everything good about Kafka falls out of this:
- **Sequential I/O = huge throughput.** Appends and ordered reads are *sequential* disk access, which is
  ~hundreds of times faster than random I/O ([Ch 16](../04-data-foundations/ch16-storage-engines.md),
  [Appendix A](../../appendices/a-numbers-to-know.md)). Kafka further exploits the OS **page cache** and
  **zero-copy** (`sendfile`) to move bytes from disk to network without passing through the app — which is
  *why a "disk-based" broker is faster than many in-memory ones*.
- **Retention + replay.** Records are kept (by time/size), so a consumer can **rewind to any offset** and
  reprocess history — to rebuild a cache/search index, recover from a bug, bootstrap a new consumer, or
  reprocess with new logic. A traditional queue deletes on consume; the log *remembers*
  ([Ch 37](ch37-message-queues-and-brokers.md)). This is the single biggest difference and the source of
  most of Kafka's value.
- **Many independent consumers.** Because reads don't destroy data and each consumer tracks its own offset,
  any number of independent consumers (groups) read the same stream at their own pace — real-time and batch,
  current and replaying, all at once.

### 4.2 Partitions: parallelism and ordering

A single log file is limited by one disk/broker. Kafka splits a topic into **partitions** — each an
independent ordered log on (potentially) a different broker — for **horizontal scale**
([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)):

```mermaid
flowchart TB
    P[Producer] -->|key hash| TopicOrders
    subgraph TopicOrders["topic: orders"]
      part0["partition 0 (ordered log)"]
      part1["partition 1 (ordered log)"]
      part2["partition 2 (ordered log)"]
    end
    part0 --> c0["consumer A (group G)"]
    part1 --> c1["consumer B (group G)"]
    part2 --> c2["consumer C (group G)"]
```

The crucial property — **ordering is per-partition, not global**:
- Records **within a partition** are strictly ordered by offset.
- There's **no ordering guarantee across partitions** (they're independent logs).
- So **to preserve order for related events, send them to the same partition** — done via the **partition
  key**: `partition = hash(key) mod num_partitions`. Key by the entity (`order_id`, `user_id`) and all of
  that entity's events land in one partition, in order. This is exactly the per-key ordering CDC/sagas need
  ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md), [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)).

**Partition count is a key design decision:** more partitions = more parallelism (more consumers can work
in parallel, since one partition → one consumer per group) and throughput, but more overhead (open files,
rebalancing, end-to-end latency, metadata). And the **hot-partition** trap returns: a bad key (low
cardinality, or a celebrity key) concentrates traffic on one partition while others idle
([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
Choose the key for even distribution *and* the ordering you need; **you can add partitions but not easily
reduce them**, and adding them changes key→partition mapping (so plan ahead).

### 4.3 Consumer groups, offsets, and rebalancing

This is where Kafka unifies **queue** and **pub/sub** semantics elegantly:
- Within a **consumer group**, the partitions of a topic are **divided** among members — each partition is
  read by **exactly one** consumer in the group → parallel, load-balanced **queue** semantics (scale
  consumers up to the partition count).
- **Different consumer groups** each independently read **all** the records → **pub/sub** fan-out. The
  `email` group, `analytics` group, and `search-indexer` group all consume the full `orders` stream
  independently, at their own offsets.

```
topic orders (3 partitions) →
  group "billing":  consumer1←p0, consumer2←p1, consumer3←p2   (queue: split the work)
  group "search":   consumer1←p0,p1,p2                          (independent: gets everything)
```

- **Offsets** track each group's progress per partition (committed back to Kafka). A consumer commits its
  offset *after* processing → **at-least-once** ([Ch 37](ch37-message-queues-and-brokers.md)); commit
  *before* → at-most-once. **Replay** = reset the group's offset backward; **skip** = move it forward.
- **Rebalancing:** when a consumer joins/leaves/crashes, partitions are **reassigned** among the group. Old
  protocols caused "stop-the-world" pauses (all consumers stop during rebalance); modern **cooperative/
  incremental rebalancing** minimizes this. Rebalancing storms (consumers flapping) are a real operational
  pain — tune session timeouts and avoid slow consumers that get kicked.
- **Consumer lag** (how far behind the latest offset a group is) is *the* key health metric — rising lag
  means consumers can't keep up ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

### 4.4 Replication and durability

Each partition is **replicated** across brokers (leader + followers) for fault tolerance
([Ch 26](../06-scaling-data/ch26-replication.md)):
- The **leader** handles reads/writes for the partition; **followers** replicate it. If the leader's broker
  dies, a follower is promoted (controller-driven election — consensus,
  [Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md)).
- **ISR (In-Sync Replicas):** followers caught up to the leader. Durability is tunable via producer **acks**:
  - `acks=0` — fire and forget (may lose, fastest, at-most-once-ish).
  - `acks=1` — leader ack only (lose data if the leader dies before replicating).
  - `acks=all` + **`min.insync.replicas`** — wait until a quorum of ISR have the record → **no data loss**
    on a single-broker failure (the safe, common production setting). This is the
    durability-vs-latency dial of [Ch 26](../06-scaling-data/ch26-replication.md), exposed per producer.
- **Trade-off:** stronger acks = more durable but higher write latency. For data you can't lose,
  `acks=all` + `min.insync.replicas ≥ 2` (with replication factor 3) is the standard.

### 4.5 Retention vs compaction

Two retention modes, for two different uses:
- **Time/size retention:** keep records for N days or until the topic hits a size cap, then delete the
  oldest. For *event streams* (clicks, logs) where old events age out. Replay is bounded by the retention
  window.
- **Log compaction:** keep at least the **latest record per key**, garbage-collecting superseded values.
  This turns a topic into a **changelog/snapshot**: replaying a compacted topic reconstructs the *current
  state* of every key (not the full history). Perfect for **CDC** (the latest row per primary key,
  [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)), config/state topics, and stream-processing state
  stores ([Ch 40](ch40-stream-processing.md)). A compacted topic *is* a database table expressed as a log
  — the deepest expression of "the log is the source of truth."

### 4.6 Exactly-once semantics (and the asterisk)

Kafka famously offers **exactly-once semantics (EOS)** — but understand its bounds
([Ch 37](ch37-message-queues-and-brokers.md)):
- **Idempotent producer:** Kafka dedups producer retries (a producer resending after a network blip won't
  create duplicate records) via producer IDs + sequence numbers.
- **Transactions:** a producer can atomically write to multiple partitions *and* commit consumer offsets in
  one transaction — so "read from topic A, process, write to topic B, commit offset" is **atomic within
  Kafka**. This gives exactly-once *within a Kafka-to-Kafka stream-processing pipeline*
  ([Ch 40](ch40-stream-processing.md)).
- **The asterisk:** EOS holds **within Kafka's boundary**. The moment your consumer writes to an **external**
  system (a database, an email API), you're back to the cross-system problem — you still need **idempotent
  consumers / the outbox pattern** ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) at that edge.
  Kafka EOS is real and valuable, but it doesn't repeal the dual-write problem at the boundaries.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | You almost certainly **don't need Kafka** — a simple queue (SQS/RabbitMQ) or even a DB table is enough. Kafka's ops overhead isn't worth it yet. | Volume/replay/multiple-consumer needs appear that a simple queue can't serve. |
| 🟡 **Growth** | 100s–1,000s req/s | Adopt Kafka (managed: MSK/Confluent/Redpanda) when you need **retention + replay + many independent consumers + high throughput + per-key ordering**. Few topics, sensible partition keys, `acks=all`. | Partition/key design mistakes (hot partitions); consumer lag; rebalancing pain; offset management. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Kafka as the event backbone: many topics, careful partition keys + counts, consumer-group autoscaling, lag monitoring, compacted topics for state/CDC, replication factor 3 + min.insync.replicas. Stream processing on top ([Ch 40](ch40-stream-processing.md)). | Cross-region replication, schema governance, rebalancing storms, retention cost, exactly-once at boundaries. |
| 🔴 **Hyperscale** | global, millions QPS | Kafka/Pulsar as the central nervous system: thousands of topics, tiered storage (offload old segments to object storage), geo-replication (MirrorMaker), schema registry, EOS pipelines, the log feeding everything (search, ML, warehouse, services). | Global ordering/replication, governance/lineage at scale, retention/storage cost, operating Kafka as tier-0. |

## 6. Trade-offs & decision guide

- **Log (Kafka) vs queue (SQS/RabbitMQ).** Log = retention, replay, many independent consumers, per-key
  ordering, huge throughput — but more operational complexity and concepts. Queue = simpler, for
  work-distribution. **Use Kafka for event streaming/sourcing/CDC/high-volume with replay; a queue for
  simple task distribution.** Don't adopt Kafka's complexity prematurely.
- **Partition count: parallelism vs overhead.** More partitions = more consumer parallelism + throughput,
  but more files, rebalancing cost, latency, and metadata; hard to reduce later. Size for your throughput
  and consumer parallelism with headroom, not maximally.
- **Partition key: ordering vs distribution.** Keying preserves per-entity order but risks hot partitions
  (celebrity/low-cardinality keys); no key = even distribution but no ordering. Choose by whether you need
  ordering for that data, and pick a high-cardinality key.
- **Durability (acks) vs latency.** `acks=all`+`min.insync.replicas` = no loss on single-broker failure but
  higher write latency; `acks=1`/`0` = faster but can lose data. Default to `acks=all` for important data.
- **Retention vs compaction.** Time/size retention for event streams (aging events); compaction for
  state/changelog/CDC topics (latest-per-key). Choose by whether you want *history* or *current state*.
- **Kafka EOS vs end-to-end exactly-once.** EOS is real *within Kafka*; at external boundaries you **still
  need idempotency/outbox**. Don't assume Kafka EOS makes your DB writes exactly-once.

**Decision guide:**
1. Need **replay, retention, many independent consumers, high throughput, or per-key ordering**? → **Kafka/
   Pulsar.** Just simple work distribution? → a **queue** ([Ch 37](ch37-message-queues-and-brokers.md)).
2. Partition **key** = the entity you need ordered (`user_id`/`order_id`), high-cardinality to avoid hot
   partitions; size partition **count** for parallelism + headroom.
3. Important data? → **`acks=all` + `min.insync.replicas ≥ 2`, RF=3.**
4. Want **current state per key** (CDC, config, state store)? → **compacted** topic. Event history? →
   **time/size retention.**
5. Consumer writes to an external system? → **idempotent consumer / outbox** at that edge — Kafka EOS isn't
   enough alone ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
6. **Monitor consumer lag** as the primary health signal.

## 7. Failure modes & war stories

- **Hot partition from a bad key.** A topic keyed by something low-cardinality (or a celebrity `user_id`)
  sent most traffic to one partition; that partition's single consumer fell behind while the others idled,
  and lag exploded. A higher-cardinality key (or key-splitting for the hot entity) spread the load — the
  partitioning hot-key problem ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)), in Kafka.
- **Assumed global ordering.** A team relied on events being globally ordered across a topic; because
  ordering is **per-partition only**, events for one order spread across partitions were processed out of
  order, corrupting state. Keying by `order_id` (so each order's events share a partition) restored order.
- **Data loss with `acks=1`.** A producer used `acks=1`; the leader broker crashed before replicating a
  batch, and those "acknowledged" records were **lost**. `acks=all` + `min.insync.replicas=2` (RF=3) would
  have survived a single-broker failure.
- **Rebalancing storm.** A slow consumer kept missing heartbeats and getting kicked, triggering constant
  group rebalances (stop-the-world under the old protocol); throughput collapsed as the group spent its time
  rebalancing instead of consuming. Tuning session/poll timeouts and using cooperative rebalancing fixed it.
- **Replay reprocessed side-effects.** A team replayed a topic to rebuild a read model but their consumer
  *also* sent emails as a side-effect — so replaying history **re-sent thousands of old emails**. Replayable
  consumers must separate idempotent state-rebuilding from external side-effects (or guard them). Replay is
  powerful *and* dangerous.
- **"Exactly-once" misunderstanding.** A team enabled Kafka EOS and assumed their **database** writes were
  now exactly-once; a redelivery still double-applied a non-idempotent DB update because EOS doesn't extend
  past Kafka's boundary. They added idempotency at the DB edge.
- **Kafka adopted too early.** A small app stood up a Kafka cluster (brokers, ZooKeeper/KRaft, partitions,
  consumer groups) for low-volume eventing a simple SQS would have handled, and drowned in ops. Right tool,
  wrong scale.

## 8. Summary & cheat sheet

- Kafka is the distributed **append-only log** — the concrete form of this book's recurring idea: **the log
  is the source of truth** (WAL [Ch 15](../04-data-foundations/ch15-relational-and-acid.md), replication
  [Ch 26](../06-scaling-data/ch26-replication.md), CDC [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- The log's power comes from **append-only sequential I/O** (huge throughput; page cache + zero-copy) +
  **retention/replay** (rewind to any offset to reprocess) + **many independent consumers** (reads don't
  delete data).
- **Model:** topic = a log, split into **partitions** (independent ordered logs = unit of parallelism +
  ordering); **offset** = position; **producers** key records to partitions; **consumer groups** split
  partitions among members (**queue**) while **different groups** each get everything (**pub/sub**).
- **Ordering is per-partition, NOT global** → key by the entity (`order_id`/`user_id`) to keep its events
  ordered; choose a **high-cardinality** key to avoid **hot partitions**; partition **count** trades
  parallelism vs overhead (hard to reduce).
- **Durability:** partitions replicated (leader/follower, ISR); **`acks=all` + `min.insync.replicas` (RF=3)
  = no loss on single-broker failure** (vs latency). **Monitor consumer lag.**
- **Retention** (time/size, for event history) vs **compaction** (latest-per-key, a changelog/snapshot — a
  table-as-a-log; ideal for CDC/state).
- **Exactly-once (EOS)** is real **within Kafka** (idempotent producer + transactions) but **not past
  external boundaries** — you still need **idempotent consumers / outbox** at DB/API edges.
- **Don't adopt Kafka prematurely** — a simple queue suffices until you need retention/replay/many-consumers/
  high-throughput/ordering.

### Quick card

```
Kafka = distributed APPEND-ONLY LOG. "the log is the source of truth" (WAL/replication/CDC unified).
power: sequential I/O (page cache + zero-copy) = throughput · RETENTION/REPLAY (rewind to offset) · many independent consumers (reads don't delete).
model: TOPIC = log → PARTITIONS (independent ordered logs = parallelism + ordering) · OFFSET = position · producers KEY → partition · consumer GROUP splits partitions (queue) · different GROUPS each get all (pub/sub).
ORDERING = PER-PARTITION only → key by entity (order_id) for order; HIGH-CARDINALITY key to avoid hot partition; partition count = parallelism vs overhead (hard to shrink).
durability: replicas + ISR; acks=all + min.insync.replicas (RF=3) = no loss on 1-broker fail (vs latency). MONITOR CONSUMER LAG.
retention (time/size = history) vs COMPACTION (latest-per-key = changelog/snapshot = table-as-log → CDC/state).
EOS = exactly-once WITHIN Kafka (idempotent producer + txns); at external edges STILL need idempotency/outbox (Ch30).
don't adopt Kafka prematurely.
```

## 9. Further reading

- Jay Kreps, *"The Log: What every software engineer should know about real-time data's unifying
  abstraction"* — the foundational essay; read it. Plus *I Heart Logs* (short book).
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 11 (logs, partitioned logs, stream processing).
- *Kafka: The Definitive Guide* (Narkhede, Shapira, Palino) — the comprehensive practical reference.
- Apache Kafka documentation — partitions, consumer groups, replication/ISR, acks, compaction, transactions/
  EOS; and Confluent's design docs.
- Next: [Ch 39 — Event-Driven Architecture, Event Sourcing & CQRS](ch39-eda-event-sourcing-cqrs.md), the
  architectural patterns the log makes possible.

---
_Part: VIII - Asynchronous & Event-Driven Systems | Prev: [Ch 37 — Message Queues & Brokers](ch37-message-queues-and-brokers.md) | Next: [Ch 39 — Event-Driven Architecture, Event Sourcing & CQRS](ch39-eda-event-sourcing-cqrs.md) | [Index](../../README.md)_
