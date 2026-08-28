---
type: chapter
chapter: 35
part: "VII - Distributed Systems Theory"
title: "Distributed Transactions: 2PC, Sagas, TCC"
slug: distributed-transactions
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [consensus-paxos-raft, cdc-and-outbox, transactions-and-isolation]
---

# Chapter 35 - Distributed Transactions: 2PC, Sagas, TCC

> **The one-line promise:** After this chapter you'll understand how to make a multi-step operation
> atomic across services/databases that don't share a transaction — why **two-phase commit (2PC)** is
> correct but blocking and avoided, why **sagas** (a sequence of local transactions with compensations)
> are the pragmatic default, and how to design business operations that stay consistent without a global
> lock.

---

## 1. Why this matters

Single-node ACID ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)) gave you a
beautiful guarantee: wrap several writes in `BEGIN…COMMIT` and they're atomic — all or nothing. But the
moment your data spans multiple services or databases — which is the inevitable result of microservices
([Ch 45](../10-architecture-delivery/ch45-monolith-vs-microservices.md)), sharding
([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)), and polyglot persistence
([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)) — that guarantee evaporates. The classic
example: an e-commerce **order** must reserve **inventory** (inventory service), charge a **payment**
(payment service), and create a **shipment** (shipping service). These live in three databases. How do
you make "place order" atomic so you never charge a card without reserving stock, or reserve stock for a
payment that failed?

This is the **distributed transaction** problem, and it's where the theory of Part VII becomes a daily
engineering decision. The textbook answer, **two-phase commit (2PC)**, *is* correct — but it's
**blocking** (a coordinator failure can freeze every participant holding locks indefinitely), slow, and
fragile, which is why most modern systems **avoid it**. The pragmatic answer the industry converged on is
the **saga**: don't try for global atomicity at all; instead do a *sequence of local transactions*, each
of which either advances the workflow or triggers **compensating** transactions to undo prior steps —
trading atomicity and isolation for availability and decoupling. This chapter is about that trade-off and
the patterns (2PC, saga, TCC, and the outbox foundation) for keeping multi-service operations consistent
in a world without a global transaction. It builds directly on the dual-write problem
([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) and consensus
([Ch 33](ch33-consensus-paxos-raft.md)).

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why **single-node ACID doesn't extend** across services/databases and why dual-writes fail.
- [ ] Walk through **two-phase commit (2PC)**: prepare/commit, and explain its **blocking** failure mode.
- [ ] Design a **saga** (choreography vs orchestration) with **compensating transactions**.
- [ ] Explain **TCC (Try-Confirm-Cancel)** as a reservation-based middle ground.
- [ ] Reason about the loss of **isolation/atomicity** in sagas and how to mitigate (semantic locks, idempotency).
- [ ] Choose an approach — and prefer **designing transactions to fit within one boundary**.

## 3. Core concepts

- **Distributed transaction** — an operation that must update **multiple independent systems** (services/
  databases) **atomically** (all-or-nothing) despite no shared transaction.
- **Atomic commit** — getting multiple participants to all-commit or all-abort.
- **Two-Phase Commit (2PC)** — a protocol with a **coordinator**: phase 1 **prepare** (everyone votes
  yes/no and durably promises), phase 2 **commit/abort** (coordinator decides, everyone applies).
- **Blocking** — 2PC's flaw: if the coordinator crashes after prepare, participants are stuck holding
  locks, unable to safely commit or abort, until it recovers.
- **Saga** — a sequence of **local** transactions; if one fails, previously completed steps are undone by
  **compensating transactions**. Provides atomicity *without* isolation.
- **Compensating transaction** — an operation that *semantically undoes* a completed step (refund a
  charge, release a reservation) — not a rollback, a *new* counteraction.
- **Choreography vs orchestration** — saga coordination styles: **choreography** (services react to each
  other's events, no central brain) vs **orchestration** (a central coordinator drives the steps).
- **TCC (Try-Confirm-Cancel)** — reserve resources (Try), then either Confirm or Cancel all; a
  reservation-based pattern between 2PC and sagas.

## 4. Deep dive

### 4.1 Why it's hard: no shared transaction

Within one database, atomicity is "free" — the WAL ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md))
and the transaction manager handle it. Across **separate** systems there's no shared log, no shared lock
manager, no shared commit. The naïve approach — just do the writes one by one — is the **dual-write
problem** ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)): a crash between writes leaves systems
inconsistent (inventory reserved, payment never charged; or charged, order never created). You need a
*protocol* to coordinate the commit across participants. There are two philosophies:
1. **Try for true atomicity** (everyone commits together) → **2PC** — correct but blocking.
2. **Give up atomicity; guarantee eventual consistency via compensations** → **sagas** — available but
   no isolation.

### 4.2 Two-Phase Commit (2PC)

A **coordinator** drives an atomic commit across participants in two phases:

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant P1 as Inventory
    participant P2 as Payment
    Note over C,P2: Phase 1 — PREPARE
    C->>P1: prepare?
    C->>P2: prepare?
    P1-->>C: YES (locked, durably ready)
    P2-->>C: YES (locked, durably ready)
    Note over C,P2: Phase 2 — COMMIT
    C->>P1: COMMIT
    C->>P2: COMMIT
    P1-->>C: done
    P2-->>C: done
```

- **Phase 1 (prepare):** the coordinator asks each participant "can you commit?" Each does the work,
  acquires locks, durably writes a "prepared" record, and votes **yes** (a binding promise it *can*
  commit) or **no**.
- **Phase 2 (commit/abort):** if **all** voted yes, the coordinator says **commit**; if any said no, it
  says **abort**. Participants apply the decision and release locks.

It's **correct** (atomic): everyone commits or everyone aborts. But the flaws are severe:
- **Blocking (the killer):** between phase 1 and 2, participants have voted yes and are **holding locks**,
  waiting for the coordinator's decision. If the **coordinator crashes** at that moment, participants are
  **stuck** — they can't unilaterally commit (others might abort) or abort (others might commit), so they
  **block, holding locks**, until the coordinator recovers. The coordinator is a SPOF that can freeze the
  whole system ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)'s lock pile-up, now
  distributed). FLP/consensus theory ([Ch 33](ch33-consensus-paxos-raft.md)) says you can't fully escape
  this without a fault-tolerant coordinator.
- **Slow:** two round-trips to every participant + durable writes; bounded by the slowest participant.
- **Reduced availability:** any participant being down blocks the transaction; availability is the
  *product* of all participants' availability ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)).

You *can* make the coordinator fault-tolerant with consensus (so it never permanently disappears), and
some systems do (XA, Spanner's 2PC over Paxos groups). But in practice, **most architectures avoid 2PC
across services** because of the blocking/latency/coupling cost — and reach for sagas.

### 4.3 Sagas — give up atomicity, embrace compensation

The saga flips the philosophy: **don't try to commit everything together.** Instead, execute a **sequence
of local transactions** (each atomic within its own service/DB), and if a later step fails, run
**compensating transactions** to *semantically undo* the earlier steps:

```
Order saga (happy path):
  1. Reserve inventory   →  2. Charge payment   →  3. Create shipment   →  done
Order saga (step 3 fails):
  3. Create shipment FAILS
  → compensate 2: REFUND payment
  → compensate 1: RELEASE inventory
  → order aborted, system consistent again
```

Key properties:
- **Each step is a local ACID transaction** — no distributed locks, no blocking coordinator. Steps commit
  independently and immediately.
- **Compensation is a *new* counter-action, not a rollback.** You can't "un-charge" a card with a
  rollback — you issue a **refund**. Compensations must be designed per step (refund, release, cancel).
- **No isolation.** This is the crucial loss: between steps, the intermediate state is **visible** to
  others. Someone can see the inventory reserved before the payment clears; if you compensate, they
  observed a state that "never should have existed." Sagas give **atomicity (eventually, via compensation)
  but NOT isolation** — you trade the "I" of ACID for availability and decoupling.
- **Eventual consistency:** the system is briefly inconsistent during the saga, converging when it
  completes or fully compensates ([Ch 32](ch32-cap-pacelc-consistency.md)).

**Two coordination styles:**

```mermaid
flowchart LR
    subgraph CHOREO["Choreography (events, no central brain)"]
      O1[Order] -->|OrderCreated| I1[Inventory] -->|Reserved| P1[Payment] -->|Charged| S1[Shipping]
    end
    subgraph ORCH["Orchestration (central coordinator)"]
      OR[Orchestrator] --> I2[Inventory]
      OR --> P2[Payment]
      OR --> S2[Shipping]
    end
```

- **Choreography:** each service reacts to events from the previous step (via the broker,
  [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)/[Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)).
  No central coordinator — simple for short sagas, but the flow is *implicit* (hard to see the whole
  workflow; cyclic event dependencies emerge as it grows).
- **Orchestration:** a central **orchestrator** (a saga execution coordinator — e.g. Temporal, Camunda,
  AWS Step Functions, or a custom state machine) explicitly drives each step and triggers compensations on
  failure. The workflow is *explicit and observable*; the orchestrator is more to build/run. **Preferred
  for complex sagas** because you can see and manage the state machine.

### 4.4 TCC (Try-Confirm-Cancel) — reservations as a middle ground

**TCC** sits between 2PC and sagas. Each participant exposes three operations:
- **Try:** reserve/hold the resources (e.g. *hold* the inventory, *authorize* (not capture) the payment) —
  a tentative, reversible reservation.
- **Confirm:** commit the reservation (capture the authorized payment, finalize the inventory deduction) —
  must succeed (idempotent).
- **Cancel:** release the reservation (void the authorization, release the hold).

The coordinator calls **Try** on all participants; if all succeed, it calls **Confirm** on all; if any
fails, it calls **Cancel** on all. It's like 2PC's prepare/commit but at the **business/reservation
level** rather than locking database rows — so it doesn't hold DB locks across the whole flow (less
blocking), and the "prepared" state (a reservation) is a normal, visible business concept. TCC gives
better isolation than a plain saga (resources are *reserved*, so others see them as taken) at the cost of
designing Try/Confirm/Cancel for every operation. It's common in payments/booking systems where
"authorize then capture" is already natural.

### 4.5 Making sagas safe: idempotency, ordering, semantic locks

Because saga steps run asynchronously with at-least-once messaging
([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)), they need the same disciplines:
- **Idempotency:** every step and compensation must be **idempotent** (a retried "reserve" or "refund"
  must not double-act) — keyed on the saga/transaction ID
  ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)). Non-negotiable.
- **Compensations must commute/handle out-of-order:** design so a compensation works even if it arrives in
  an awkward order; make them **retryable** (they must eventually succeed — what if a refund fails?).
- **Semantic locks for the isolation gap:** since sagas lack isolation, use business-level guards — mark a
  record `PENDING` during the saga so other operations know it's in flight and don't act on the
  intermediate state (e.g. an order in `PENDING` can't be cancelled by another flow until the saga
  resolves). This re-introduces *some* isolation at the application level.
- **Handle the "can't compensate" case:** some actions are hard to undo (an email was sent, a missile was
  launched). Order steps so **irreversible/hard-to-compensate actions come last** (after everything that
  *can* fail has succeeded), or make them reservations (TCC).

### 4.6 The best distributed transaction is no distributed transaction

The strongest advice, echoing [Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md): **design so
the transaction doesn't cross a boundary in the first place.** Most "distributed transaction" needs are
self-inflicted by a service/shard split that put related data on opposite sides. Mitigations, in order of
preference:
1. **Keep the transaction within one service/shard** by co-locating the data it touches (shard by
   `user_id` so a user's operations are local; keep an aggregate in one service,
   [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)). Then it's ordinary ACID — no
   distributed transaction at all.
2. **Use the outbox** to do the local write *and* reliably emit events
   ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) — the foundation of choreographed sagas.
3. **Saga** (orchestrated, with compensations + idempotency + semantic locks) when the operation genuinely
   spans services.
4. **2PC / TCC** only when you truly need atomic commit across participants and can accept the cost
   (often payments/booking, where TCC's authorize/capture is natural).

> The mature stance: **avoid distributed transactions by design; when unavoidable, prefer sagas; use 2PC
> rarely and TCC where reservations fit.** Atomicity across services is expensive — the cheapest version is
> the one you engineered away.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One database → use **normal ACID transactions**. No distributed transactions exist. Keep it that way as long as possible. | Splitting into services/shards puts related data across boundaries → multi-step ops lose atomicity. |
| 🟡 **Growth** | 100s–1,000s req/s | Avoid distributed transactions by **co-locating** data; where a flow spans systems, use the **outbox** + a simple **choreographed saga** with compensations; make steps idempotent. | Saga complexity (compensation logic, no isolation); choreography becoming an implicit tangle; partial failures. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Orchestrated sagas** (Temporal/Step Functions/custom state machines) for complex workflows; semantic locks for the isolation gap; TCC for payments/booking; reserve 2PC for the rare must-be-atomic case. | Observability of long-running sagas; compensation failures; isolation anomalies from concurrent sagas. |
| 🔴 **Hyperscale** | global, millions QPS | Saga orchestration as a platform; distributed SQL (Spanner/CockroachDB) provides cross-shard ACID via 2PC-over-consensus *internally* where needed; design relentlessly to keep transactions single-shard/single-service. | Global atomicity vs latency/availability; the cost of cross-region commit; workflow state at scale. |

## 6. Trade-offs & decision guide

- **2PC vs saga (the core choice).** 2PC = true atomicity + isolation, but **blocking** (coordinator SPOF
  freezes participants holding locks), slow, and availability = product of participants. Saga = available,
  decoupled, non-blocking, but **no isolation** (intermediate state visible) and **eventual consistency**
  via compensations you must design. **Default to sagas across services; avoid 2PC.**
- **Choreography vs orchestration (sagas).** Choreography = simple, decentralized, but the workflow is
  *implicit* and hard to follow/debug as it grows. Orchestration = explicit, observable, manageable state
  machine, but a coordinator to build/run. **Prefer orchestration for anything non-trivial.**
- **TCC vs saga.** TCC's reservations give better isolation (resources held as `reserved`) and natural fit
  for authorize/capture flows, at the cost of designing Try/Confirm/Cancel for every step. Use it where
  reservations are natural (payments, bookings, inventory).
- **Atomicity vs availability/latency.** Strong cross-service atomicity (2PC) costs availability and
  latency; sagas trade atomicity-with-isolation for availability and decoupling. Match to whether a
  transiently-visible intermediate state is acceptable.
- **Distributed transaction vs design-around.** The cheapest, fastest, most reliable distributed
  transaction is the one you **avoid** by co-locating data. Always try this first.

**Decision guide:**
1. Can you keep the operation **within one service/shard** (co-locate data)? → do that → **normal ACID**,
   no distributed transaction.
2. Spans services and you can tolerate brief, compensable intermediate states? → **orchestrated saga** +
   outbox + idempotent steps + semantic locks.
3. Natural reserve→confirm semantics (payments/booking)? → **TCC.**
4. Truly need atomic commit across participants and can accept blocking/latency? → **2PC** (ideally with a
   consensus-backed coordinator) — rarely.
5. **Always:** idempotent steps/compensations; put irreversible actions last; make compensations
   retryable.

## 7. Failure modes & war stories

- **2PC coordinator crash froze everything.** A team used XA/2PC across services; the coordinator crashed
  after the prepare phase, leaving every participant **holding locks**, unable to commit or abort. The
  databases blocked, connection pools filled, and the whole system stalled until the coordinator was
  recovered. The textbook 2PC blocking failure — and why most teams abandoned cross-service 2PC for sagas.
- **Dual-write masquerading as a transaction.** A "place order" did three sequential writes to three
  services with no protocol, assuming all-or-nothing; a mid-sequence failure charged a customer for an
  order that was never created (and never refunded). A saga (charge → on later failure, **compensate** with
  a refund) made it consistent ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Compensation that couldn't run.** A saga sent a confirmation email as step 2, then step 3 failed and it
  tried to "compensate" — but you can't un-send an email. Reordering so the irreversible action (email) ran
  **last**, after all failable steps succeeded, fixed it. Order steps by reversibility.
- **No isolation → acted on phantom state.** During an order saga, inventory was reserved (step 1); another
  process saw the reservation and made a decision; then the saga failed and compensated, releasing the
  inventory — leaving the other process having acted on a state that "never existed." A **semantic lock**
  (`PENDING` status) signaling "in flight, don't act yet" closed the gap.
- **Non-idempotent compensation double-refunded.** A refund compensation wasn't idempotent; an
  at-least-once retry ran it twice and refunded the customer **twice**. Keying compensations on the saga ID
  (idempotent) fixed it — at-least-once messaging *requires* idempotency
  ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Choreography spaghetti.** A choreographed saga grew to a dozen services reacting to each other's
  events; nobody could see or debug the end-to-end flow, and a cyclic event dependency caused an infinite
  loop. Migrating to an **orchestrated** saga (explicit state machine) restored visibility and control.
- **Distributed transaction that shouldn't have existed.** A team built an elaborate 2-service saga for an
  operation whose two pieces of data *should* have lived in one service; co-locating the data eliminated the
  saga entirely. The best distributed transaction is the one you design away.

## 8. Summary & cheat sheet

- **Single-node ACID doesn't extend across services/databases** — there's no shared transaction, so
  multi-step cross-system operations need a protocol (or they become the **dual-write** corruption bug,
  [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **2PC (prepare/commit via a coordinator)** is **correct (atomic + isolated)** but **blocking** — a
  coordinator crash after prepare leaves participants stuck **holding locks** — plus slow and
  availability = product of participants. **Most architectures avoid cross-service 2PC.**
- **Saga** = a sequence of **local** transactions with **compensating** transactions to semantically undo
  on failure. Non-blocking, available, decoupled — but **NO isolation** (intermediate state visible) and
  **eventually consistent**. **The pragmatic default.** Styles: **choreography** (events, implicit, simple)
  vs **orchestration** (central state machine, explicit, preferred for complex).
- **TCC (Try-Confirm-Cancel)** = reservation-based middle ground (authorize→capture); better isolation than
  a plain saga, natural for payments/booking.
- **Make sagas safe:** **idempotent** steps + compensations (keyed on saga ID), **retryable** compensations,
  **semantic locks** (`PENDING`) for the isolation gap, and put **irreversible actions last**.
- **Best practice: avoid distributed transactions by design** — co-locate data so the operation stays
  **single-service/single-shard** (ordinary ACID). When unavoidable: **prefer sagas**, use **TCC** for
  reservations, **2PC** rarely.

### Quick card

```
across services/DBs there is NO shared transaction → multi-step op needs a protocol (else dual-write corruption Ch30).
2PC: coordinator PREPARE (all vote yes, lock, durably ready) → COMMIT/ABORT. correct + isolated BUT BLOCKING (coordinator crash post-prepare = participants stuck holding locks), slow, avail = product. → AVOID across services.
SAGA: sequence of LOCAL txns + COMPENSATING txns (refund/release) on failure. non-blocking, available, NO ISOLATION (intermediate state visible), eventually consistent. DEFAULT.
   choreography (events, implicit, simple) vs ORCHESTRATION (central state machine, explicit — prefer for complex)
TCC: Try (reserve) → Confirm | Cancel. reservation-based, better isolation, natural for payments/booking.
safe saga: idempotent steps+compensations (saga-id keyed) · retryable compensations · semantic lock (PENDING) · irreversible actions LAST.
BEST: avoid distributed txn — CO-LOCATE data → single-service/shard ACID. prefer saga > TCC > 2PC.
```

## 9. Further reading

- Chris Richardson, *microservices.io* — "Saga," "Transactional Outbox," and "Saga orchestration vs
  choreography"; plus his book *Microservices Patterns*. The canonical practical reference.
- Garcia-Molina & Salem, *"Sagas"* (1987) — the original saga paper.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 9 on 2PC, XA, and atomic commit; why 2PC blocks.
- Pat Helland, *"Life Beyond Distributed Transactions: An Apostate's Opinion"* — the influential argument
  for avoiding distributed transactions by design.
- Temporal / AWS Step Functions / Camunda docs — production saga orchestration engines.
- Next: [Ch 36 — Quorums, Anti-Entropy & CRDTs](ch36-quorums-and-crdts.md), the other path to consistency
  without a coordinator — leaderless replication and conflict-free data.

---
_Part: VII - Distributed Systems Theory | Prev: [Ch 34 — Time, Clocks & Ordering](ch34-time-clocks-ordering.md) | Next: [Ch 36 — Quorums, Anti-Entropy & CRDTs](ch36-quorums-and-crdts.md) | [Index](../../README.md)_
