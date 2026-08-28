---
type: chapter
chapter: 32
part: "VII - Distributed Systems Theory"
title: "CAP, PACELC & the Consistency Spectrum"
slug: cap-pacelc-consistency
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [replication, requirements-and-slos]
---

# Chapter 32 - CAP, PACELC & the Consistency Spectrum

> **The one-line promise:** After this chapter you'll understand what CAP *actually* says (and the
> three things everyone gets wrong about it), why PACELC is the better framing, and how to place a
> system on the consistency spectrum from linearizable to eventual — so you can choose the right
> guarantee for each piece of data instead of arguing about "CP vs AP."

---

## 1. Why this matters

The instant your data lives on more than one machine — a replica ([Ch 26](../06-scaling-data/ch26-replication.md)),
a shard ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)), a cache
([Ch 24](../05-caching/ch24-cache-strategies.md)) — you confront the central, inescapable tension of
distributed systems: *when the network between your machines fails (and it will), do you keep serving
requests with possibly-stale data, or refuse to serve to stay correct?* You cannot have both. That's
the **CAP theorem**, and it's not an abstraction — it's the reason your design decisions in Parts IV–VI
all came with a consistency asterisk, and the reason "use a distributed database" is never a free lunch.

But CAP is also the **most misunderstood** result in the field. People say "pick two of three" (wrong),
call systems "CP" or "AP" as fixed identities (mostly wrong), and forget that the *interesting*
trade-off happens when the network is *healthy* (which CAP ignores entirely). This chapter sets the
record straight, introduces **PACELC** — the more honest framing that also accounts for the
latency-vs-consistency trade-off during normal operation — and lays out the **consistency spectrum** so
you can reason precisely instead of tribally. Crucially, the right answer is almost never "the whole
system is CP" or "the whole system is AP" — it's "*this* data needs strong consistency, *that* data
tolerates eventual," chosen per dataset. This chapter gives you the vocabulary the rest of Part VII
builds on.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] State the **CAP theorem** precisely and explain why "pick 2 of 3" is misleading.
- [ ] Explain that CAP is about behavior **during a network partition**, and what CP vs AP actually mean.
- [ ] Use **PACELC** to reason about the **latency-vs-consistency** trade-off when there's *no* partition.
- [ ] Place systems on the **consistency spectrum**: linearizable → sequential → causal → eventual.
- [ ] Define key levels: **linearizability**, **causal consistency**, **read-your-writes**, **eventual**.
- [ ] Choose a consistency level **per dataset** from its real requirements.

## 3. Core concepts

- **Consistency (CAP sense)** — **linearizability**: every read sees the most recent write; the system
  behaves as if there's one single copy of the data. (Different from ACID's "C",
  [Ch 15](../04-data-foundations/ch15-relational-and-acid.md)!)
- **Availability (CAP sense)** — every request to a *non-failed* node receives a (non-error) response,
  even during a partition. (Different from "uptime/99.9%" availability,
  [Ch 2](../01-foundations/ch02-requirements-and-slos.md).)
- **Partition tolerance** — the system keeps operating despite the network dropping/delaying messages
  between nodes.
- **Network partition** — a break in communication splitting nodes into groups that can't talk.
- **CAP theorem** — during a partition, a distributed system must choose between **consistency** and
  **availability**; it can't have both.
- **PACELC** — *if* **P**artition, choose **A** or **C**; **E**lse (normal operation), choose **L**atency
  or **C**onsistency. The fuller framing.
- **Consistency spectrum** — the range of guarantees from **strong** (linearizable) to **eventual**, with
  useful levels in between (causal, read-your-writes, monotonic).
- **Eventual consistency** — replicas converge to the same value *eventually* if writes stop; reads may
  be stale meanwhile.

## 4. Deep dive

### 4.1 CAP, stated correctly

The CAP theorem (Brewer's conjecture, proved by Gilbert & Lynch) says: a distributed data store can
provide at most **two** of {Consistency, Availability, Partition tolerance} — **but** the framing that
matters is narrower than "pick 2 of 3." Here's the correct reading:

**Network partitions are not optional.** In any real distributed system, the network *will* drop or
delay messages — that's a fact of physics and hardware, not a design choice. So **P is mandatory**; you
don't get to "choose" partition tolerance away. That collapses the "three choices" into a single, real
decision:

> **When a partition happens, you must choose: Consistency *or* Availability.**

```mermaid
flowchart TB
    P{Network partition occurs<br/>nodes can't all communicate}
    P -->|choose CONSISTENCY| CP["CP: refuse requests that<br/>can't be made consistent<br/>(reject/error → unavailable)"]
    P -->|choose AVAILABILITY| AP["AP: serve requests anyway<br/>with possibly-stale data<br/>(available → inconsistent)"]
```

- **CP (Consistency + Partition tolerance):** during a partition, the side that can't guarantee the
  latest data **refuses to respond** (returns errors / blocks) rather than serve stale/conflicting data.
  You stay correct but become *unavailable* for some requests. *Examples:* a single-leader DB when the
  leader is unreachable, ZooKeeper/etcd, Spanner, HBase.
- **AP (Availability + Partition tolerance):** during a partition, every node **keeps responding** with
  whatever data it has, accepting that different nodes may temporarily disagree (and reconciling later).
  You stay available but serve possibly-stale/conflicting data. *Examples:* Cassandra, DynamoDB (default),
  Riak — Dynamo-style ([Ch 36](ch36-quorums-and-crdts.md)).

**The three myths to kill:**
1. **"Pick 2 of 3."** You don't get to drop P — it's forced on you. The real choice is C vs A *during a
   partition*. Most of the time (no partition), you can have both.
2. **"A system is CP or AP forever."** It's a choice made *per operation* and often *tunable*. Cassandra
   can be made more CP with quorum reads/writes; a CP system can offer stale-but-available reads. Systems
   live on a spectrum and per-request dial, not a fixed label.
3. **CAP-Consistency ≠ ACID-Consistency.** CAP's "C" is **linearizability** (single-copy behavior);
   ACID's "C" is "invariants preserved" ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)).
   Totally different concepts that share a letter. Likewise CAP-availability ≠ "uptime."

### 4.2 PACELC — the honest framing (because partitions are rare)

CAP's blind spot: partitions are (hopefully) *rare*, but you operate **all the time**. CAP says nothing
about the trade-off during normal operation — yet that's where most of the real choice lives. **PACELC**
(Abadi) fixes this:

> **If** there's a **P**artition, trade **A**vailability vs **C**onsistency; **E**lse (normal operation),
> trade **L**atency vs **C**onsistency.

```
PACELC:  if (Partition)  →  A  or  C
         else (normal)   →  L  or  C
```

The "**ELC**" half is the insight: **even with a healthy network, stronger consistency costs latency.**
To guarantee a read sees the latest write, you must coordinate across replicas (wait for a quorum, talk
to the leader, run consensus) — and coordination takes round-trips ([Ch 4](../01-foundations/ch04-life-of-a-request.md),
[Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)). Weaker consistency lets a nearby replica
answer immediately (low latency) at the cost of possible staleness. So every system is really two
choices:

| System | If Partition | Else (normal) | PACELC | Meaning |
|--------|:------------:|:-------------:|--------|---------|
| Dynamo / Cassandra (default) | A | L | **PA/EL** | available + fast, eventual consistency |
| Spanner | C | C | **PC/EC** | consistent always, pays latency for it |
| single-leader RDBMS | C | (tunable) | **PC/EC** (or EL with replicas) | leader is consistent; replicas trade L for staleness |
| MongoDB | C | C (configurable) | **PC/EC** | leader-based, tunable read concerns |

PACELC explains why "strongly consistent" distributed databases (Spanner) are *slower* on every
operation even when nothing is broken — they pay the consistency tax in the **E**lse case, not just
during partitions. It's the framing to actually reason with.

### 4.3 The consistency spectrum

"Consistent vs eventual" is a false binary. There's a **spectrum** of useful guarantees, from strongest
(most coordination, most latency) to weakest (least coordination, most performance):

```
STRONG ◄─────────────────────────────────────────────────────► WEAK
linearizable → sequential → causal → read-your-writes/monotonic → eventual
  (single-copy   (some global   (causally    (session              (converges
   illusion,      order)         related      guarantees)            eventually)
   most coord)                   ops ordered)
   most LATENCY ──────────────────────────────────────► least LATENCY, most AVAILABILITY
```

- **Linearizability (strong/atomic):** the gold standard — the system behaves as if there's a single copy
  and every operation takes effect atomically at some point between its start and end. Every read sees the
  latest committed write. Needed for: locks, leader election, uniqueness constraints, anything where
  "everyone must agree on the one true value *now*." Expensive (consensus,
  [Ch 33](ch33-consensus-paxos-raft.md)).
- **Sequential consistency:** all nodes see operations in the *same order*, but not necessarily real-time
  order. Weaker than linearizable (no real-time guarantee).
- **Causal consistency:** operations that are **causally related** (one could have influenced another) are
  seen in the same order everywhere; concurrent (unrelated) operations may be seen in different orders.
  Preserves "the reply never appears before the message" without global coordination — a sweet spot for
  many apps ([Ch 34](ch34-time-clocks-ordering.md)'s happens-before).
- **Session guarantees** (forms of causal, per-user): **read-your-writes** (see your own writes),
  **monotonic reads** (never see time go backwards), **monotonic writes**, **writes-follow-reads**.
  These hide replica lag from a *single user* cheaply ([Ch 26](../06-scaling-data/ch26-replication.md)) —
  the most practically important "middle" guarantees.
- **Eventual consistency:** the weakest useful guarantee — *if writes stop, all replicas eventually
  converge* to the same value. Reads may be stale or see conflicting values meanwhile; conflicts get
  resolved (last-write-wins, CRDTs, [Ch 36](ch36-quorums-and-crdts.md)). Cheapest, most available, most
  scalable.

> **The key realization:** "eventually consistent" doesn't mean "wrong" — it means "converges, with a
> staleness window." For a follower count, a like total, or a feed, that window is invisible and the cost
> savings are enormous. For a bank balance or a unique username, it's unacceptable. **Match the level to
> the data.**

### 4.4 Choosing per dataset, not per system

The whole point of the spectrum is that **a real application uses several levels at once**, picked per
piece of data by what it can tolerate:

| Data | Needed consistency | Why |
|------|-------------------|-----|
| Account balance, payments, inventory count | **linearizable / strong** | a stale/conflicting value loses money or oversells ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)) |
| Unique username / email, locks, leader election | **linearizable** | two "winners" corrupts state ([Ch 33](ch33-consensus-paxos-raft.md)) |
| A user's own profile/cart edits | **read-your-writes** | the user must see their own change ([Ch 26](../06-scaling-data/ch26-replication.md)) |
| Social feed, comments, search results | **causal / eventual** | brief staleness is invisible; availability matters more |
| Like/view/follower counts, analytics | **eventual** | approximate + fast is fine; exactness isn't worth the cost |

This is why "is your system CP or AP?" is the wrong question. The right question is "**what does *this*
data need?**" — and you architect each part accordingly (strong store for money, AP store for feeds,
session guarantees layered on replicas for user edits). The [case studies](../../case-studies/README.md)
all do exactly this.

### 4.5 The deeper truth: coordination is the cost

Underneath CAP/PACELC is one idea: **strong consistency requires coordination, and coordination costs
latency and availability.** To make all nodes agree on "the latest value," they must communicate (quorum,
leader, consensus) — which is slow (round-trips) and fragile (a partition or slow node blocks it). Weak
consistency avoids coordination — nodes act locally, answer fast, stay available — and pays later by
reconciling divergence. Every consistency decision is really *"how much coordination am I willing to pay
for?"* This framing carries straight into consensus ([Ch 33](ch33-consensus-paxos-raft.md)), distributed
transactions ([Ch 35](ch35-distributed-transactions.md)), and the quorum/CRDT machinery of
[Ch 36](ch36-quorums-and-crdts.md).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One node → no CAP trade-off (no partitions within one machine). Everything is trivially consistent. Don't think about CAP yet. | The moment you add a replica or shard, partitions and stale reads become possible. |
| 🟡 **Growth** | 100s–1,000s req/s | Single-leader DB (CP-ish: writes go to the leader; replicas trade latency for staleness — PACELC EL). Add **read-your-writes/monotonic** session guarantees. Choose consistency per dataset. | Replica lag bugs; the single leader's partition behavior; first AP store for a feed/cache. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Polyglot consistency: strong store (CP) for money/locks, AP store (Cassandra/Dynamo) for feeds/counters, tunable quorums ([Ch 36](ch36-quorums-and-crdts.md)). Explicit partition-behavior decisions per service. | Multi-region partitions; cross-store consistency; the cost of strong consistency at distance. |
| 🔴 **Hyperscale** | global, millions QPS | Per-dataset consistency engineered globally; strongly-consistent cores via consensus + clocks (Spanner, [Ch 33–34](ch33-consensus-paxos-raft.md)); AP everywhere staleness is tolerable; latency-vs-consistency tuned per path. | The speed of light bounds strong consistency across continents; global coordination cost dominates. |

## 6. Trade-offs & decision guide

- **CP vs AP (during a partition).** CP = stay correct, become unavailable for some requests (errors/
  blocking); AP = stay available, serve possibly-stale/conflicting data. Choose by what's worse for *this*
  data: serving a wrong value, or serving no value.
- **Consistency vs latency (PACELC's ELC, normal operation).** Stronger consistency = more coordination =
  higher latency, *even with a healthy network*. Weaker = faster + more available, with a staleness
  window. This trade is paid on *every* request, not just during rare partitions.
- **Strong vs eventual, per dataset.** Strong: correct, simple to reason about, but costly/less available/
  doesn't scale as far. Eventual: cheap, fast, highly available/scalable, but you handle staleness +
  conflicts. **Default strong for money/uniqueness/locks; eventual for feeds/counts/analytics.**
- **Session guarantees as the middle ground.** Read-your-writes + monotonic reads hide lag from each user
  at low cost — often the right answer for user-facing data on replicas, avoiding both full strong
  consistency and naked eventual consistency.
- **Whole-system label vs per-data choice.** Don't brand your whole system "CP" or "AP." Compose: strong
  where required, eventual where tolerable. That's what real large systems do.

**Decision guide (per dataset):**
1. Would a **stale or conflicting** value lose money, oversell, or break a uniqueness/lock invariant? →
   **strong/linearizable** (single-leader or consensus, [Ch 33](ch33-consensus-paxos-raft.md)).
2. Must a **user see their own writes**? → **read-your-writes** (route to leader / session pinning,
   [Ch 26](../06-scaling-data/ch26-replication.md)).
3. Is brief staleness **invisible/acceptable** (feeds, counts, search)? → **eventual/causal** (AP store,
   max availability + scale).
4. During a partition, which is worse — **wrong answer or no answer**? → that picks **CP vs AP** for that
   path.
5. **Compose** per dataset; don't force one global choice.

## 7. Failure modes & war stories

- **"Pick 2 of 3" paralysis.** A team spent a week debating whether to "give up A or C or P," not
  realizing **P is mandatory** and the real choice is C-vs-A *during a partition*, *per operation*. The
  misframing wasted the discussion; PACELC + per-dataset thinking unblocked it.
- **AP store for money.** A team put financial balances in an eventually-consistent (AP) store for
  "scale"; concurrent writes during normal operation produced conflicting balances that converged to the
  *wrong* total, and customers were misreported. Money needs **linearizable** writes — an AP store was
  the wrong tool ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md),
  [Ch 36](ch36-quorums-and-crdts.md)).
- **Strong consistency tanked latency globally.** A team made *everything* strongly consistent across
  regions; every read paid cross-continent coordination (PACELC's EC tax), and p99 latency was terrible
  even though nothing was ever broken. Most of that data tolerated eventual consistency; relaxing it for
  feeds/reads restored speed. Strong consistency has a *constant* cost, not just a partition-time cost.
- **The split-brain "available" write.** During a partition, an AP system accepted conflicting writes on
  both sides; when the partition healed, the conflict resolution (last-write-wins) **silently discarded**
  one user's update. The team hadn't realized AP means "available *and* you must handle conflicts" —
  LWW lost data ([Ch 36](ch36-quorums-and-crdts.md)). They needed CRDTs or app-level merge for that data.
- **CAP-C confused with ACID-C.** An engineer assumed their "strongly consistent" (linearizable)
  distributed DB also enforced their application invariants (ACID-C); it guaranteed single-copy reads but
  not their business rules, which still raced. Two different "C"s.

## 8. Summary & cheat sheet

- **CAP, correctly:** partitions are **mandatory** (the network *will* fail), so the real choice is
  **C vs A *during a partition***: **CP** (stay correct, refuse some requests → unavailable) vs **AP**
  (stay available, serve possibly-stale/conflicting data). Not "pick 2 of 3"; not a permanent system
  label.
- **PACELC** is the honest framing: **if Partition → A or C; Else (normal) → Latency or Consistency.** The
  ELC half matters most: **stronger consistency costs latency on *every* request** (coordination),
  partition or not.
- The **consistency spectrum**: **linearizable → sequential → causal → session (read-your-writes/
  monotonic) → eventual.** Stronger = more coordination/latency, less availability; weaker = faster, more
  available, with a staleness window + conflict handling.
- **Eventual ≠ wrong** — it means "converges, with a staleness window." Invisible for feeds/counts;
  unacceptable for money/uniqueness/locks.
- **Choose consistency PER DATASET**, not per system: strong for money/locks/uniqueness, read-your-writes
  for user edits, eventual/causal for feeds/counts. Real systems **compose** levels.
- The root cost is **coordination**: strong consistency needs nodes to agree (slow, fragile); weak
  consistency acts locally (fast, available) and reconciles later. (→ consensus
  [Ch 33](ch33-consensus-paxos-raft.md), quorums/CRDTs [Ch 36](ch36-quorums-and-crdts.md).)
- **Don't confuse** CAP-C (linearizability) with ACID-C (invariants), or CAP-A with uptime.

### Quick card

```
CAP (corrected): P is MANDATORY → choose C vs A *during a partition*, per-operation, not a fixed label.
  CP = stay correct, refuse/block (unavailable) | AP = stay available, possibly-stale + must handle conflicts
PACELC: if Partition → A|C ; Else → Latency|Consistency. Strong consistency costs LATENCY on EVERY request (coordination), not just at partition.
spectrum: LINEARIZABLE → sequential → CAUSAL → session (READ-YOUR-WRITES/monotonic) → EVENTUAL. stronger=more coord/latency, weaker=faster/available+staleness.
eventual ≠ wrong = "converges with a staleness window". fine for feeds/counts, NOT money/uniqueness/locks.
CHOOSE PER DATASET: strong=money/locks/unique · read-your-writes=user edits · eventual/causal=feeds/counts. compose, don't label whole system.
root cost = COORDINATION. CAP-C (linearizable) ≠ ACID-C (invariants). CAP-A ≠ uptime.
```

## 9. Further reading

- Gilbert & Lynch, *"Brewer's Conjecture and the Feasibility of Consistent, Available, Partition-Tolerant
  Web Services"* (2002) — the CAP proof; and Eric Brewer's *"CAP Twelve Years Later"* (2012) — the author
  walks back the myths.
- Daniel Abadi, *"Consistency Tradeoffs in Modern Distributed Database System Design"* — the PACELC paper.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 9 ("Consistency and Consensus") covers
  linearizability, causality, and the spectrum definitively. Essential.
- Peter Bailis et al., *"Highly Available Transactions"* and the "consistency hierarchy" diagrams — the
  spectrum, formally.
- Jepsen analyses (Kyle Kingsbury) — what real databases *actually* do under partitions vs what they
  claim.
- Next: [Ch 33 — Consensus: Paxos, Raft & Leader Election](ch33-consensus-paxos-raft.md), how nodes
  actually *achieve* strong consistency (the coordination this chapter priced).

---
_Part: VII - Distributed Systems Theory | Prev: [Ch 31 — Search at Scale & Inverted Indexes](../06-scaling-data/ch31-search-at-scale.md) | Next: [Ch 33 — Consensus: Paxos, Raft & Leader Election](ch33-consensus-paxos-raft.md) | [Index](../../README.md)_
