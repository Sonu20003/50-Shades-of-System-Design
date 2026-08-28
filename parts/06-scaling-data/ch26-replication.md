---
type: chapter
chapter: 26
part: "VI - Scaling the Data Tier"
title: "Replication: Leader-Follower, Multi-Leader, Leaderless"
slug: replication
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [relational-and-acid, requirements-and-slos]
---

# Chapter 26 - Replication: Leader-Follower, Multi-Leader, Leaderless

> **The one-line promise:** After this chapter you'll understand the three replication topologies, the
> sync-vs-async durability/latency trade-off, what **replica lag** does to your users (and how to hide
> it), and why "just add a read replica" is the first real step in scaling the data tier — and the
> first place distributed-systems pain begins.

---

## 1. Why this matters

Your single database ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) is a **single point
of failure** and a **read bottleneck**. Caching (Part V) bought you read headroom, but the database
itself is still one box: if it dies, you're down; if reads outgrow it, caching only delays the wall.
**Replication** — keeping copies of your data on multiple machines — is the answer to both, and it's
almost always the *first* structural change teams make to scale the data tier. It gives you read
scaling (serve reads from replicas), high availability (promote a replica when the primary dies),
disaster recovery (a copy in another region), and lower latency (a replica near each user group).

But replication is where the comfortable, single-node ACID world ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md))
ends and **distributed systems** begin. The instant data exists in two places, you face the question
that haunts the rest of this book: *when a write happens here, when does it appear there — and what do
readers see in between?* Make replication synchronous and you get consistency but pay latency and risk
availability; make it asynchronous (the common default) and you get speed but **replica lag** — a
window where a user can write data and then *not see their own write* on the next read. That single
phenomenon causes a startling share of "it didn't save!" bugs. This chapter is the foundation for CAP
([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)), consensus
([Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md)), and everything else in Part VII.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why you replicate: **read scaling, availability, disaster recovery, latency**.
- [ ] Compare the three topologies: **leader-follower (single-leader)**, **multi-leader**, **leaderless**.
- [ ] Reason about **synchronous vs asynchronous** replication and the durability/latency/availability trade-off.
- [ ] Describe **replica lag** and the consistency guarantees that hide it (**read-your-writes**, **monotonic reads**).
- [ ] Explain **failover**, promotion, and the **split-brain** hazard.
- [ ] Describe how replication is implemented (**WAL/log shipping**, statement vs row-based).

## 3. Core concepts

- **Replication** — maintaining copies (replicas) of the same data on multiple nodes.
- **Leader (primary/master)** — the node that accepts **writes** and propagates them to replicas.
- **Follower (replica/secondary/standby)** — a node that receives changes from the leader and serves
  **reads** (and can be promoted to leader).
- **Synchronous replication** — the leader waits for replica(s) to confirm a write before acking the
  client (stronger durability, higher latency).
- **Asynchronous replication** — the leader acks the client immediately and propagates to replicas in
  the background (lower latency, risk of lost writes and lag).
- **Replica lag** — the delay between a write landing on the leader and appearing on a follower; the
  source of stale reads.
- **Replication log** — the stream of changes shipped to replicas, typically derived from the
  **WAL** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)).
- **Failover** — promoting a replica to leader when the leader fails.
- **Split-brain** — two nodes both believing they're the leader, accepting conflicting writes; a
  catastrophic failure mode.
- **Read-your-writes / monotonic reads** — consistency guarantees that make replica lag invisible to a
  given user.

## 4. Deep dive

### 4.1 Why replicate — four distinct goals

These are *different* goals, and which topology you pick depends on which you prioritize:
- **Read scaling:** spread read load across many replicas (most apps are read-heavy,
  [Ch 3](../01-foundations/ch03-estimation-and-capacity.md)). Writes still bottleneck on the leader.
- **High availability:** if the leader dies, promote a replica → minimal downtime
  ([Ch 2](../01-foundations/ch02-requirements-and-slos.md): you can't beat ~99% with a true SPOF).
- **Disaster recovery:** a replica in another region/AZ survives a datacenter loss
  ([Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)).
- **Latency:** a replica near each user population serves local reads fast (the distance tax,
  [Ch 4](../01-foundations/ch04-life-of-a-request.md)).

### 4.2 The three topologies

```mermaid
flowchart TB
    subgraph LF["Leader-Follower (single-leader)"]
      L1[Leader: writes] --> F1[Follower] & F2[Follower]
      F1 -. reads .-> U1((reads))
      F2 -. reads .-> U1
    end
    subgraph ML["Multi-Leader"]
      L2[Leader A] <--> L3[Leader B]
      L2 --> FA[followers]
      L3 --> FB[followers]
    end
    subgraph LL["Leaderless (quorum)"]
      C[Client] --> N1[Node] & N2[Node] & N3[Node]
    end
```

**1. Leader-follower (single-leader)** — the default, by far the most common. One leader takes all
writes and streams them to followers, which serve reads. Simple to reason about (one source of write
truth → no write conflicts), gives read scaling + HA + DR.
- *Limits:* the **leader is the write bottleneck and a SPOF for writes** (until failover); followers can
  lag.
- *Used by:* PostgreSQL, MySQL, MongoDB (replica sets), most relational setups.

**2. Multi-leader** — multiple nodes accept writes (e.g. one leader per region) and replicate to each
other. Better write availability and local write latency across regions.
- *Limits:* **write conflicts** — two leaders accept conflicting writes to the same data and you must
  *resolve* them (last-write-wins, app logic, CRDTs [Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
  Complex; use only when you genuinely need multi-region writes or offline-capable clients.
- *Used by:* multi-region active-active setups, collaborative/offline apps, some CRDT systems.

**3. Leaderless (quorum-based)** — *any* replica accepts reads and writes; clients (or a coordinator)
write to several nodes and read from several, using **quorums** (R + W > N) to get consistency without
a leader. Dynamo-style.
- *Limits:* eventual consistency by default; needs read-repair/anti-entropy and conflict resolution;
  more complex reasoning ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- *Used by:* Cassandra, DynamoDB, Riak — AP-leaning, high-availability, write-heavy stores.

> **The default advice:** start with **single-leader** (it covers read scaling + HA + DR for most
> apps). Reach for multi-leader only for genuine multi-region writes/offline, and leaderless when you
> need extreme availability/write-scale and can embrace eventual consistency. Each step up adds
> conflict-resolution complexity.

### 4.3 Synchronous vs asynchronous — the core trade-off

When the leader gets a write, does it wait for replicas before acking the client?

```
SYNC:   client → leader → [wait for replica ACK] → ack client
        ✅ replica guaranteed current → no lost writes on failover
        ❌ every write pays a round-trip to the replica; if the replica is slow/down, writes STALL

ASYNC:  client → leader → ack client → (replicate in background)
        ✅ fast writes; replica/leader independence (a slow replica doesn't block writes)
        ❌ replica lags; a leader crash before propagation LOSES recently-acked writes
```

The honest trade: **synchronous = durability + consistency at the cost of latency and availability**
(a stalled replica stalls writes); **asynchronous = speed and availability at the cost of lag and
potential write loss**. Most systems run **asynchronous** replication by default because the latency
and availability cost of full sync is too high.

The practical sweet spot is **semi-synchronous**: replicate synchronously to *one* replica (so at
least one copy is guaranteed durable for failover) and asynchronously to the rest. You get "no data
loss on a single-node failure" without waiting for *all* replicas. PostgreSQL, MySQL, and others
support this; it's a common production choice.

### 4.4 Replica lag — the stale-read problem your users feel

With async replication, there's a window — usually milliseconds, but seconds or more under load or
network trouble — where a write is on the leader but not yet on a follower. If your app writes to the
leader and then reads from a follower, the user can **not see their own write**:

```
User updates profile → leader has NEW
User's next page load reads a follower → still has OLD → "my change didn't save!"
```

This is **eventual consistency** in the small, and it produces a stream of irreproducible bugs. Three
named guarantees fix specific symptoms (all are forms of "session consistency"):

- **Read-your-writes (read-after-write) consistency:** a user always sees their *own* writes. Implement
  by routing a user's reads to the **leader** for a short window after they write (or until the
  follower catches up), or by reading from the leader for the specific data they just changed. The most
  important guarantee for "it didn't save" bugs.
- **Monotonic reads:** a user never sees time *go backwards* (reading a newer value, then an older one
  because a second read hit a more-lagged replica). Implement by pinning a user to the *same* replica.
- **Consistent prefix reads:** you never see writes out of causal order (an answer before its question).
  Relevant in partitioned/multi-leader systems.

> **The key engineering lesson:** with async replicas, **don't blindly read from a replica right after
> a write.** Route read-after-write to the leader (or a caught-up replica), pin users to one replica
> for monotonicity, and reserve replicas for data that tolerates staleness. This is consistency you
> *add at the application/routing layer*, on top of the replica's eventual consistency.

### 4.5 How replication actually works

Most databases replicate by shipping their **write-ahead log** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) —
the same log that gives crash recovery is streamed to replicas, which **replay** it to stay in sync.
"The log is the source of truth" again. Variants:
- **WAL/physical (log) shipping:** ship the low-level WAL records (byte-level page changes). Efficient,
  exact, but couples replicas to the same storage format/version (PostgreSQL streaming replication).
- **Statement-based:** ship the SQL statements to re-execute. Compact but unsafe for nondeterministic
  statements (`NOW()`, `RANDOM()`, auto-increment races) — mostly abandoned.
- **Row-based (logical):** ship the actual row changes (logical change events). More portable
  (cross-version, selective tables), and the foundation of **Change Data Capture**
  ([Ch 30](ch30-cdc-and-outbox.md)) — the same logical replication stream that feeds replicas can feed
  caches, search indexes, and analytics.

### 4.6 Failover and the split-brain danger

When the leader fails, a replica must be **promoted**. This is deceptively dangerous:
1. **Detect** the leader is down (not just slow — a false positive triggers an unnecessary, risky
   failover).
2. **Choose** a new leader (ideally the most up-to-date replica, to minimize lost writes).
3. **Reconfigure** clients/replicas to the new leader.

The catastrophic failure is **split-brain**: the old leader wasn't actually dead (just network-isolated
or slow), so now **two nodes accept writes** and the data diverges — conflicting, unmergeable updates.
Preventing it requires a **consensus/quorum** mechanism so only one leader can be elected and the old
one is reliably **fenced** (STONITH — "shoot the other node in the head"). This is exactly why
**consensus algorithms (Raft/Paxos)** exist — robust leader election and failover is a hard
distributed-systems problem, covered in [Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md).
Async replication also means failover can **lose the writes** that hadn't propagated — a real, accepted
cost (your **RPO**, [Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Single database, no replicas (or one standby for backup). A SPOF you accept for simplicity. Take real, *tested* backups. | The DB is a SPOF; reads start to load it; an outage = full downtime. |
| 🟡 **Growth** | 100s–1,000s req/s | **Single-leader + 1–2 async read replicas** for read scaling and a standby for HA; semi-sync to one replica for durability. Route **read-your-writes to the leader.** | Replica lag causes "it didn't save" bugs; the single leader's *write* throughput becomes the ceiling; failover correctness. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Replicas across AZs for HA/DR; read-your-writes & monotonic-read routing; automated, consensus-backed failover; replicas near user regions for latency. Writes still bottleneck → consider sharding ([Ch 27](ch27-partitioning-and-sharding.md)). | Single-leader write ceiling; cross-region write latency; failover edge cases / split-brain. |
| 🔴 **Hyperscale** | global, millions QPS | Replication + **sharding** combined (each shard replicated); multi-leader or leaderless for multi-region writes; consensus-based replication (Raft per shard, Spanner); replica lag and conflict resolution engineered. | Global consistency vs latency (CAP); cross-region conflict resolution; the speed of light. |

## 6. Trade-offs & decision guide

- **Topology: single- vs multi- vs leaderless.** Single-leader is simplest (no write conflicts) and
  covers most needs; multi-leader adds multi-region write availability at the cost of **conflict
  resolution**; leaderless maximizes availability/write-scale at the cost of eventual consistency and
  repair machinery. Climb only when you need to.
- **Sync vs async replication.** Sync = no lost writes + consistent replicas, but write latency and a
  slow/dead replica stalls writes (availability hit). Async = fast + available, but lag + possible write
  loss on failover. **Semi-sync (one sync replica)** is the common compromise.
- **Read scaling vs consistency.** Serving reads from replicas scales reads but exposes lag (stale
  reads). Add read-your-writes/monotonic-read routing for the data and users that need it; reserve
  replicas for staleness-tolerant reads.
- **Failover speed vs split-brain safety.** Fast automatic failover minimizes downtime but risks
  promoting during a transient blip (split-brain); consensus/quorum + fencing makes it safe but adds
  machinery. Don't hand-roll failover — use battle-tested tooling/consensus.
- **Replication scales reads, not writes.** Every replica still applies every write, so replication does
  **not** raise write throughput — that's what **sharding** ([Ch 27](ch27-partitioning-and-sharding.md))
  is for. Know which ceiling you're hitting.

**Decision guide:**
1. Need read scaling / HA / DR (most teams)? → **single-leader + async read replicas** (+ a semi-sync
   standby for durability).
2. Getting "it didn't save" bugs? → route **read-your-writes to the leader**; pin users to one replica
   for **monotonic reads.**
3. Genuinely need multi-region writes or offline clients? → **multi-leader** (and own the conflict
   resolution).
4. Need extreme availability + write scale, can accept eventual consistency? → **leaderless/quorum**
   ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
5. **Write throughput** is the wall? → replication won't help → **shard** ([Ch 27](ch27-partitioning-and-sharding.md)).
6. **Never hand-roll failover** — use consensus-backed tooling to avoid split-brain.

## 7. Failure modes & war stories

- **The "it didn't save" bug (replica lag).** An app wrote to the leader and immediately read from an
  async replica that hadn't caught up; users saw their just-saved change missing and re-submitted
  (sometimes duplicating it). Read-your-writes routing (read the leader for a short window after a
  write) fixed a whole class of support tickets. The most common replication bug.
- **Split-brain data divergence.** A network partition made the cluster think the leader was dead and
  promote a replica — but the old leader was alive and still taking writes. For minutes, **two leaders**
  accepted conflicting writes; reconciling the diverged data afterward was painful and lossy. Proper
  fencing + consensus-based election would have prevented it ([Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md)).
- **Sync replication stalled all writes.** A team ran fully synchronous replication to all replicas;
  when one replica got slow (disk/network), **every write across the system blocked** waiting for it —
  a single slow replica became a global outage. Semi-sync (one required replica) or async with a sync
  standby avoids coupling all writes to the slowest node.
- **Lost writes on failover.** Async replication acked writes the leader hadn't yet propagated; when the
  leader crashed and a replica was promoted, those recently-"committed" writes were **gone** (the RPO
  was nonzero and nobody had decided that consciously). Semi-sync narrows this; you must *choose* your
  acceptable data-loss window.
- **Read scaling mistaken for write scaling.** A write-heavy workload added more read replicas to
  "scale," but every replica still applied every write, so the leader's write ceiling was unchanged and
  replication lag *grew*. Replication scales reads; **sharding** scales writes
  ([Ch 27](ch27-partitioning-and-sharding.md)).
- **Monotonic-read time travel.** A user refreshed and saw a new comment, refreshed again and it
  vanished — because the second read hit a more-lagged replica. Pinning the user to one replica
  (monotonic reads) stopped the disconcerting "time going backwards."

## 8. Summary & cheat sheet

- **Replication = copies on multiple nodes**, for **read scaling, availability, disaster recovery, and
  latency**. It's the first real step in scaling the data tier — and where distributed-systems pain
  begins.
- **Three topologies:** **single-leader** (default — one writer, no conflicts, read scaling + HA + DR);
  **multi-leader** (multi-region writes, but **conflict resolution**); **leaderless/quorum** (max
  availability/write-scale, eventual consistency + repair). **Start single-leader.**
- **Sync vs async:** sync = no lost writes + consistent replicas, but latency + a slow replica stalls
  writes; async (the common default) = fast + available, but **replica lag** + possible write loss on
  failover. **Semi-sync (one sync replica)** is the practical compromise.
- **Replica lag** causes stale reads → "it didn't save" bugs. Fix with session guarantees:
  **read-your-writes** (route post-write reads to the leader), **monotonic reads** (pin user to one
  replica). Reserve replicas for staleness-tolerant reads.
- Replication ships the **WAL/log** (physical or **logical/row-based** — the latter feeds CDC,
  [Ch 30](ch30-cdc-and-outbox.md)).
- **Failover** must avoid **split-brain** (two leaders) via consensus + fencing — **don't hand-roll
  it** ([Ch 33](../07-distributed-theory/ch33-consensus-paxos-raft.md)).
- **Replication scales reads, NOT writes** — for write scaling you need **sharding**
  ([Ch 27](ch27-partitioning-and-sharding.md)).

### Quick card

```
why: read scaling · HA · DR · latency
topologies: SINGLE-LEADER (default, 1 writer, no conflicts) | MULTI-LEADER (multi-region writes, CONFLICTS) | LEADERLESS/quorum (max avail, eventual)
sync = no lost writes, slow + stalls if replica down | async = fast, LAG + lose writes on failover | semi-sync (1 sync replica) = sweet spot
replica LAG → stale reads → "it didn't save". fix: READ-YOUR-WRITES (read leader after write) · MONOTONIC READS (pin to one replica)
replicate via WAL/log (physical or LOGICAL/row → feeds CDC Ch30)
failover → beware SPLIT-BRAIN (2 leaders) → consensus + fencing, don't hand-roll (Ch33)
REPLICATION SCALES READS, NOT WRITES → write ceiling = shard (Ch27)
```

## 9. Further reading

- *Designing Data-Intensive Applications*, Kleppmann — Ch. 5 ("Replication") is the definitive
  treatment of all three topologies, sync/async, lag, and the session guarantees. Essential.
- PostgreSQL docs — streaming replication, synchronous_commit levels, and failover tooling (Patroni).
- The Dynamo paper (Amazon, 2007) — leaderless replication + quorums + read repair
  ([Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)).
- Jepsen analyses (Kyle Kingsbury) — real databases tested under partitions and failover; sobering and
  excellent ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- Next: [Ch 27 — Partitioning & Sharding](ch27-partitioning-and-sharding.md), the technique that finally
  scales **writes**.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 25 — Distributed Caching: Redis, Stampedes & Hot Keys](../05-caching/ch25-distributed-caching.md) | Next: [Ch 27 — Partitioning & Sharding](ch27-partitioning-and-sharding.md) | [Index](../../README.md)_
