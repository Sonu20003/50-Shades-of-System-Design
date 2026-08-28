---
type: chapter
chapter: 39
part: "VIII - Asynchronous & Event-Driven Systems"
title: "Event-Driven Architecture, Event Sourcing & CQRS"
slug: eda-event-sourcing-cqrs
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [the-log-kafka, cdc-and-outbox, data-modeling-for-scale]
---

# Chapter 39 - Event-Driven Architecture, Event Sourcing & CQRS

> **The one-line promise:** After this chapter you'll understand event-driven architecture (services
> reacting to events instead of calling each other), **event sourcing** (storing the sequence of changes
> as the source of truth instead of just current state), and **CQRS** (separating the write model from
> read models) — three powerful, often-misused patterns, and the discipline to know when their payoff is
> worth their very real cost.

---

## 1. Why this matters

The log ([Ch 38](ch38-the-log-kafka.md)) is a tool; this chapter is about the **architectures** you build
with it — and they're some of the most powerful *and* most over-applied ideas in the field. They sit on a
spectrum of increasing ambition and cost:

- **Event-Driven Architecture (EDA):** services emit **events** ("OrderPlaced") and others **react**,
  instead of directly calling each other. This decouples services in time and knowledge — the order service
  doesn't know or care that email, inventory, and analytics react to its events. It's the natural
  architecture once you have a log/broker, and it powers loosely-coupled microservices.
- **Event Sourcing:** instead of storing only the *current state* (a row that says `balance = 100`), store
  the **full sequence of events** that produced it (`Deposited 50`, `Deposited 70`, `Withdrew 20`) and
  derive current state by replaying them. You get a perfect audit log, time travel, and the ability to build
  any view of the data — at the cost of significant complexity.
- **CQRS (Command Query Responsibility Segregation):** use **different models for writes and reads** — a
  write model optimized for correctness/commands, and one or more read models (projections) optimized for
  each query pattern, kept in sync via events.

These patterns can be transformative for the *right* problems (audit-critical domains, complex read/write
asymmetry, event-native domains) and a catastrophic source of accidental complexity for the *wrong* ones (a
simple CRUD app that didn't need any of it). The honest framing — which this chapter insists on — is that
**they are powerful, advanced patterns with steep costs, and the default answer for most systems is to NOT
use them.** Knowing them, and knowing *when not to reach for them*, is the mark of judgment
([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)). Difficulty 4 because the patterns are
subtle and the failure mode is over-engineering.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **event-driven architecture** and **events vs commands** (and "events as facts").
- [ ] Compare **event notification, event-carried state transfer, and event sourcing**.
- [ ] Explain **event sourcing**: events as the source of truth, deriving state by replay, snapshots, and its costs.
- [ ] Explain **CQRS**: separating write and read models, projections, and eventual consistency between them.
- [ ] Reason about the hard problems: **schema/event evolution, eventual consistency, debugging, GDPR/deletion**.
- [ ] Decide *when* these patterns are worth it — and (usually) when they're not.

## 3. Core concepts

- **Event** — an immutable record of **something that happened** (past tense, a fact): `OrderPlaced`,
  `PaymentReceived`. Events are facts; you don't reject a fact.
- **Command** — a **request to do something** (imperative, may be rejected): `PlaceOrder`. Commands cause
  events.
- **Event-Driven Architecture (EDA)** — components communicate by **producing and reacting to events** via a
  broker/log, rather than direct synchronous calls.
- **Event notification** — a thin event ("OrderPlaced", id only) telling others *something happened*; they
  call back for details.
- **Event-carried state transfer** — events carry enough **data** that consumers don't need to call back
  (decouples further, at the cost of bigger events/duplication).
- **Event sourcing** — persisting the **sequence of events** as the system of record; current state is a
  **left-fold** (replay) of events. Contrast: state-oriented persistence stores only current state.
- **Snapshot** — a periodically-saved current state so you don't replay *all* events from the beginning.
- **CQRS** — **C**ommand **Q**uery **R**esponsibility **S**egregation: separate **write model** (handles
  commands) from **read model(s)** (projections optimized per query), synced via events.
- **Projection / read model / materialized view** — a derived, query-optimized view built by consuming
  events ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).

## 4. Deep dive

### 4.1 Event-driven architecture: react, don't call

In a **request-driven** system, the order service *calls* the email service, the inventory service, the
analytics service — it must know about all of them, wait for them, and handle their failures
([Ch 2](../01-foundations/ch02-requirements-and-slos.md)'s series availability). In an **event-driven**
system, the order service just emits `OrderPlaced` to the log; consumers **react**:

```mermaid
flowchart LR
    subgraph RD["Request-driven (coupled)"]
      O1[Order svc] --> E1[Email] & I1[Inventory] & A1[Analytics]
    end
    subgraph ED["Event-driven (decoupled)"]
      O2[Order svc] -->|OrderPlaced| L[(log/broker)]
      L --> E2[Email] & I2[Inventory] & A2[Analytics]
    end
```

Benefits: the producer **doesn't know its consumers** (add a new reactor — fraud detection, loyalty points —
without touching the order service), services are decoupled in **time** and **failure**
([Ch 37](ch37-message-queues-and-brokers.md)), and the system is extensible. Costs: the flow becomes
**implicit** (no single place shows "what happens when an order is placed" — you trace it through events),
**eventual consistency** ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)), and **harder
debugging/observability** (distributed tracing across async hops is essential,
[Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

**Events vs commands** is a distinction worth getting right: a **command** is a *request* ("PlaceOrder") that
can be **rejected** and is directed at one handler; an **event** is a *fact* ("OrderPlaced") that already
happened, can't be rejected, and may have many reactors. EDA is built on **events** (facts that fan out).
And a key design axis is how much data events carry — **event notification** (thin, id-only; consumers call
back) decouples less but keeps events small; **event-carried state transfer** (fat events with the data)
decouples more (consumers need no callback) at the cost of bigger events and some data duplication. Most
systems mix both.

### 4.2 Event sourcing: store the changes, not the state

The radical idea. Traditional persistence stores **current state** and *overwrites* it on each change — so
the history is lost (you know the balance is 100, not how it got there). **Event sourcing** stores the
**append-only sequence of events** as the system of record, and derives current state by **replaying** them:

```
State-oriented (overwrite):        Event-sourced (append events):
  account: { balance: 100 }          [Deposited 50] [Deposited 70] [Withdrew 20]
  (history lost)                     current balance = fold(+50,+70,-20) = 100  (history KEPT)
```

What you gain:
- **Perfect audit log / history.** Every change is recorded immutably — *why* the state is what it is, who
  did what, when. Invaluable for finance, compliance, audit-critical domains.
- **Time travel.** Reconstruct the state *as of any point in time* by replaying up to that event — for
  debugging ("what did the user see at 3pm?"), analytics, or legal.
- **Rebuild any view.** Since events are the truth, you can build **new read models** retroactively by
  replaying history through new logic ([Ch 38](ch38-the-log-kafka.md)'s replay) — you're not limited to the
  views you thought of up front.
- **Natural fit for event-driven** — the events you store are the events you publish.

What it costs (be honest — these are steep):
- **Replaying all events is slow** as history grows → you need **snapshots** (periodically save current
  state, replay only events since the last snapshot).
- **Querying current state is awkward** — "give me all accounts with balance > 100" can't read a row; you
  need a derived read model (→ CQRS, §4.3). Event stores are great for *writes/audit*, poor for *ad-hoc
  queries*.
- **Schema/event evolution is hard.** Events are immutable and kept *forever*; when your event shape
  changes, old events still exist in the old shape. You must version events and handle every historical
  version on replay (upcasting) — a permanent tax.
- **Deleting data is hard (GDPR).** "The right to be forgotten" collides with an immutable, append-only,
  forever log. You need crypto-shredding (delete the key) or special handling — a genuine legal/engineering
  headache.
- **Higher cognitive complexity** — the whole team must think in events, not rows.

### 4.3 CQRS: separate the write and read models

Often paired with event sourcing but **independent** of it. The insight: the model that's best for
**writing** (enforcing invariants, processing commands, normalized) is often *not* the model that's best for
**reading** (denormalized, query-shaped, per-use-case — [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)).
**CQRS** stops forcing one model to do both:

```mermaid
flowchart LR
    CMD[Command] --> W["Write model<br/>(handle command, enforce invariants)"]
    W -->|emit events| L[(event log)]
    L --> P1["Read model 1<br/>(e.g. order summary)"]
    L --> P2["Read model 2<br/>(e.g. search index)"]
    L --> P3["Read model 3<br/>(e.g. analytics)"]
    Q1[Query] --> P1
    Q2[Query] --> P2
```

- The **write side** handles commands and produces events (often event-sourced, but can be a normal DB +
  outbox, [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Read models (projections)** are built by consuming those events — each shaped and stored optimally for
  *its* query pattern (a summary table, an Elasticsearch index [Ch 31](../06-scaling-data/ch31-search-at-scale.md),
  a cache, a graph). You can have **many**, each independently scalable.
- The write and read sides scale **independently** (read-heavy apps scale reads without touching writes) —
  and you can add a new read model anytime by replaying events.

The unavoidable cost: **the read models lag the write model** (eventual consistency between them) — a user
who writes then immediately queries the read side may not see their change ("it didn't save",
[Ch 26](../06-scaling-data/ch26-replication.md)). You handle it with read-your-writes routing, UI hints, or
accepting the window. CQRS also **doubles the moving parts** (separate models, projection pipelines, sync) —
worth it for genuine read/write asymmetry and scale, overkill for simple CRUD.

> **Crucial clarification (people conflate these):** CQRS ≠ event sourcing. You can do **CQRS without event
> sourcing** (a normal write DB + CDC/outbox feeding read models — extremely common and pragmatic) and
> **event sourcing without CQRS** (rare/awkward). They compose well but are separate decisions. The
> lightweight, common version is "normalized write DB + denormalized read models synced by events" — which
> you already met as the pattern in [Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md) and
> [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md). Full event sourcing is the heavyweight option.

### 4.4 The hard problems (why these patterns are advanced)

All three patterns share a set of genuinely hard challenges you must be ready for:
- **Eventual consistency everywhere.** Reactors lag, read models lag — the system is consistent *eventually*.
  Your UX and correctness must tolerate the window ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Event/schema evolution.** Events live forever; you'll version them and handle old shapes on replay
  (upcasting). A schema registry helps; backward compatibility is a discipline, not an option.
- **Debugging & observability.** "Why is this order stuck?" means tracing a chain of async events across
  services — impossible without **distributed tracing**, correlation IDs, and good event
  observability ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).
- **Idempotency & ordering.** At-least-once delivery means reactors/projections must be **idempotent** and
  handle per-key ordering ([Ch 37–38](ch37-message-queues-and-brokers.md), [Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Deletion / privacy (GDPR).** Immutable event logs vs "delete my data" — crypto-shredding or careful
  design required.
- **Rebuild/replay safety.** Replaying to rebuild a read model must **not** re-trigger external side-effects
  (the "re-sent all the emails" disaster, [Ch 38](ch38-the-log-kafka.md)).

### 4.5 When to use these — and when emphatically not

The disciplined decision, in increasing order of cost/justification:

- **EDA:** reach for it when you have **multiple services reacting to the same business events**, want loose
  coupling/extensibility, or need to absorb spikes/decouple failure. Reasonable as a *default* for
  inter-service communication at scale — but keep flows traceable.
- **CQRS (lightweight: write DB + event-synced read models):** reach for it when **read and write patterns
  genuinely diverge** (very different shapes/scales), you have **many read views** of the same data, or
  read load dwarfs write load. The lightweight version (CDC/outbox → projections,
  [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) is pragmatic and common.
- **Event Sourcing (full):** reach for it only when you have a **strong, specific need** for the *history
  itself* — audit/compliance (finance, healthcare, ledgers), temporal queries, or an inherently
  event-native domain (and your team is ready for the complexity). For a typical CRUD app, **event sourcing
  is over-engineering** — the classic mistake.

> **The mature default:** start with a **boring CRUD service + a normal database**
> ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md), [Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)).
> Add **EDA** when services need to react to events. Add **lightweight CQRS** (event-synced read models) when
> read/write patterns diverge. Reach for **full event sourcing** only when the *history* is itself a
> first-class requirement. Each step up buys power and bills you in complexity — climb only when the pain is
> real ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | **CRUD + one database.** No EDA, no CQRS, no event sourcing — they're pure over-engineering here. Store current state, query it directly. | Multiple services/side-effects need to react to changes; read patterns start diverging. |
| 🟡 **Growth** | 100s–1,000s req/s | Introduce **EDA** for side-effects (emit events via outbox, services react, [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). Maybe **lightweight CQRS** (a denormalized read model / search index synced from events). Still a normal write DB. | Eventual-consistency UX; many read models; event schema evolution; debugging async flows. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Mature EDA on Kafka; **CQRS** with multiple independently-scaled read models (projections); event sourcing **for the specific domains that need history** (ledgers, audit); schema registry; distributed tracing; idempotent projections. | Schema evolution at scale, GDPR/deletion, projection rebuild safety, eventual-consistency reasoning across many views. |
| 🔴 **Hyperscale** | global, millions QPS | Event-native architecture: the log is the backbone, services react to events, read models are projections rebuilt from the log, event sourcing where history is core; stream processing ([Ch 40](ch40-stream-processing.md)) builds/maintains projections. | Governance/lineage of events at scale, global ordering/consistency, the operational weight of an event-native estate. |

## 6. Trade-offs & decision guide

- **Request-driven vs event-driven.** Request-driven = explicit flow, immediately consistent, simple to
  trace, but coupled (knowledge, latency, failure). Event-driven = decoupled, extensible, spike-absorbing,
  but implicit flow, eventually consistent, harder to debug. Use EDA where reaction/decoupling/extensibility
  matter; keep must-be-immediate, must-be-traceable flows request-driven.
- **State-oriented vs event-sourced persistence.** State = simple, query-friendly, but no history (overwrite
  loses the past). Event-sourced = perfect audit/time-travel/rebuildable views, but slow current-state
  queries (needs CQRS read models + snapshots), hard schema evolution, hard deletion, high complexity. **Only
  event-source where history is a real requirement.**
- **One model vs CQRS.** One model is simplest; CQRS fits divergent read/write patterns and independent
  scaling but doubles moving parts and adds read-model lag. Use the **lightweight** CQRS (write DB + event-
  synced read models) before full event sourcing.
- **Event notification vs state transfer.** Thin events = small, but consumers call back (more coupling/
  load); fat events = self-contained (more decoupling) but bigger/duplicated data. Mix per event.
- **Power vs complexity (the meta-trade).** All three patterns trade dramatic power (decoupling, audit,
  flexible reads) for dramatic complexity (eventual consistency, evolution, debugging, deletion). **The
  default for most systems is NOT to use them** — adopt each only on a specific, justified need.

**Decision guide:**
1. Simple app, current state, direct queries? → **plain CRUD + a DB.** Don't event-source or CQRS.
2. Multiple services need to **react** to business events / want loose coupling? → **EDA** (events via
   outbox, [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
3. Read and write patterns **genuinely diverge** / many read views / read ≫ write? → **lightweight CQRS**
   (write DB + event-synced read models).
4. You need the **history itself** (audit, compliance, time-travel, event-native domain) and the team can
   bear the cost? → **event sourcing** (+ snapshots, + CQRS read models). Otherwise **don't**.
5. **Always** (if you adopt these): idempotent reactors/projections, event versioning, distributed tracing,
   replay-without-side-effects, a GDPR/deletion plan.

## 7. Failure modes & war stories

- **Event sourcing a CRUD app (the classic over-engineering).** A team event-sourced a straightforward
  admin/CRUD product because it was "modern"; they spent months on snapshots, projections, event versioning,
  and eventual-consistency bugs to build something a single Postgres table would have done in a week. Event
  sourcing's power was all cost and no benefit for a domain with no need for history. The defining mistake of
  this chapter.
- **CQRS read-model lag confused users.** A user updated their profile (write model) and immediately viewed
  it (read model), which hadn't caught up → "my change didn't save." They re-submitted, sometimes
  duplicating. Read-your-writes handling (read the write side briefly after a write, or UI optimism) was
  needed — eventual consistency between models is inherent to CQRS
  ([Ch 26](../06-scaling-data/ch26-replication.md)).
- **Schema evolution hell.** An event-sourced system changed an event's shape; millions of old events in the
  old shape still had to be replayed to rebuild state, and the new code crashed on them. Without event
  versioning/upcasting from day one, evolving immutable forever-events became a nightmare.
- **GDPR vs the immutable log.** A "right to be forgotten" request hit an append-only event store that, by
  design, never deletes; there was no way to remove the user's data from history. They had to retrofit
  crypto-shredding (encrypt per-user, delete the key). Plan deletion *before* you event-source.
- **Replay re-fired side-effects.** Rebuilding a read model by replaying events also re-ran the consumer's
  side-effects (emails, payments), causing real-world duplicate actions
  ([Ch 38](ch38-the-log-kafka.md)). Projections must be pure state-builders; side-effects must be guarded or
  separated.
- **The implicit-flow debugging black hole.** An event-driven system had no distributed tracing; when an
  order got "stuck," nobody could see the chain of events across services, and diagnosis took days. EDA
  *requires* tracing/correlation IDs and event observability to be operable
  ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

## 8. Summary & cheat sheet

- Three patterns on a spectrum of power and cost — **default for most systems is NOT to use them.**
- **Event-Driven Architecture (EDA):** services emit **events (facts, past-tense)** and others **react**,
  instead of direct calls → decoupling (knowledge/time/failure), extensibility, spike absorption — at the
  cost of **implicit flow, eventual consistency, harder debugging.** **Events vs commands:** event = fact
  (can't reject, fans out); command = request (can reject, one handler). Events carry data via **notification
  (thin)** or **state transfer (fat)**.
- **Event Sourcing:** store the **append-only sequence of events** as the source of truth; derive state by
  **replay** (with **snapshots**). Gains: **audit log, time travel, rebuildable views.** Costs: slow
  current-state queries (needs CQRS), **hard schema evolution** (immutable forever-events → versioning/
  upcasting), **hard deletion (GDPR)**, high complexity. **Only where history itself is a requirement.**
- **CQRS:** separate **write model** (commands/invariants) from **read models/projections** (query-shaped,
  many, independently scaled), synced via events → fits divergent read/write patterns + read scaling, at the
  cost of **doubled parts + read-model lag** (eventual consistency). **CQRS ≠ event sourcing** — the
  lightweight, common version is **write DB + event-synced (CDC/outbox) read models**
  ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Hard problems** (for all): eventual consistency, event/schema evolution, debugging (need **distributed
  tracing**), idempotency/ordering, GDPR deletion, replay-without-side-effects.
- **Adoption ladder:** CRUD+DB → **EDA** (services react) → **lightweight CQRS** (diverging reads) → **full
  event sourcing** (history is core). Climb only on a real, specific need.

### Quick card

```
spectrum (power↑ cost↑): CRUD+DB → EDA → lightweight CQRS → full EVENT SOURCING. default = DON'T use the advanced ones.
EDA: emit EVENTS (facts, past tense), others REACT (not direct calls) → decouple + extend + absorb spikes; cost = implicit flow + eventual consistency + hard debug. event=fact(can't reject,fan-out) vs command=request(reject,1 handler). thin notification vs fat state-transfer.
EVENT SOURCING: store EVENTS (append-only) as truth, state = REPLAY (+ snapshots). gain: AUDIT + time-travel + rebuildable views. cost: slow state queries (→CQRS), schema evolution (immutable forever → versioning/upcasting), GDPR deletion, complexity. ONLY where HISTORY is required.
CQRS: write model (commands/invariants) ⟂ read models/projections (query-shaped, many, scale independently) synced by events. cost = 2× parts + READ-MODEL LAG. CQRS ≠ event sourcing → lightweight = write DB + CDC/outbox → read models.
hard for all: eventual consistency · event/schema evolution · DISTRIBUTED TRACING to debug · idempotent projections · GDPR · replay without re-firing side-effects.
```

## 9. Further reading

- Martin Fowler — "Event-Driven Architecture," "Event Sourcing," "CQRS," and "What do you mean by Event-
  Driven?" articles. The clearest conceptual treatment; start here.
- Greg Young — talks on CQRS and event sourcing (he popularized both); "CQRS Documents."
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 11 (event streams, change capture, deriving state
  from logs) — the systems view.
- Chris Richardson, *microservices.io* — "Event Sourcing," "CQRS," and the saga/outbox patterns they pair
  with ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md), [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)).
- "When to use (and not use) event sourcing" essays — the over-engineering caution, expanded.
- Next: [Ch 40 — Stream Processing](ch40-stream-processing.md), how to compute over these event streams in
  real time (and build the projections CQRS needs).

---
_Part: VIII - Asynchronous & Event-Driven Systems | Prev: [Ch 38 — The Log: Apache Kafka Deep Dive](ch38-the-log-kafka.md) | Next: [Ch 40 — Stream Processing](ch40-stream-processing.md) | [Index](../../README.md)_
