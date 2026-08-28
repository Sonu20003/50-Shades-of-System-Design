---
type: chapter
chapter: 33
part: "VII - Distributed Systems Theory"
title: "Consensus: Paxos, Raft & Leader Election"
slug: consensus-paxos-raft
status: done
difficulty: 5   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [cap-pacelc-consistency, replication]
---

# Chapter 33 - Consensus: Paxos, Raft & Leader Election

> **The one-line promise:** After this chapter you'll understand the hardest problem in distributed
> systems — getting unreliable machines to *agree* on a value despite crashes and network failures — how
> **Raft** solves it with a replicated log and majority quorums, why **leader election** and a
> **majority** are the heart of it, and where consensus shows up in systems you already use.

---

## 1. Why this matters

[Chapter 32](ch32-cap-pacelc-consistency.md) told you strong consistency requires *coordination*. This
chapter is about the coordination itself, and it is the **deepest problem in the field**: how do a group
of machines — any of which can crash at any moment, connected by a network that can drop, delay, reorder,
or duplicate messages — **agree on a single value** and never disagree? This is the **consensus problem**,
and almost every strongly-consistent guarantee you rely on is built on it. When a single-leader database
fails over without split-brain ([Ch 26](../06-scaling-data/ch26-replication.md)), that's consensus.
When Kubernetes stores cluster state in etcd, when Kafka elects a partition leader, when a distributed
lock guarantees only one holder, when a config service hands out a single source of truth — that's
consensus underneath ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md),
[Ch 36](ch36-quorums-and-crdts.md), [Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)).

It matters because the naïve approaches all fail in ways that corrupt data. "Just let one node decide" →
what if it crashes? "Let them vote" → what if the network splits the vote? "Use a timestamp" → clocks lie
([Ch 34](ch34-time-clocks-ordering.md)). Consensus is hard enough that the foundational algorithm
(**Paxos**) is famously difficult to understand, which is *why* **Raft** was designed — explicitly for
understandability — and became the default. This is the one difficulty-5 chapter you most need to
internalize, because the single idea at its core — **a majority must agree** — is the load-bearing
mechanism behind essentially all strong consistency. Take it slowly.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] State the **consensus problem** and why it's hard (crashes + asynchronous, unreliable networks).
- [ ] Explain why a **majority (quorum)** is the key to safety, and why you need an **odd number** of nodes.
- [ ] Walk through **Raft**: leader election, log replication, and safety, with terms and heartbeats.
- [ ] Explain why consensus needs **2f+1** nodes to tolerate **f** failures, and what happens at quorum loss.
- [ ] Relate consensus to **FLP impossibility** and why real systems use timeouts/randomization.
- [ ] Name where consensus is used (etcd, ZooKeeper, Spanner, Kafka, distributed locks) and when *not* to roll your own.

## 3. Core concepts

- **Consensus** — getting a group of nodes to **agree on a single value** (or a sequence of values) such
  that they never disagree, even with failures. Must satisfy: **agreement** (all decide the same),
  **validity** (the value was proposed), **termination** (they eventually decide).
- **Replicated state machine** — the canonical use: all nodes apply the **same operations in the same
  order** (a replicated **log**), so they end in the same state. Consensus orders the log.
- **Quorum / majority** — a subset of nodes large enough that any two quorums **overlap** (for a
  majority, ⌊N/2⌋+1). Overlap is what prevents two conflicting decisions.
- **Leader (Raft)** — the single node that, for a given **term**, accepts client requests and replicates
  log entries; elected by majority.
- **Term** — a logical clock in Raft: a monotonically increasing number identifying each leadership
  period; used to detect stale leaders.
- **Paxos / Multi-Paxos** — Lamport's foundational (and famously opaque) consensus algorithm; Multi-Paxos
  runs it repeatedly for a log.
- **Raft** — a consensus algorithm designed for understandability; same guarantees as Multi-Paxos,
  structured around leader election + log replication.
- **FLP impossibility** — in a fully asynchronous network, no deterministic consensus can guarantee
  termination if even one node may fail; real systems sidestep it with timeouts/randomization.

## 4. Deep dive

### 4.1 Why consensus is hard

Imagine three generals who must agree to attack at the same time, communicating only by messengers who
may be captured (lost messages), and any general may fall ill (crash). They must reach **agreement** even
though no one can tell the difference between "the other general is slow" and "the other general is dead"
— the fundamental ambiguity of distributed systems. That's consensus, and the obstacles are:
- **Crashes:** any node can stop at any time, including mid-operation.
- **Asynchronous network:** messages can be delayed arbitrarily, lost, reordered, duplicated — and you
  **can't distinguish a crashed node from a slow one** (no timeout is provably "long enough").
- **No shared clock:** you can't order events by wall-clock time ([Ch 34](ch34-time-clocks-ordering.md)).

The naïve fixes all break: a single decider is a SPOF; unanimous voting blocks if any node is down;
timestamps require synchronized clocks that don't exist. **FLP impossibility** (Fischer, Lynch,
Paterson, 1985) proves it's formally impossible to *guarantee* consensus in a fully asynchronous system
with even one possible failure. Real systems escape this not by violating the theorem but by **assuming
partial synchrony** (using timeouts to *suspect* failures) and **randomization** — they're correct
always (**safety**) and terminate *almost* always in practice (**liveness**), which is good enough.

### 4.2 The key idea: majority quorums

The insight that makes consensus possible is the **majority**. If every decision requires agreement from
a **majority** (⌊N/2⌋+1) of nodes, then **any two majorities must share at least one node** — and that
overlapping node remembers the previous decision, preventing two conflicting ones.

```
5 nodes, majority = 3.   Any two groups of 3 of 5 MUST overlap in ≥1 node:
   {A,B,C} and {C,D,E} share C → C blocks a conflicting decision.
   You can NEVER form two disjoint majorities → no two conflicting decisions.
```

Consequences that fall out of "majority":
- **Tolerates f failures with 2f+1 nodes.** To keep a majority alive after f failures, you need 2f+1
  total: 3 nodes tolerate 1 failure, 5 tolerate 2, 7 tolerate 3. (More nodes = more fault tolerance but
  *slower* — every decision waits for a majority, so larger clusters have higher latency. 3 or 5 is
  typical.)
- **Use an odd number.** 3 vs 4: both tolerate only 1 failure (a majority of 4 is 3, so you can lose only
  1), but 4 costs more and is *more* likely to have a failure — odd numbers are strictly better. Always
  3, 5, or 7.
- **Quorum loss = unavailability, not corruption.** If a majority can't be reached (≥f+1 nodes down or
  partitioned away), the system **stops accepting writes** rather than risk disagreement — this is CP
  behavior ([Ch 32](ch32-cap-pacelc-consistency.md)): consensus systems choose consistency over
  availability during a partition.

### 4.3 Raft: consensus you can actually understand

Paxos is correct but notoriously hard to grasp and to implement right. **Raft** (Ongaro & Ousterhout,
2014) was designed to give the *same* guarantees while being **understandable**, and it won — etcd,
Consul, CockroachDB, TiKV, and many others use it. Raft decomposes consensus into three subproblems:

**(1) Leader election.** Raft elects **one leader** per **term** (a numbered period). Nodes are
*follower*, *candidate*, or *leader*:
```
follower (waiting) ──election timeout (no heartbeat)──► candidate (requests votes)
candidate ──gets majority of votes──► leader
leader ──sends heartbeats; discovers higher term──► steps down to follower
```
- The leader sends periodic **heartbeats**; if a follower hears none within a randomized **election
  timeout**, it becomes a candidate, increments the term, and requests votes.
- A candidate that gets a **majority** of votes becomes leader. Each node votes **once per term**, so two
  candidates can't both win (majority overlap again).
- **Randomized timeouts** prevent split votes from repeating forever (this is the randomization that
  sidesteps FLP) — if nobody wins, they retry with new random timeouts and one soon gets ahead.

**(2) Log replication.** The leader takes client commands, appends them to its **log**, and replicates
each entry to followers. An entry is **committed** once a **majority** have stored it — then the leader
applies it to its state machine and tells followers to do the same. Because all nodes apply the **same
log in the same order**, they reach the **same state** — a *replicated state machine* (§3). This is the
WAL idea ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) made distributed and agreed-upon.

```mermaid
flowchart LR
    C[Client] -->|command| L[Leader]
    L -->|append + replicate| F1[Follower]
    L -->|append + replicate| F2[Follower]
    F1 -->|ack| L
    F2 -->|ack| L
    L -->|majority acked → COMMIT, apply| SM[state machine]
```

**(3) Safety.** Rules guarantee correctness despite crashes mid-operation: a candidate can only win if
its log is at least as up-to-date as the majority (so committed entries are never lost); entries are
committed by term + index; a new leader reconciles followers' logs to match its own. **Terms** act as a
logical clock to detect and reject stale leaders (a leader from an old term whose messages arrive late is
ignored because its term is lower). These rules are what make split-brain *impossible*: a stale leader
can't get a majority to accept its writes because the majority has moved to a higher term.

### 4.4 What consensus buys you (and the cost)

Once you can agree on an ordered log, you get the crown jewels of strong consistency:
- **Linearizable replicated state** ([Ch 32](ch32-cap-pacelc-consistency.md)): the cluster behaves like a
  single, always-consistent machine that survives minority failures.
- **Safe leader election / failover:** exactly one leader, no split-brain
  ([Ch 26](../06-scaling-data/ch26-replication.md)) — the problem that motivated this whole chapter.
- **Distributed locks & coordination:** only one holder, agreed by majority (etcd/ZooKeeper locks).
- **Atomic config / metadata:** one true value everyone agrees on (service discovery, leader leases,
  feature flags — [Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)).

The cost (PACELC's bill, [Ch 32](ch32-cap-pacelc-consistency.md)): **every committed operation waits for
a majority round-trip**, so consensus is *slower* than a single node and slower the larger/more-distant
the cluster. It also stops entirely without a quorum (CP). That's why you use consensus for the
**small, critical, low-volume** state that must be perfectly consistent (metadata, leadership, locks,
config) — not for your high-throughput data path. The data path is replicated *under* a consensus-elected
leader, or kept eventually consistent ([Ch 36](ch36-quorums-and-crdts.md)).

### 4.5 Where it lives — and why you shouldn't roll your own

Consensus is so foundational it's usually a *component you depend on*, not code you write:
- **Coordination services:** **etcd** (Raft) and **ZooKeeper** (ZAB, a Paxos-like protocol) — the
  backbone for Kubernetes, service discovery, distributed locks, leader election, config.
- **Databases:** **Spanner** (Paxos per shard + TrueTime, [Ch 34](ch34-time-clocks-ordering.md)),
  **CockroachDB/TiKV/YugabyteDB** (Raft per range), **MongoDB** (Raft-like election).
- **Streaming:** **Kafka** (controller/partition-leader election; modern Kafka uses **KRaft**, a Raft
  implementation, replacing ZooKeeper).

> **Don't implement consensus yourself.** It is one of the easiest things to get subtly, catastrophically
> wrong — the failure modes (lost committed writes, split-brain, two leaders) corrupt data silently and
> are nearly impossible to reproduce. Use etcd/ZooKeeper/Consul or a database that embeds Raft/Paxos.
> "We wrote our own leader election with a database lock and a timeout" is a war story waiting to happen
> ([Ch 26](../06-scaling-data/ch26-replication.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One node → no consensus needed (nothing to agree with). Don't introduce it. | Adding a second node for HA needs *safe* failover → naïve "promote a replica" risks split-brain. |
| 🟡 **Growth** | 100s–1,000s req/s | Get consensus from **managed components**: a DB with built-in failover (consensus-backed), or etcd/ZooKeeper for leader election/locks/config. **Never hand-roll it.** | Quorum sizing; the latency cost of coordination on the critical path; cross-AZ consensus. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Consensus clusters (etcd/ZK, or Raft-per-shard DBs like CockroachDB) for metadata/leadership across AZs; keep consensus on **small critical state**, replicate/eventual-ize the bulk data path. | Cross-region consensus latency (majority must span regions); quorum loss = unavailability; metadata cluster as a tier-0 dependency. |
| 🔴 **Hyperscale** | global, millions QPS | Consensus per shard/range (Spanner Paxos groups, CockroachDB Raft ranges) so coordination scope is *local*; clocks (TrueTime, [Ch 34](ch34-time-clocks-ordering.md)) reduce coordination; global metadata via dedicated consensus tiers. | The physics of cross-continent majorities; balancing consistency scope vs latency; consensus group placement. |

## 6. Trade-offs & decision guide

- **Strong agreement vs latency/availability.** Consensus gives linearizable, split-brain-free agreement
  — but every decision waits for a **majority round-trip** (slower than one node) and **halts without a
  quorum** (CP). Use it for critical state, not the hot data path.
- **Cluster size: fault tolerance vs speed.** 2f+1 nodes tolerate f failures, but more nodes = slower
  (bigger majority to wait for) and don't add throughput. **3 or 5** is the sweet spot; always **odd**.
- **Scope of consensus: global vs per-shard.** One global consensus group is simple but a bottleneck and
  high-latency; **consensus per shard/range** (Spanner/CockroachDB) keeps coordination *local* and scales
  — at the cost of cross-shard complexity ([Ch 35](ch35-distributed-transactions.md)).
- **Raft vs Paxos.** Same guarantees; Raft is **understandable** and the modern default for new systems;
  Paxos/Multi-Paxos/ZAB power older battle-tested systems (Chubby, ZooKeeper, Spanner). Prefer Raft for
  new builds; both are fine if proven.
- **Roll-your-own vs use a component.** Implementing consensus is a near-guaranteed way to introduce
  silent data corruption. **Always** use etcd/ZooKeeper/Consul or a DB that embeds it. The only valid
  reason to implement Raft is that you're building exactly that kind of system on purpose.

**Decision guide:**
1. Need exactly-one-leader / no split-brain failover, a distributed lock, or one-true-config? → **use a
   consensus component** (etcd/ZooKeeper/Consul) or a consensus-backed DB. Don't hand-roll.
2. Sizing the cluster? → **3 (tolerate 1)** or **5 (tolerate 2)**, always **odd**; bigger only for more
   fault tolerance, accepting higher latency.
3. High-throughput data needing strong consistency? → consensus **per shard** (Raft/Paxos groups), not one
   global group; or keep the bulk path eventually consistent ([Ch 36](ch36-quorums-and-crdts.md)).
4. Cross-region? → know the **majority must span regions** → cross-continent commit latency; consider
   clocks ([Ch 34](ch34-time-clocks-ordering.md)) and locality.

## 7. Failure modes & war stories

- **Hand-rolled leader election → split-brain.** A team built failover with a database row "lock" and a
  timeout instead of real consensus; a GC pause made the leader *look* dead, a second leader was elected,
  and for a window **two leaders** accepted conflicting writes — exactly the split-brain
  ([Ch 26](../06-scaling-data/ch26-replication.md)) consensus prevents. The fix was etcd-based election.
  "We'll just use a timeout" is the canonical consensus footgun.
- **Even number of nodes.** A cluster ran **4** nodes thinking it tolerated 2 failures; a majority of 4 is
  3, so it tolerated only **1** — and a network split into 2+2 left *neither* side with a majority, so the
  whole cluster went read-only. Odd numbers (3/5) avoid both the false economy and the even-split deadlock.
- **Quorum loss froze the system.** Two of three etcd nodes went down (or were partitioned away); with no
  majority, the cluster correctly **refused writes** (CP) — and everything depending on it (Kubernetes
  control plane, leader leases) stalled. Correct behavior, but a reminder that **consensus availability
  caps your system's availability** ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)) — spread
  nodes across failure domains and keep the cluster healthy.
- **Cross-region majority latency.** A consensus group spanning three continents made every commit wait
  for a cross-ocean round-trip; write latency was hundreds of ms because **a majority had to span the
  distance**. Placing consensus groups *within* a region (and sharding by locality) fixed it — coordination
  cost is the speed of light ([Ch 4](../01-foundations/ch04-life-of-a-request.md)).
- **Consensus on the hot path.** A team routed *every* high-volume write through a single global consensus
  group "for consistency"; throughput collapsed because every write paid a majority round-trip and the one
  leader was a bottleneck. Consensus is for **small critical state**; shard it or keep bulk data eventually
  consistent.
- **Treating consensus latency as a bug.** A team kept "optimizing" their etcd writes, not realizing the
  majority round-trip is inherent — consensus is *correct* slowness, not a misconfiguration. They moved
  high-volume data *off* consensus instead.

## 8. Summary & cheat sheet

- **Consensus** = unreliable machines **agreeing on a single value / an ordered log** despite crashes and
  an asynchronous network — the deepest problem in distributed systems, and the basis of nearly all strong
  consistency.
- It's hard because you **can't distinguish a crashed node from a slow one**; **FLP** proves you can't
  *guarantee* termination in a fully async system — real systems use **timeouts + randomization** (safe
  always, terminate in practice).
- The key idea is the **majority quorum**: any two majorities **overlap**, so no two conflicting decisions.
  → **2f+1 nodes tolerate f failures**; use an **odd** number (3/5/7); **quorum loss = unavailability**
  (CP), not corruption.
- **Raft** (the understandable, modern default) = **leader election** (one leader per **term**, elected by
  majority, randomized timeouts) + **log replication** (entry committed when a **majority** store it,
  applied in order → **replicated state machine**) + **safety** rules that make split-brain impossible.
  Same guarantees as **Paxos/Multi-Paxos/ZAB**.
- Consensus buys **linearizable replicated state, safe failover, distributed locks, atomic config** — at
  the cost of a **majority round-trip per decision** (slower; halts without quorum). Use it for **small,
  critical state**; shard it per-range or keep the bulk path eventual.
- **Lives in** etcd/ZooKeeper/Consul, Spanner/CockroachDB/TiKV (Raft/Paxos per shard), Kafka (KRaft).
  **Never roll your own** — it silently corrupts data.

### Quick card

```
consensus = agree on ONE value / ordered log despite crashes + async network. basis of strong consistency.
hard: can't tell CRASHED from SLOW. FLP: no guaranteed termination in async → real systems use timeouts + randomization (safe always, live in practice).
MAJORITY quorum: any two majorities OVERLAP → no conflicting decisions. 2f+1 nodes tolerate f. use ODD (3/5/7). quorum loss = UNAVAILABLE (CP), not corrupt.
RAFT = (1) leader election: 1 leader/TERM, majority votes, randomized timeouts (2) log replication: entry COMMITTED when majority store → replicated state machine (3) safety rules → no split-brain. = Paxos guarantees, understandable.
cost = majority ROUND-TRIP per decision (slow; halts w/o quorum). use for SMALL CRITICAL state (metadata/leader/locks/config), not hot path. shard per-range.
lives in: etcd/ZooKeeper/Consul · Spanner/CockroachDB/TiKV · Kafka KRaft. NEVER roll your own.
```

## 9. Further reading

- Ongaro & Ousterhout, *"In Search of an Understandable Consensus Algorithm (Raft)"* (2014) — the Raft
  paper; pair it with the superb interactive visualization at **thesecretlivesofdata.com/raft** and
  **raft.github.io**. Start here.
- Lamport, *"Paxos Made Simple"* (2001) — the (still hard) classic; and *"The Part-Time Parliament"* (the
  original).
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 9 ties consensus to linearizability and the
  CAP/PACELC of [Ch 32](ch32-cap-pacelc-consistency.md).
- Fischer, Lynch & Paterson, *"Impossibility of Distributed Consensus with One Faulty Process"* (1985) —
  the FLP result.
- etcd / ZooKeeper / Kafka KRaft docs — consensus as a production component.
- Next: [Ch 34 — Time, Clocks & Ordering](ch34-time-clocks-ordering.md), the ordering problem that
  consensus (and everything else) wrestles with — including how Spanner uses *clocks* to cut coordination.

---
_Part: VII - Distributed Systems Theory | Prev: [Ch 32 — CAP, PACELC & the Consistency Spectrum](ch32-cap-pacelc-consistency.md) | Next: [Ch 34 — Time, Clocks & Ordering](ch34-time-clocks-ordering.md) | [Index](../../README.md)_
