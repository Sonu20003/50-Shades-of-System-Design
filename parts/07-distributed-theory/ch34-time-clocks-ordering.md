---
type: chapter
chapter: 34
part: "VII - Distributed Systems Theory"
title: "Time, Clocks & Ordering"
slug: time-clocks-ordering
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [consensus-paxos-raft, cap-pacelc-consistency]
---

# Chapter 34 - Time, Clocks & Ordering

> **The one-line promise:** After this chapter you'll understand why you **cannot** trust wall-clock
> timestamps to order events across machines, how **logical clocks** (Lamport & vector clocks) capture
> causality instead, and how Google's **TrueTime** uses *bounded* clock uncertainty to make Spanner
> globally consistent — turning "what happened first?" from a guess into a guarantee.

---

## 1. Why this matters

Every distributed system constantly asks "**what happened first?**" — which write is newer, did the
payment precede the refund, in what order do these events apply? On a single machine the answer is easy:
one clock, one sequence. Across machines it's treacherous, because the obvious tool — **the wall clock**
— *lies*. Two servers' clocks drift apart; NTP corrections make a clock jump forward or even **backward**;
a leap second repeats a moment; clock skew between datacenters routinely reaches tens of milliseconds.
So if you order events by `timestamp` (the thing everyone reaches for first), you will sometimes decide
that an effect happened before its cause — and silently corrupt data.

This isn't academic. The default conflict-resolution strategy in many systems, **last-write-wins**, uses
wall-clock timestamps to pick a "winner" — and when clocks are skewed, it discards the *actually newer*
write and keeps the older one, **losing data** ([Ch 36](ch36-quorums-and-crdts.md)). Cassandra,
DynamoDB, and others have bitten teams this way. The deep lesson, due to Leslie Lamport's foundational
work, is that **what we really need is not *time* but *order*** — specifically the *causal* order of
events — and you can capture that with **logical clocks** that don't depend on synchronized wall clocks
at all. And where you *do* need wall-clock ordering globally (Spanner), the trick is not to pretend
clocks are perfect but to **measure their uncertainty and wait it out** (TrueTime). This chapter is how
distributed systems reason about time without being betrayed by it — the ordering substrate beneath
consensus ([Ch 33](ch33-consensus-paxos-raft.md)), replication, and conflict resolution.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why **wall-clock timestamps are unreliable** for ordering events across machines (skew, drift, NTP jumps, leap seconds).
- [ ] Define the **happens-before** relation and **causality** vs **concurrency**.
- [ ] Use **Lamport clocks** to get a consistent total order, and explain what they *can't* tell you.
- [ ] Use **vector clocks** to *detect* concurrency and causality, and their cost.
- [ ] Explain **Hybrid Logical Clocks (HLC)** and Google **TrueTime** (bounded uncertainty + commit-wait).
- [ ] Recognize the danger of **last-write-wins** with physical clocks and choose ordering strategies wisely.

## 3. Core concepts

- **Wall-clock / physical time** — time-of-day clocks (`now()`), synchronized (imperfectly) by **NTP**;
  drift, skew, and jumps make them unreliable for cross-machine ordering.
- **Clock skew** — the difference between two machines' clocks at a moment (commonly ms–tens of ms).
- **Monotonic clock** — a clock that only goes forward (for measuring *durations* on one machine); never
  use a wall clock for that.
- **Happens-before (→)** — Lamport's partial order: event A → B if A could have **causally influenced** B
  (same node, in order; or a message sent then received). If neither A→B nor B→A, they're **concurrent**.
- **Causality** — the "could-have-influenced" relationship; the order that actually matters for
  correctness.
- **Lamport clock** — a single integer counter per node giving a **total order** consistent with
  happens-before (but can't *detect* concurrency).
- **Vector clock** — a vector of counters (one per node) that captures causality precisely and **detects
  concurrent** (conflicting) events.
- **Hybrid Logical Clock (HLC)** — combines a logical clock with physical time so timestamps are close to
  wall time *and* respect causality.
- **TrueTime** — Google's API that returns a time **interval** `[earliest, latest]` with a guaranteed
  bound on uncertainty; Spanner waits out the uncertainty to order transactions globally.

## 4. Deep dive

### 4.1 Why you can't trust the wall clock

Physical clocks fail at cross-machine ordering in several independent ways:
- **Drift:** quartz clocks run slightly fast/slow; without correction they diverge continuously.
- **Skew:** at any instant, two machines' clocks differ — typically by **milliseconds to tens of ms**,
  sometimes much more.
- **NTP jumps:** the Network Time Protocol periodically corrects clocks, which can **step them forward —
  or backward.** A timestamp can *go back in time*, so "later" events can get *smaller* timestamps.
- **Leap seconds:** a second is repeated (or skipped), and historically caused major outages when systems
  saw time go backward.

The fatal consequence: if node A's clock is 50 ms ahead of node B's, an event that *really* happened on B
*after* an event on A can carry an *earlier* timestamp. Order by timestamp and you conclude the effect
preceded the cause. **Wall-clock timestamps do not give a reliable ordering of events across machines** —
full stop. (Use monotonic clocks for *durations* on one machine; never wall clocks for ordering across
machines.)

### 4.2 What we actually need: happens-before

Lamport's 1978 insight reframed the problem: we rarely need *real time*; we need **causal order**. Define
**happens-before (→)**:
1. If A and B are on the **same node** and A comes first, then A → B.
2. If A is **sending a message** and B is **receiving** it, then A → B.
3. **Transitivity:** if A → B and B → C, then A → C.

If neither A → B nor B → A, the events are **concurrent** — they couldn't have influenced each other, so
*any* order (or no order) is fine. This is the key liberation: **concurrent events don't need a
canonical order**; only causally related ones do. We don't need clocks synchronized to nanoseconds; we
need to capture this partial order. That's what logical clocks do.

### 4.3 Lamport clocks — a cheap total order

A **Lamport clock** is one integer counter per node, with two rules:
```
1. Before each local event (incl. sending a message): counter += 1
2. On receiving a message with timestamp T: counter = max(counter, T) + 1
```
This guarantees: **if A → B, then LC(A) < LC(B).** So Lamport timestamps give a **total order** (break
ties by node ID) that is *consistent with* causality — perfect for "pick a deterministic global order"
needs (e.g. ordering operations in a log).

**The catch — and it's important:** the converse is **false**. `LC(A) < LC(B)` does **not** imply A → B;
they might be concurrent. Lamport clocks can *create* an order but **cannot tell you whether two events
are causally related or merely concurrent.** For ordering a single log that's fine; for *detecting
conflicts* (did these two writes happen concurrently, so we have a conflict to resolve?) it's
insufficient. For that you need vector clocks.

### 4.4 Vector clocks — detecting causality and concurrency

A **vector clock** is a vector of counters, one entry per node. Each node increments its own entry on
events and, on receiving a message, takes the element-wise max then increments its own:
```
3 nodes [A,B,C]. A does an event: [1,0,0]. Sends to B.
B (was [0,0,0]) receives: max([0,0,0],[1,0,0]) then +1 its own → [1,1,0]
```
Now you can **compare** two vector clocks:
- VC(X) < VC(Y) (every element ≤, at least one <) → **X happened-before Y** (causal).
- Neither ≤ the other (each has an element the other doesn't dominate) → **concurrent** → a **conflict**
  that needs resolution.

```
[2,1,0] vs [2,2,0]:  first ≤ second elementwise → X → Y (causal, no conflict)
[2,1,0] vs [1,2,0]:  neither dominates → CONCURRENT → conflict! (resolve via merge/app logic)
```

Vector clocks **precisely capture causality and detect concurrent writes** — which is exactly what an
AP/leaderless store ([Ch 26](../06-scaling-data/ch26-replication.md), [Ch 36](ch36-quorums-and-crdts.md))
needs to know "do these two replica versions conflict, or is one strictly newer?" (Dynamo and Riak use
them.) **Cost:** the vector grows with the number of nodes/clients (O(N) per value), so they get unwieldy
with many writers — hence variants (dotted version vectors) and the popularity of HLCs for some uses.

### 4.5 Hybrid Logical Clocks (HLC)

Pure logical clocks lose the convenience of *meaningful* timestamps (you can't tell roughly *when*
something happened). **Hybrid Logical Clocks** combine the best of both: a timestamp that is **close to
physical wall time** *and* **respects causality** (monotonic, happens-before consistent). An HLC tracks
the max of physical time seen and a logical counter, advancing logically when physical time hasn't moved
or has gone backward. The result: timestamps you can read like wall-clock time, that also never violate
causal order — used by CockroachDB, MongoDB, YugabyteDB for ordering without atomic clocks.

### 4.6 TrueTime — Google's bounded-uncertainty trick

Spanner needed something logical clocks alone don't give: **externally consistent, globally ordered
transactions using real time** ([Ch 32](ch32-cap-pacelc-consistency.md)'s linearizability, worldwide).
Google's move was brilliant and pragmatic: instead of pretending clocks are exact, **measure and bound
their uncertainty.** **TrueTime** is an API backed by GPS receivers and atomic clocks in every datacenter
that returns not a single instant but an **interval**: `TT.now() = [earliest, latest]`, with a *guaranteed*
bound (typically a few ms) that the true time lies within.

The clever part — **commit-wait**: when Spanner commits a transaction, it picks a commit timestamp `s` and
then **deliberately waits** until TrueTime guarantees `s` is in the past (i.e. waits out the uncertainty
interval, a few ms) before releasing locks/acknowledging. This guarantees that if transaction T1 commits
before T2 *starts*, then T1's timestamp < T2's — a real, global, time-based order with **no causal
ambiguity**:
```
Spanner commit: choose s = TT.now().latest ; COMMIT-WAIT until TT.now().earliest > s ; then release.
→ any later transaction is guaranteed a larger timestamp → global external consistency.
```
TrueTime turns clock *uncertainty* from an invisible hazard into a *measured quantity you wait out* —
trading a few ms of latency for global linearizability without per-operation cross-region consensus. It's
why Spanner can be globally strongly consistent, and the inspiration for clock-aware databases since.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One machine, one clock → ordering is trivial (sequence by arrival). Use the DB's transaction order. Don't think about clocks. | Adding a second node makes cross-machine ordering ambiguous; timestamp-based logic starts to misorder. |
| 🟡 **Growth** | 100s–1,000s req/s | Don't order distributed events by wall-clock timestamp. Let the **leader/DB assign order** ([Ch 26](../06-scaling-data/ch26-replication.md)); use monotonic clocks only for local durations. Beware **last-write-wins** with physical clocks. | Leaderless/multi-writer stores need conflict detection; LWW silently loses data under skew. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Use stores that handle ordering for you: **vector clocks / version vectors** for conflict detection (Dynamo/Riak), **HLC** for causal timestamps (CockroachDB), or a consensus-ordered log ([Ch 33](ch33-consensus-paxos-raft.md)). Partition by entity for per-key order ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). | Global ordering across regions; clock skew between datacenters; the cost of coordination for order. |
| 🔴 **Hyperscale** | global, millions QPS | Clock-aware databases: **TrueTime/HLC** to get global order with bounded waits instead of per-op consensus (Spanner/CockroachDB); causal consistency where global isn't needed. | The physics of time uncertainty and the speed of light; balancing commit-wait latency vs consistency. |

## 6. Trade-offs & decision guide

- **Wall clock vs logical order.** Wall clocks are convenient and human-meaningful but **unreliable for
  cross-machine ordering** (skew/jumps). Logical clocks give correct causal order but lose "what time was
  it?" HLC bridges them. **Never order distributed events by raw `timestamp`.**
- **Lamport vs vector clocks.** Lamport = cheap (one int), gives a total order, but **can't detect
  concurrency**. Vector = detects causality/conflicts precisely, but **O(N) size** (grows with writers).
  Use Lamport for "just give me *an* order"; vector/version-vectors for "do these writes conflict?".
- **Last-write-wins vs causal merge.** LWW (pick the higher timestamp) is simple and *loses data* under
  clock skew (the older-looking write may be newer) and on true concurrency. Causal detection + app/CRDT
  merge ([Ch 36](ch36-quorums-and-crdts.md)) preserves data, at more complexity. Avoid LWW for data you
  can't afford to lose.
- **Consensus-ordered vs clock-ordered.** A consensus log ([Ch 33](ch33-consensus-paxos-raft.md)) gives a
  single agreed order at the cost of a majority round-trip per op; TrueTime/HLC give order via *clocks*
  with a small wait, scaling better across regions. Spanner chose clocks-plus-bounded-wait for exactly
  this reason.
- **Don't reinvent it.** Use databases/libraries that implement clocks/ordering correctly; rolling your
  own timestamp-ordering is a classic data-loss bug.

**Decision guide:**
1. Ordering events on one machine? → arrival/DB order; **monotonic clock for durations**. Easy.
2. Ordering across machines? → **never raw wall-clock**. Use a **leader/consensus-ordered log**, or HLC.
3. Detecting *conflicts* between concurrent writes (leaderless/multi-writer)? → **vector clocks / version
   vectors**, then merge/CRDT — **not** last-write-wins.
4. Need global, real-time-ordered strong consistency? → a **clock-aware DB** (Spanner/CockroachDB,
   TrueTime/HLC), accepting a few ms commit-wait.
5. Tempted by `ORDER BY updated_at` across nodes for correctness? → **stop**; that's the skew bug.

## 7. Failure modes & war stories

- **Last-write-wins lost data under clock skew.** Two replicas took writes; conflict resolution kept the
  one with the higher wall-clock timestamp — but one node's clock was skewed ahead, so the **older** write
  "won" and a user's **newer** update was silently discarded. Vector clocks (detect the conflict) + an
  app/CRDT merge, or not using physical-clock LWW, would have preserved both
  ([Ch 36](ch36-quorums-and-crdts.md)). The canonical clock-ordering data-loss bug (well-documented in
  Cassandra/Dynamo deployments).
- **NTP step broke ordering.** A service ordered events by `now()`; an NTP correction stepped a server's
  clock **backward**, so a batch of later events got *smaller* timestamps and were processed/sorted before
  earlier ones, corrupting a sequence. Wall clocks can go backward — never depend on monotonic wall time.
- **Leap-second outage.** A repeated second (leap second) made time appear to go backward; software that
  assumed monotonic increasing wall-clock time hit assertion failures/hangs (this caused real, widespread
  outages in 2012 and 2015). Systems now use leap smearing — but the lesson stands: wall clocks aren't
  monotonic.
- **`ORDER BY updated_at` across shards.** A report merged rows from multiple shards by `updated_at` to
  reconstruct a global sequence; clock skew between shards interleaved events wrongly, producing a
  plausible-but-incorrect history. Cross-node ordering needs logical/consensus order, not timestamps.
- **Vector clocks that grew unbounded.** A system used vector clocks keyed by *client*, with millions of
  clients; the vectors ballooned and dominated storage/network. Bounding writers (server-side version
  vectors / dotted version vectors) or switching ordering strategy was required — vector clocks cost O(N).
- **Assuming "synchronized" clocks.** A team assumed NTP kept clocks within microseconds and built
  ordering on it; real skew was tens of ms and occasionally seconds, and the logic misordered under load.
  NTP gives *approximate* sync (ms at best), never exact — only TrueTime-style *bounded* uncertainty is
  safe to build ordering on.

## 8. Summary & cheat sheet

- **Wall-clock timestamps cannot reliably order events across machines** — clocks drift, skew (ms–tens of
  ms), and **jump forward/backward** (NTP, leap seconds). **Never order distributed events by raw
  `timestamp`.** (Use **monotonic** clocks only for *durations on one machine*.)
- What we actually need is **causal order**, captured by **happens-before (→)** (same-node order;
  send→receive; transitive). Events with no → relation are **concurrent** and need no canonical order.
- **Lamport clocks** (one counter): give a **total order consistent with causality** — but **can't detect
  concurrency** (`LC(A)<LC(B)` doesn't imply A→B). Good for "pick *an* order."
- **Vector clocks** (counter per node): **precisely detect causality and concurrency/conflicts** — at
  **O(N) size**. Good for "do these writes conflict?" (Dynamo/Riak).
- **HLC** = physical-time-like timestamps that also respect causality (CockroachDB/Mongo). **TrueTime** =
  bounded clock **uncertainty interval** + **commit-wait** (wait out the uncertainty) → Spanner's global,
  externally-consistent ordering using *real* time, no per-op cross-region consensus.
- **Last-write-wins with physical clocks silently loses data** under skew/concurrency — prefer
  conflict-detection + merge/CRDT ([Ch 36](ch36-quorums-and-crdts.md)) for data you can't lose.
- **Don't roll your own** — use stores/libraries that order correctly; consensus-ordered logs
  ([Ch 33](ch33-consensus-paxos-raft.md)) or clock-aware DBs give order safely.

### Quick card

```
wall clocks LIE across machines: drift · skew (ms–tens of ms) · NTP jumps FORWARD/BACKWARD · leap seconds. NEVER order distributed events by raw timestamp. (monotonic clock = durations on ONE machine only.)
need CAUSAL order via happens-before (→): same-node order · send→receive · transitive. no → = CONCURRENT (any order ok).
LAMPORT clock (1 int): total order consistent w/ causality, but CAN'T detect concurrency. → "give me an order."
VECTOR clock (1 int/node): detects causality AND conflicts (concurrent = neither dominates). O(N) size. → "do these conflict?" (Dynamo/Riak).
HLC = wall-time-ish + causal (CockroachDB). TRUETIME = bounded uncertainty interval + COMMIT-WAIT → Spanner global order w/o per-op consensus.
LAST-WRITE-WINS + physical clock = SILENT DATA LOSS under skew. prefer conflict-detect + merge/CRDT (Ch36).
```

## 9. Further reading

- Leslie Lamport, *"Time, Clocks, and the Ordering of Events in a Distributed System"* (1978) — the
  foundational paper (happens-before, Lamport clocks). One of the most important papers in CS.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 8 ("The Trouble with Distributed Systems"):
  unreliable clocks, skew, and ordering, with vivid examples.
- Corbett et al., *"Spanner: Google's Globally-Distributed Database"* (2012) — TrueTime and commit-wait.
- Kulkarni et al., *"Logical Physical Clocks (HLC)"* (2014) — hybrid logical clocks.
- "Why Vector Clocks Are Easy / Hard" (Basho/Riak posts) — practical vector clocks and their pitfalls.
- Next: [Ch 35 — Distributed Transactions: 2PC, Sagas, TCC](ch35-distributed-transactions.md), which uses
  ordering + consensus to (try to) get atomicity across machines.

---
_Part: VII - Distributed Systems Theory | Prev: [Ch 33 — Consensus: Paxos, Raft & Leader Election](ch33-consensus-paxos-raft.md) | Next: [Ch 35 — Distributed Transactions: 2PC, Sagas, TCC](ch35-distributed-transactions.md) | [Index](../../README.md)_
