---
type: chapter
chapter: 36
part: "VII - Distributed Systems Theory"
title: "Quorums, Anti-Entropy & CRDTs"
slug: quorums-and-crdts
status: done
difficulty: 5   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [cap-pacelc-consistency, time-clocks-ordering, replication]
---

# Chapter 36 - Quorums, Anti-Entropy & CRDTs

> **The one-line promise:** After this chapter you'll understand how leaderless (Dynamo-style) systems
> get tunable consistency **without** a leader — quorum reads/writes (R + W > N), how they repair
> divergence (read repair, Merkle-tree anti-entropy), and how **CRDTs** let replicas accept writes
> independently and *always* merge without conflicts — the math behind "available and eventually
> correct."

---

## 1. Why this matters

[Chapter 33](ch33-consensus-paxos-raft.md) gave you strong consistency through a *leader* and *majority
agreement* — correct, but it pays a coordination cost and stops serving without a quorum (CP). But a huge
class of systems — shopping carts, social feeds, collaborative documents, counters, presence, IoT — would
rather **stay available and fast even during partitions** and accept that replicas briefly disagree
([Ch 32](ch32-cap-pacelc-consistency.md)'s AP side). How do you build *that* correctly? Not with a leader
(a single point of coordination and failure), but **leaderless**: any replica accepts any read or write,
and the system uses **quorums** and **background repair** to converge.

This is the architecture Amazon's **Dynamo** paper made famous, powering Cassandra, DynamoDB, Riak, and
Voldemort. It answers two hard questions: (1) *without a leader, how do you get any consistency at all?* —
**quorums**, where reads and writes overlap enough nodes that a read sees a recent write; and (2) *when
replicas diverge anyway (a partition, a dropped message), how do they reconcile?* — **anti-entropy**
(read repair, hinted handoff, Merkle trees) and **conflict resolution**. The deepest and most elegant
answer to (2) is **CRDTs** (Conflict-free Replicated Data Types): data structures designed so that
concurrent updates on different replicas can **always** be merged automatically into the same correct
result — no coordination, no conflicts, no lost data. CRDTs are how Google Docs–style collaboration and
multiplayer state work. This difficulty-5 chapter completes Part VII's map of how to be consistent: with a
leader (consensus), with bounded clocks (TrueTime), or — here — **without** either.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **leaderless replication** and how it differs from single-leader ([Ch 26](../06-scaling-data/ch26-replication.md)).
- [ ] Use **quorums**: N, R, W, and the **R + W > N** rule for read-your-write consistency, and tune them.
- [ ] Describe **anti-entropy**: read repair, hinted handoff, and **Merkle-tree** synchronization.
- [ ] Explain **conflict resolution**: last-write-wins (and its data loss), version vectors, and app merge.
- [ ] Define **CRDTs** and the two families (state-based/CvRDT and op-based/CmRDT), with examples (counters, sets, registers).
- [ ] Choose between quorum-tuning and CRDTs for a given availability/consistency need.

## 3. Core concepts

- **Leaderless replication** — no designated leader; **any** replica accepts reads and writes; consistency
  comes from quorums + repair (Dynamo-style).
- **N, R, W** — **N** = number of replicas per key; **W** = replicas that must acknowledge a **write**;
  **R** = replicas a **read** must contact.
- **Quorum rule** — if **R + W > N**, the read and write sets **overlap** in ≥1 node, so a read is
  guaranteed to see at least one replica that has the latest write.
- **Anti-entropy** — background processes that detect and repair divergence between replicas (read repair,
  Merkle-tree sync).
- **Hinted handoff** — when a target replica is down, another node temporarily stores the write (a "hint")
  and forwards it when the target returns — keeps writes available during failures.
- **Read repair** — during a read, if replicas return different values, the coordinator writes the newest
  back to the stale replicas, healing them on the read path.
- **Merkle tree** — a tree of hashes that lets two replicas efficiently find *which* data differs by
  comparing hashes top-down, without shipping all the data.
- **Conflict resolution** — deciding the winner when replicas hold concurrent, divergent values
  (last-write-wins, version vectors + app merge, or CRDTs).
- **CRDT (Conflict-free Replicated Data Type)** — a data type whose **merge** operation is commutative,
  associative, and idempotent, so concurrent replicas **always converge** to the same correct value with no
  coordination.

## 4. Deep dive

### 4.1 Leaderless replication: any node, any operation

In single-leader replication ([Ch 26](../06-scaling-data/ch26-replication.md)) all writes funnel through
one leader. **Leaderless** drops the leader: a client (or a coordinator node) sends each write to **several
replicas** and each read to **several replicas**, in parallel. No leader means **no single point of
failure for writes**, **no failover** (nothing to promote), and **high availability** — even during a
partition, the reachable replicas keep serving (AP, [Ch 32](ch32-cap-pacelc-consistency.md)). The price:
replicas can disagree, so you need **quorums** to get consistency and **anti-entropy** to converge.

### 4.2 Quorums: R + W > N

The core trick. With **N** replicas per key, require **W** acks for a write and **R** responses for a read.
If you choose them so that **R + W > N**, the write set and read set are forced to **overlap in at least
one node** — and that node has the latest value, so the read sees it:

```
N = 3 replicas.   W = 2 (write waits for 2 acks).   R = 2 (read contacts 2).
R + W = 4 > N = 3  →  the 2 read nodes and 2 write nodes MUST share ≥1 node.

   write went to {A,B}.  read contacts {B,C} → B has the new value → read sees it. ✓
```

This gives **strong-ish consistency without a leader** — tunable by how you set R and W:

| Choice | Effect |
|--------|--------|
| **W = N, R = 1** | writes slow/less available (all must ack), reads fast; good for read-heavy |
| **W = 1, R = N** | writes fast/available, reads slow; good for write-heavy |
| **R = W = ⌈(N+1)/2⌉** (e.g. 2 of 3) | balanced quorum, R+W>N → consistent reads, tolerates 1 failure |
| **R + W ≤ N** | **no overlap guarantee → eventual consistency** (faster/more available, may read stale) |

So leaderless stores let you **dial consistency per operation** ([Ch 32](ch32-cap-pacelc-consistency.md)'s
spectrum, as a knob): Cassandra/DynamoDB expose exactly this (consistency levels ONE/QUORUM/ALL). **Caveats
that bite:** quorums give overlap, but **not linearizability** in the strict sense — concurrent writes, a
write that reached only some replicas before a read, clock-based ordering ([Ch 34](ch34-time-clocks-ordering.md)),
and sloppy quorums (hinted handoff counting toward W) all create edge cases where "R+W>N" still returns
stale or conflicting data. Quorums are *strong-ish*, not a substitute for consensus when you need true
linearizability.

### 4.3 Anti-entropy: converging the divergence

Quorums make a *read* likely-fresh, but replicas still drift (a write missed a node during a partition,
hinted handoff, etc.). **Anti-entropy** mechanisms heal divergence in the background and on the read path:

- **Read repair (on the read path):** when a read contacts R replicas and they disagree, the coordinator
  detects the stale ones and **writes the newest value back** to them — divergence is fixed opportunistically
  whenever data is read. Hot data self-heals; cold data needs the next mechanism.
- **Hinted handoff (during writes):** if a target replica is down, another node stores the write as a
  **hint** and replays it to the target when it recovers — keeping writes available and ensuring the missed
  replica eventually catches up.
- **Merkle-tree anti-entropy (background full sync):** to reconcile *all* data (including cold data never
  read), two replicas compare **Merkle trees** — trees of hashes where each node hashes its children. They
  compare root hashes; if equal, they're in sync (done — no data shipped). If different, they recurse only
  into the subtrees that differ, pinpointing the *exact* diverged keys with **logarithmic** comparison
  instead of scanning everything. This makes periodic full repair affordable at scale (Cassandra's
  `repair`, Dynamo's anti-entropy).

```
Merkle compare:  root hashes differ → descend → left subtree equal (skip), right differs → descend → found the 3 keys that differ. Ship only those.
```

### 4.4 Conflict resolution: who wins when replicas diverge?

When two clients write the *same key* on *different* replicas concurrently (no overlap saw both), you have
**conflicting versions**. The system must resolve them:

- **Last-Write-Wins (LWW):** keep the version with the highest timestamp. **Simple but lossy** — and,
  per [Ch 34](ch34-time-clocks-ordering.md), **clock skew makes it silently discard the actually-newer
  write**. LWW is fine *only* where losing a concurrent write is acceptable (e.g. a cache, ephemeral state)
  — **never for data you can't lose**.
- **Version vectors (detect, don't guess):** attach a version vector ([Ch 34](ch34-time-clocks-ordering.md))
  so the system can tell whether one version *causally* supersedes the other (keep the newer) or they're
  **concurrent** (a real conflict). For concurrent conflicts it either keeps **both** (siblings, returned to
  the app to merge — Dynamo/Riak) or applies a rule. This *preserves data* but pushes merge logic to the
  application.
- **Application merge:** the app reconciles concurrent versions with domain logic (the classic Dynamo
  example: **merge two shopping carts by union**, so no added item is lost — which is why a deleted item can
  "resurrect," a known Dynamo quirk).
- **CRDTs (resolve automatically and correctly):** structure the data so concurrent writes *always* merge to
  the same correct result with no app logic and no loss — §4.5. The most elegant answer.

### 4.5 CRDTs: data structures that can't conflict

A **Conflict-free Replicated Data Type** is the deepest idea here. The trick: design the data type's
**merge** operation to be **commutative** (order doesn't matter), **associative** (grouping doesn't
matter), and **idempotent** (applying twice = once). If merge has those properties, then **no matter what
order replicas see updates, or how many times, they all converge to the same value** — so replicas can
accept writes **independently, during partitions, with zero coordination**, and reconcile automatically
when they reconnect. Concurrent updates don't conflict *by construction*. Two families:

- **State-based (CvRDT):** replicas exchange their full **state** and **merge** (e.g. take the
  element-wise max). Merge must form a *semilattice* (commutative/associative/idempotent). Robust to lost/
  duplicated/reordered messages (idempotent merge), but shipping full state is heavier.
- **Operation-based (CmRDT):** replicas broadcast **operations** that must be commutative; needs
  reliable, exactly-once-ish delivery but ships less.

Canonical CRDTs:
- **G-Counter (grow-only counter):** each replica keeps its own per-replica count; merge = take the max of
  each replica's entry; total = sum. Concurrent increments on different replicas all survive (no lost
  increments — the fix for the **hot-counter** problem of [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)/[Ch 25](../05-caching/ch25-distributed-caching.md)).
  **PN-Counter** adds decrements (two G-Counters: increments and decrements).
- **G-Set / OR-Set:** grow-only set; **OR-Set (Observed-Remove Set)** supports add *and* remove correctly by
  tagging each add with a unique id, so concurrent add/remove resolve deterministically.
- **LWW-Register / MV-Register:** a single value with last-write-wins (timestamped) or multi-value
  (keep concurrent values) semantics.
- **Sequence/text CRDTs (RGA, Logoot, YATA):** ordered sequences for **collaborative text editing** — the
  magic behind Google Docs / Figma–style real-time multi-user editing, where everyone types at once and it
  always converges to a consistent document with no central lock.

```
G-Counter on 3 replicas [A,B,C], each increments locally:
  A: [3,0,0]   B: [0,5,0]   C: [0,0,2]
  merge (elementwise max) → [3,5,2]  →  total = 10.  No coordination, no lost increments, converges.
```

The catch: **not all data is naturally a CRDT.** CRDTs encode *specific* merge semantics (union, max,
add-wins). For data where "the correct merge" requires a business decision (two people edited the same
field to different values — which is right?), a CRDT can converge to *a* value but maybe not the *intended*
one, so you still sometimes need app logic or user resolution. CRDTs shine for **counters, sets, flags,
presence, and collaborative documents**; they're not a universal replacement for consensus where you need a
single agreed decision (a unique username, a leader — use [Ch 33](ch33-consensus-paxos-raft.md) for those).

### 4.6 The three paths to consistency (Part VII, unified)

Stepping back, Part VII has given you **three ways** to be consistent across machines — pick by need:

| Path | How | Consistency | Cost | Use for |
|------|-----|-------------|------|---------|
| **Consensus** ([Ch 33](ch33-consensus-paxos-raft.md)) | leader + majority agree on a log | **linearizable** (strong) | majority round-trip; CP (halts w/o quorum) | locks, leader election, metadata, money |
| **Bounded clocks** ([Ch 34](ch34-time-clocks-ordering.md)) | TrueTime + commit-wait | **externally consistent** (strong, global) | a few ms commit-wait + special hardware | global strongly-consistent DB (Spanner) |
| **Quorums + CRDTs** (this ch.) | leaderless, R+W>N, anti-entropy, conflict-free merge | **tunable → eventual** (AP) | conflict handling; possible staleness | carts, feeds, counters, collab, presence |

There's no universally best path — there's the right path **per dataset** ([Ch 32](ch32-cap-pacelc-consistency.md)):
consensus where you need one agreed truth, quorums/CRDTs where availability and partition-tolerance matter
more than immediate agreement.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One node → trivially consistent; no quorums/CRDTs needed. Single-leader DB if you add a replica. | High-availability/partition-tolerance needs (or multi-writer/offline) appear → leaderless/CRDT territory. |
| 🟡 **Growth** | 100s–1,000s req/s | Mostly single-leader. Where you adopt an AP store (Cassandra/Dynamo) for feeds/counters, **set R/W consciously** (QUORUM for consistent-ish, ONE for fast); avoid LWW for data you can't lose. | Quorum edge cases; concurrent-write conflicts; clock-skew LWW data loss; hot counters. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Tune quorums per operation; rely on **read repair + hinted handoff + Merkle anti-entropy**; use **version vectors / app merge** or **CRDT counters/sets** for conflict-free state (hot counters, presence). | Merge correctness; anti-entropy load; collaborative/offline features needing sequence CRDTs; multi-region conflicts. |
| 🔴 **Hyperscale** | global, millions QPS | Leaderless AP stores at huge scale (Dynamo/Cassandra) with tuned quorums + continuous anti-entropy; CRDTs for global counters/collab/presence (chat, multiplayer, docs); consensus reserved for the small strong-consistency core. | Conflict resolution at global scale; CRDT metadata growth; balancing AP availability vs occasional anomalies. |

## 6. Trade-offs & decision guide

- **Leaderless (AP) vs single-leader/consensus (CP).** Leaderless = no SPOF, no failover, high availability,
  tunable consistency — but no true linearizability, and you handle conflicts. Consensus = strong/
  linearizable, but coordination cost and halts without quorum. Choose by whether availability-during-
  partition or strong agreement matters more for *this* data.
- **Quorum tuning: R vs W.** R+W>N gives overlap (consistent-ish reads); shifting R/W trades read vs write
  latency/availability (W=N,R=1 = read-optimized; W=1,R=N = write-optimized). R+W≤N = faster but eventual.
  Tune per workload; know quorums aren't full linearizability.
- **Conflict resolution: LWW vs version vectors vs CRDT.** LWW is simplest and **loses data under clock
  skew/concurrency** (only for loss-tolerant data); version vectors **detect** conflicts and preserve data
  (but need app merge); **CRDTs** merge automatically and correctly (but only for data with CRDT-shaped
  semantics). Prefer CRDTs/version-vectors over LWW for anything important.
- **CRDTs: automatic merge vs limited semantics.** CRDTs give coordination-free, conflict-free convergence
  — incredible for counters/sets/collab — but encode *specific* merge rules; data needing a *business*
  decision on merge may converge to an unintended value. Not a universal substitute for consensus.
- **Anti-entropy cost.** Read repair is cheap (on reads) but only heals read data; Merkle anti-entropy heals
  everything but consumes background I/O/CPU. Budget for repair; under-repairing leaves cold data diverged.

**Decision guide:**
1. Need one **agreed** truth (unique name, lock, leader, money)? → **consensus/strong**
   ([Ch 33](ch33-consensus-paxos-raft.md)), not quorums/CRDTs.
2. Need high availability + partition tolerance, tolerate eventual consistency (feeds, carts, sessions)? →
   **leaderless + quorums (R+W>N)** + anti-entropy.
3. Concurrent writes to the same data? → **version vectors + app merge** or **CRDTs** — **avoid LWW** for
   data you can't lose.
4. Counters/sets/flags/presence/collaborative docs that must merge without coordination? → **CRDTs**
   (G/PN-Counter, OR-Set, sequence CRDTs).
5. Per dataset, pick among **consensus / bounded-clocks / quorums+CRDTs** by its real consistency need.

## 7. Failure modes & war stories

- **LWW silently lost a write (clock skew).** A leaderless store resolved concurrent writes by highest
  timestamp; a skewed clock ([Ch 34](ch34-time-clocks-ordering.md)) made the **older** write "win," and a
  user's newer update vanished with no error. Version vectors (detect + keep both) or a CRDT would have
  preserved it. The defining hazard of physical-clock LWW.
- **R + W ≤ N stale reads.** A team set R=1, W=1 on N=3 "for speed," not realizing R+W=2 ≤ 3 gives **no
  overlap guarantee** — reads frequently returned stale data and they couldn't explain "saved but not
  showing." Setting R=W=2 (QUORUM) restored read-your-write-ish consistency.
- **The resurrecting shopping-cart item.** A Dynamo-style store merged concurrent cart versions by **union**
  to avoid losing adds; the side effect was that a **deleted** item could reappear (a delete on one replica
  lost to an add-union from another). The OR-Set CRDT (tracks removes correctly) or app logic was needed —
  the famous Dynamo cart anomaly.
- **Hot counter lost increments.** A like-counter stored as a single value took concurrent increments on
  different replicas; last-write-wins overwrote rather than summed, so likes were **undercounted**. A
  **G/PN-Counter CRDT** (per-replica counts, merge by max, sum to total) made every increment survive
  ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../05-caching/ch25-distributed-caching.md)).
- **No anti-entropy → permanent divergence.** A cluster relied only on read repair; cold data that was
  written during a partition and never read again stayed diverged across replicas indefinitely. Scheduled
  **Merkle-tree repair** reconciled it; under-running repair is a silent correctness leak.
- **CRDT used where a decision was needed.** A team modeled a single editable field (e.g. an order's
  shipping address) as a LWW/MV CRDT; concurrent edits converged to *a* value, but not the *correct* one,
  and the wrong address shipped. Some merges need a human/business decision — CRDTs converge, they don't
  *decide intent*.
- **Quorum mistaken for linearizability.** A team assumed R+W>N gave strict linearizability and built a
  lock on it; subtle concurrent-write/sloppy-quorum edge cases produced two "lock holders." Locks need
  **consensus** ([Ch 33](ch33-consensus-paxos-raft.md)), not quorums.

## 8. Summary & cheat sheet

- **Leaderless (Dynamo-style) replication**: any replica accepts any read/write → **no SPOF/failover, high
  availability** (AP) — at the cost of replica divergence you must handle with quorums + repair.
- **Quorums — R + W > N** forces the read and write sets to **overlap**, so a read sees the latest write.
  **Tunable** consistency: W=N/R=1 (read-optimized), W=1/R=N (write-optimized), R=W=⌈(N+1)/2⌉ (balanced,
  tolerates 1 of 3); **R+W≤N = eventual**. Quorums are **strong-*ish***, **not** linearizable (use consensus
  for that).
- **Anti-entropy** converges divergence: **read repair** (fix stale replicas on reads), **hinted handoff**
  (store writes for down replicas), **Merkle-tree** sync (compare hash trees to find diffs logarithmically
  and repair cold data).
- **Conflict resolution:** **LWW** (simple, **loses data under clock skew/concurrency** — only for
  loss-tolerant data); **version vectors** (detect causal vs concurrent, preserve data, app merges);
  **CRDTs** (merge automatically + correctly).
- **CRDTs** = data types whose **merge is commutative + associative + idempotent**, so concurrent replicas
  **always converge with zero coordination** — **G/PN-Counters** (no lost increments → hot counters),
  **OR-Sets** (correct add/remove), **sequence CRDTs** (collaborative text: Docs/Figma). Limited to
  CRDT-shaped semantics; not a substitute for consensus when a single *decision* is required.
- **Three paths to consistency** (pick per dataset): **consensus** (linearizable, [Ch 33](ch33-consensus-paxos-raft.md)),
  **bounded clocks** (TrueTime, [Ch 34](ch34-time-clocks-ordering.md)), **quorums+CRDTs** (tunable→eventual,
  this chapter).

### Quick card

```
LEADERLESS (Dynamo): any replica reads/writes → no SPOF/failover, AP. consistency via quorums + repair.
QUORUM: N replicas, W write-acks, R read-responses. R + W > N → read & write sets OVERLAP → read sees latest.
  W=N,R=1 read-optimized · W=1,R=N write-optimized · R=W=2 of 3 balanced (tolerate 1) · R+W≤N = EVENTUAL. quorum = strong-ISH, NOT linearizable.
ANTI-ENTROPY: read repair (heal on reads) · hinted handoff (store for down node) · MERKLE TREE (compare hashes top-down → find diffs in log time → repair cold data).
CONFLICTS: LWW (simple, LOSES data under clock skew — loss-tolerant only) · version vectors (detect causal vs concurrent, keep data) · CRDT (auto-merge correctly).
CRDT = merge commutative+associative+idempotent → replicas ALWAYS converge, zero coordination. G/PN-Counter (hot counters), OR-Set (add/remove), sequence CRDT (collab docs). not for "needs a decision".
3 paths to consistency: CONSENSUS (linearizable) · BOUNDED CLOCKS (TrueTime) · QUORUMS+CRDTs (tunable→eventual). pick per dataset.
```

## 9. Further reading

- DeCandia et al., *"Dynamo: Amazon's Highly Available Key-value Store"* (2007) — the foundational paper:
  quorums, hinted handoff, Merkle anti-entropy, version vectors, the shopping-cart merge. Read it.
- Shapiro et al., *"Conflict-free Replicated Data Types (CRDTs)"* (2011) and *"A comprehensive study of
  CRDTs"* — the definitive CRDT references.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 5 (leaderless replication, quorums, read repair)
  and Ch. 9; the best textbook treatment.
- Marc Shapiro / Martin Kleppmann talks on CRDTs and **Automerge/Yjs** (production CRDT libraries powering
  collaborative apps) — CRDTs in practice.
- Cassandra/Riak/DynamoDB docs — tunable consistency, repair, and conflict handling in real systems.
- Next: Part VIII ([Ch 37 — Message Queues & Brokers](../08-async-event-driven/ch37-message-queues-and-brokers.md)) —
  the asynchronous, event-driven systems that lean on this theory.

---
_Part: VII - Distributed Systems Theory | Prev: [Ch 35 — Distributed Transactions: 2PC, Sagas, TCC](ch35-distributed-transactions.md) | Next: [Ch 37 — Message Queues & Brokers](../08-async-event-driven/ch37-message-queues-and-brokers.md) | [Index](../../README.md)_
