---
type: chapter
chapter: 45
part: "X - Architecture & Delivery"
title: "Monolith, Microservices & the Modular Monolith"
slug: monolith-vs-microservices
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [discipline-of-system-design, polyglot-and-federation, distributed-transactions]
---

# Chapter 45 - Monolith, Microservices & the Modular Monolith

> **The one-line promise:** After this chapter you'll be able to choose between a monolith,
> microservices, and the modular monolith based on the *real* trade-off (which is organizational, not
> technical), recognize that microservices solve a *team-scaling* problem at the cost of *every*
> distributed-systems problem in this book, and know why "start with a modular monolith" is the right
> default.

---

## 1. Why this matters

This is the most over-debated, most cargo-culted architectural decision in the industry, and getting it
wrong is expensive in *both* directions. Chapter 1 opened the whole book with the story of a 30-req/s startup
that rebuilt its monolith into 40 microservices and nearly died of the resulting complexity — solving a
problem it didn't have. This chapter is where we settle that argument properly, because the microservices
hype caused enormous, real damage: countless teams adopted them because "that's how you scale" or "that's
what Netflix does," inherited distributed transactions, eventual consistency, network failures, and a 40-way
on-call rotation — for an app that a single well-organized monolith would have served faster and more
reliably.

The crucial, liberating insight: **microservices are not primarily a *technical* scaling solution — they're
an *organizational* scaling solution.** A monolith scales *technically* almost as far as you'll ever need (you
can run many copies of a monolith behind a load balancer — [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
What a monolith *doesn't* scale well is **teams**: when 200 engineers all commit to one codebase and deploy
together, they step on each other, and coordination grinds development to a halt. Microservices let many
teams own and deploy their pieces *independently* — that's the real benefit, and it's worth a lot *if you
have many teams*. But you pay for it by turning **every in-process function call into a network call** subject
to all of Parts VI–IX (partial failure, distributed transactions [Ch 35](../07-distributed-theory/ch35-distributed-transactions.md),
data consistency [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md), the works). This chapter is how to make
that trade with eyes open — and why the **modular monolith** is the underrated default that gives you most of
the benefit without most of the cost.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Define **monolith**, **microservices**, and **modular monolith**, and their real trade-offs.
- [ ] Explain why the microservices trade-off is fundamentally **organizational** (team autonomy), not technical scaling.
- [ ] List the costs microservices impose (the whole distributed-systems tax) and when they're worth it.
- [ ] Apply **Conway's Law** and **"start with a monolith"** as defaults.
- [ ] Recognize good service boundaries (bounded contexts / domain-driven design) and the data-decomposition problem.
- [ ] Decide which architecture fits a given team size, scale, and stage.

## 3. Core concepts

- **Monolith** — a single deployable application containing all functionality; one codebase, one deploy, one
  process (replicated for scale).
- **Microservices** — an application built as many small, **independently deployable** services, each owning
  a business capability and its own data, communicating over the network.
- **Modular monolith** — a single deployable, but internally organized into **well-bounded, decoupled
  modules** with enforced boundaries — monolith deployment simplicity + microservice-like internal structure.
- **Distributed monolith** — the worst of both: services that are *physically* separate but *tightly coupled*
  (deploy together, share a database, chained sync calls) — microservice costs without the benefits.
- **Bounded context** (DDD) — a clear boundary within which a domain model is consistent; the natural seam for
  a service or module.
- **Conway's Law** — "organizations design systems that mirror their communication structure"; your
  architecture will reflect your org chart whether you plan it or not.
- **Independent deployability** — the ability to deploy one service without coordinating with others; the core
  benefit of microservices.

## 4. Deep dive

### 4.1 The three architectures

```
MONOLITH                    MODULAR MONOLITH              MICROSERVICES
┌───────────────────┐       ┌───────────────────┐        ┌────┐ ┌────┐ ┌────┐
│ users orders pay  │       │[users][orders][pay]│        │users│ │orders│ │pay│
│ (tangled together) │       │ clear module bounds│        └─┬──┘ └──┬──┘ └─┬─┘
│   one DB           │       │   one DB (or schemas)        DB    DB     DB
└───────────────────┘       └───────────────────┘        (network between all)
 one deploy, in-process     one deploy, decoupled         many deploys, over network
```

- **Monolith:** everything in one codebase/deploy. Functions call each other **in-process** (nanoseconds,
  [Ch 4](../01-foundations/ch04-life-of-a-request.md)); one database with real transactions
  ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)). Simple to build, test, deploy, and debug —
  *until* the codebase and team grow large and it becomes a tangled "big ball of mud" where everything depends
  on everything.
- **Microservices:** many independently-deployable services, each owning a capability **and its own data**
  ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)'s database-per-service). Teams deploy
  independently; services scale/choose-tech independently. But calls are now **network calls**, and
  cross-service operations need sagas ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)) and
  events ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Modular monolith:** a single deploy (in-process calls, one database, real transactions — monolith
  simplicity) but internally **strictly modular** — clear bounded contexts, enforced module boundaries
  (modules talk through defined interfaces, not each other's internals/tables). You get organization and
  decoupling *without* the network. The underrated middle ground.

### 4.2 The real trade-off is organizational

Here's the reframing that cuts through the hype. Ask: *what does each architecture actually scale?*

- **Technical scale:** a monolith scales technically nearly as far as you need — run N copies behind a load
  balancer ([Ch 7–8](../02-scaling-compute/ch07-vertical-vs-horizontal.md)); the bottleneck is the *data
  tier*, which sharding/replication (Part VI) addresses **regardless of monolith vs micro**. *Microservices
  don't make your database scale better.* Stack Overflow served billions of requests on a handful of monolith
  servers. **Technical scaling rarely requires microservices.**
- **Organizational scale:** a monolith scales *teams* poorly. When 200 engineers share one codebase and one
  deploy pipeline, they collide — merge conflicts, coordinated releases, one team's bug blocking everyone's
  deploy, fear of changing shared code. **This** is what microservices fix: each team owns a service, deploys
  on its own schedule, and is insulated from others' changes. **Independent deployability** is the prize.

So the honest framing: **microservices trade technical simplicity for organizational autonomy.** They're
worth it when you have **many teams** that need to move independently — a real, valuable benefit at, say,
50–100+ engineers. They're *not* worth it for a small team that can comfortably share a monolith, because you
pay the full distributed-systems tax (§4.3) for an autonomy you don't need.

> **Conway's Law** makes this concrete: your system *will* mirror your org structure. If you have one small
> team, a monolith mirrors you naturally; if you have many autonomous teams, the system will fracture along
> team lines anyway — so design the boundaries deliberately (the **inverse Conway maneuver**: structure teams
> to get the architecture you want).

### 4.3 The microservices tax: every problem in this book

When you split a monolith into services, every in-process function call that crosses a service boundary
becomes a **network call** — and inherits *everything*:
- **Network failure & latency:** calls can fail, hang, or be slow ([Ch 4](../01-foundations/ch04-life-of-a-request.md));
  you need timeouts, retries, circuit breakers, bulkheads ([Ch 43–44](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Distributed transactions:** an operation spanning services loses single-node ACID → **sagas** with
  compensation ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)). The hardest tax.
- **Data consistency:** each service owns its data; no cross-service joins or transactions → **events/CDC** to
  sync ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)), eventual consistency everywhere
  ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Operational complexity:** many deploys, service discovery ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md)),
  a service mesh ([Ch 46](ch46-service-comms-and-mesh.md)), distributed tracing to debug a request across
  services ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)), N on-call rotations.
- **Testing:** end-to-end testing across services is hard; you need contract testing and good observability.
- **Performance:** a request that was N in-process calls is now N network round-trips (the fan-out latency of
  [Ch 2](../01-foundations/ch02-requirements-and-slos.md)).

That's a staggering bill — essentially **the entire second half of this book becomes mandatory**. It's worth
paying *only* when the organizational benefit (team autonomy at scale) exceeds it. For most systems, most of
the time, it doesn't.

### 4.4 The modular monolith: the underrated default

The false dichotomy is "messy monolith vs microservices." The third option — **modular monolith** — captures
most of the benefit of both:
- **Like a monolith:** one deployable, in-process calls (fast), one database with **real ACID transactions**
  (no sagas!), simple to test/debug/deploy, no network/distributed-systems tax.
- **Like microservices:** internally organized into **strict, well-bounded modules** (bounded contexts) with
  **enforced boundaries** — module A can't reach into module B's internals or tables; they communicate through
  defined interfaces. This keeps the code decoupled and *ready to extract* into a service later if a specific
  module genuinely needs independent scaling/deployment.

The discipline that makes it work: **enforce the boundaries** (separate schemas/modules, architecture tests
that fail the build if module A imports module B's internals, no shared tables across modules). A modular
monolith that *isn't* enforced just rots back into a big ball of mud. Done right, it gives you clean
architecture and the *option* to split later — **extracting a well-bounded module into a microservice is
easy; untangling a big ball of mud is not.** This is why the modern, mature default is **"start with a modular
monolith; extract services only when a specific module's team/scale needs justify it."**

### 4.5 Finding service boundaries (when you do split)

If you do go to microservices, *where* you draw the lines is everything — and the #1 way it goes wrong is
splitting by **technical layer** (a "database service," a "UI service") instead of by **business capability**.
The right seams are **bounded contexts** from Domain-Driven Design — cohesive business domains (orders,
payments, inventory, identity) that change together and own their data. Signs of a good boundary:
- **High cohesion inside, loose coupling outside** — the service does one business thing well and rarely needs
  to chat constantly with others (chatty services that always call each other should probably be **one**
  service).
- **Owns its data** — a service that can't own its data (needs constant cross-service joins/transactions) is
  mis-bounded.
- **Aligned to a team** — one team can own it end to end (Conway).

The **data-decomposition problem** is the hard part: splitting the *code* is easy; splitting the *database*
(so each service owns its data, no shared tables, no cross-service transactions) is where most monolith→
microservice migrations bog down ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md),
[Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). If two "services" must share a database, they're not
really separate services — they're a **distributed monolith** (§4.6).

### 4.6 The anti-pattern: the distributed monolith

The failure mode that gives microservices their bad name: services that are *physically* separate but
*logically* coupled — they **deploy together**, **share a database**, or form **chains of synchronous calls**
where one change ripples across all of them. You've paid the full microservices tax (network, ops, complexity)
and gotten **none** of the benefit (no independent deployability, no isolation, no autonomy). It's strictly
worse than a monolith. Tell-tale signs: "we have to deploy these 5 services together," "service A reads
service B's database directly," "a request fans out through 8 synchronous services." If you see these, you
have a distributed monolith, and the fix is usually to **merge** the over-split services back, or to properly
decouple them (own data, async events, independent deploys).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box, 1–5 engineers | **Monolith** (or modular monolith from day one). One codebase, one DB, real transactions, fast iteration. Microservices here are pure self-harm. | The codebase grows tangled; more engineers start colliding in one deploy. |
| 🟡 **Growth** | 100s–1,000s req/s, ~5–30 engineers | **Modular monolith** — enforce module boundaries (bounded contexts, no cross-module table access). Scale technically by running copies behind a LB + scaling the data tier (Part VI). Still one deploy. | A few specific modules/teams need independent deploy cadence or independent scaling. |
| 🟠 **Scale** | 10k+ req/s, ~30–100+ engineers | **Extract specific services** from the modular monolith where the team/scale justifies it (the high-traffic or independently-evolving modules); keep the rest a monolith. Adopt the microservices toolkit (mesh, tracing, sagas, events) for the extracted services. | Distributed-systems complexity; data decomposition; avoiding the distributed monolith. |
| 🔴 **Hyperscale** | global, millions QPS, 100s–1000s of engineers | **Microservices** (often hundreds) for organizational scale — many autonomous teams; cell-based architecture; the full Parts VI–IX/XI toolkit as platform defaults. The monolith couldn't scale the *org*. | Organizational/coordination complexity, service sprawl, platform/governance, debugging across hundreds of services. |

## 6. Trade-offs & decision guide

- **Monolith vs microservices = technical simplicity vs organizational autonomy.** Monolith: simple to build/
  test/deploy/debug, in-process speed, real transactions — but couples teams (shared deploy) and can rot.
  Microservices: independent team deployability + isolation + independent scaling/tech — but the **full
  distributed-systems tax** (network, sagas, eventual consistency, ops, tracing, N on-calls). **Microservices
  pay off for many teams, not for technical scale.**
- **Modular monolith vs both.** Captures monolith simplicity (one deploy, ACID, in-process) + microservice
  decoupling (bounded modules, extractable) — the **best default** for most teams, *if* boundaries are
  **enforced** (else it rots). Far easier to extract a clean module than to untangle a mud ball.
- **Split by business capability vs technical layer.** Split along **bounded contexts** (orders/payments/
  identity), never by layer (UI/DB service). Chatty services that always call each other should be merged.
- **Data decomposition is the real cost.** Splitting code is easy; giving each service its own data (no shared
  tables, no cross-service transactions → sagas/events) is the hard part and where migrations stall. Can't own
  its data → mis-bounded.
- **Avoid the distributed monolith.** Services that deploy together / share a DB / chain sync calls = all the
  cost, none of the benefit. Worse than a monolith.

**Decision guide:**
1. Small team / early stage / unproven product? → **monolith** (modular from the start). **Don't** microservice.
2. Growing team, want clean boundaries + future optionality? → **modular monolith** with **enforced** module
   boundaries. (The default for most.)
3. Many teams (50–100+ eng) needing **independent deployability**, or a specific module needs independent
   scale/tech? → **extract those into microservices**; keep the rest monolithic. Split by **bounded context**;
   give each its **own data**.
4. Seeing "deploy together / shared DB / sync chains"? → you have a **distributed monolith** → merge or
   properly decouple.
5. Remember: microservices solve an **org** problem; if you don't have that problem, you don't need them.

## 7. Failure modes & war stories

- **Premature microservices (the opener, revisited).** A 30-req/s, 8-engineer startup split into 40 services
  for "scale," inheriting distributed transactions, eventual-consistency bugs, a 40-way on-call, and shredded
  latency — for an app one monolith would have served faster and more reliably. They had a *technical* non-
  problem and created an *organizational* and *distributed-systems* catastrophe. The defining mistake
  ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).
- **The distributed monolith.** A team "did microservices" but the services shared a database and had to be
  deployed together in lockstep; a schema change broke three services at once and no one could deploy
  independently. They had every microservices cost and zero benefit — strictly worse than the monolith they
  started with. Merging the falsely-split services fixed it.
- **Split by technical layer.** A team created a "database service," a "business-logic service," and a "UI
  service"; every user action fanned out across all three synchronously, so they were tightly coupled,
  chatty, and slow — and still deployed together. Splitting by **business capability** (bounded contexts)
  instead would have given real autonomy.
- **The big ball of mud monolith.** The opposite failure: a monolith with *no* internal boundaries grew into a
  tangle where every change risked breaking unrelated features and the team feared deploying. A **modular**
  monolith (enforced boundaries) would have kept it maintainable without going distributed.
- **Couldn't decompose the data.** A monolith→microservices migration extracted the code but the services
  still all read the same shared tables (couldn't split the database); the "microservices" were a distributed
  monolith. The data-decomposition problem ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) is the real
  work, and they'd skipped it.
- **Microservices to "scale" a database-bound app.** A team went microservices to handle load, but the
  bottleneck was the *database* — which microservices didn't help (the data still had to scale via sharding/
  replication, Part VI). They added enormous complexity and the DB was still the wall.

## 8. Summary & cheat sheet

- The most over-cargo-culted decision in the industry. **Microservices are an *organizational* scaling
  solution (team autonomy / independent deployability), not a *technical* one** — a monolith scales technically
  nearly as far as you need (run N copies + scale the data tier, Part VI).
- **Three options:** **monolith** (one deploy, in-process, ACID — simple but couples teams, can rot);
  **microservices** (independent deploy/scale/tech per team — but the **full distributed-systems tax**: network
  failure, sagas, eventual consistency, ops, tracing, N on-calls); **modular monolith** (one deploy + ACID +
  *enforced bounded modules* — monolith simplicity with microservice decoupling and **extractability**).
- **The microservices tax = essentially the entire second half of this book becomes mandatory** (Parts VI–IX,
  XI). Worth it **only** when the org-autonomy benefit (many teams) exceeds it.
- **Default: start with a modular monolith** (enforce module boundaries or it rots); **extract services only**
  when a specific module's team/scale justifies it. Extracting a clean module is easy; untangling a mud ball
  isn't.
- **Split by bounded context** (business capability), never by technical layer; each service **owns its data**
  — **data decomposition is the hard part**. **Conway's Law:** your architecture mirrors your org.
- **Avoid the distributed monolith** (deploy-together / shared-DB / sync-chains) — all the cost, none of the
  benefit, worse than a monolith.

### Quick card

```
microservices = ORGANIZATIONAL scaling (team autonomy / independent deploy), NOT technical. monolith scales technically fine (N copies + scale data tier, Part VI).
monolith (1 deploy, in-process, ACID — simple, couples teams, rots) | MICROSERVICES (independent deploy/scale/tech — but FULL distributed tax) | MODULAR MONOLITH (1 deploy + ACID + enforced bounded modules — best default).
tax = network failure + sagas (Ch35) + eventual consistency (Ch32) + ops/mesh/tracing + N on-calls = 2nd half of this book becomes mandatory. worth it only for MANY TEAMS.
DEFAULT: start modular monolith (ENFORCE boundaries or it rots) → extract services when a module's team/scale justifies it. clean module extracts easily; mud ball doesn't.
split by BOUNDED CONTEXT (business capability) not technical layer. each service OWNS ITS DATA (data decomposition = the hard part). Conway's Law.
AVOID DISTRIBUTED MONOLITH: deploy-together / shared-DB / sync-chains = all cost, no benefit, worse than monolith.
```

## 9. Further reading

- Sam Newman, *Building Microservices* (2nd ed.) and *Monolith to Microservices* — the definitive practical
  guides, including when *not* to, and how to decompose data.
- Martin Fowler — "Microservices," "MonolithFirst," and "Microservice Premium" — the case for starting with a
  monolith.
- Simon Brown, "Modular Monoliths" talk — the underrated middle ground and enforcing boundaries.
- Eric Evans, *Domain-Driven Design* — bounded contexts (the basis of good service boundaries).
- Shopify / Stack Overflow / Amazon engineering posts — the modular monolith at scale, and the org-driven
  reasons for (and against) microservices.
- Next: [Ch 46 — Inter-Service Communication & Service Mesh](ch46-service-comms-and-mesh.md), how the services
  you (carefully) split actually talk to each other.

---
_Part: X - Architecture & Delivery | Prev: [Ch 44 — Backpressure, Load Shedding, Bulkheads & Graceful Degradation](../09-resilience/ch44-backpressure-and-degradation.md) | Next: [Ch 46 — Inter-Service Communication & Service Mesh](ch46-service-comms-and-mesh.md) | [Index](../../README.md)_
