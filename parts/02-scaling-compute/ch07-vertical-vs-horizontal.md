---
type: chapter
chapter: 7
part: "II - Scaling the Compute Tier"
title: "Vertical vs Horizontal Scaling & Statelessness"
slug: vertical-vs-horizontal
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [single-server-and-its-limits]
---

# Chapter 7 - Vertical vs Horizontal Scaling & Statelessness

> **The one-line promise:** After this chapter you'll know when to scale *up* vs *out*, why
> **statelessness** is the precondition that makes scaling out possible, and how to refactor a
> stateful app into one you can run a thousand copies of.

---

## 1. Why this matters

A team adds a second app server behind a load balancer to handle growth. Within a day, users start
randomly getting logged out, shopping carts empty themselves, and a feature that uploads a file in
two steps breaks half the time. Nothing is "wrong" with the code — it worked perfectly on one box.
The problem is that the app kept **state in the server's memory** (sessions, carts, the half-done
upload), and now requests bounce between two servers that don't share it. Request 1 lands on server
A (which remembers you); request 2 lands on server B (which has never heard of you).

This is the single most common wall teams hit when they first scale out, and it reveals the deep
truth of this chapter: **horizontal scaling is easy; it's *state* that's hard.** The moment you
have more than one server, anything stored in one server's memory becomes a liability. The fix —
making services **stateless** by pushing state into shared stores — is what unlocks essentially
unlimited scaling, autoscaling, zero-downtime deploys, and resilience. Get this concept right and
most of the rest of scaling is mechanical.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Compare **vertical (scale up)** and **horizontal (scale out)** scaling across cost,
      complexity, ceiling, and resilience.
- [ ] Explain why **statelessness** is the prerequisite for horizontal scaling.
- [ ] Identify hidden state in an app (sessions, local files, in-memory caches, sticky uploads).
- [ ] Refactor a stateful app to stateless by **externalizing state** to shared stores.
- [ ] Apply the **Twelve-Factor** principles relevant to scalable services.
- [ ] Decide when **sticky sessions** are an acceptable shortcut and when they're a trap.

## 3. Core concepts

- **Vertical scaling (scale up)** — add more power (CPU/RAM/disk) to a single machine.
- **Horizontal scaling (scale out)** — add more machines and distribute load across them.
- **Stateful service** — one that stores data *in its own memory or local disk* between requests
  (session in RAM, cart in a local map, files on the local filesystem). Each instance is unique.
- **Stateless service** — one that keeps *no* per-client state locally; any instance can serve any
  request because all shared state lives in an external store. Instances are interchangeable
  ("cattle, not pets").
- **Externalized state** — session/cart/cache/file data moved to a shared backing service (a
  database, Redis, object storage) that all instances read/write.
- **Sticky session (session affinity)** — a load balancer feature that pins a given client to the
  same backend so in-memory state "works." A shortcut with real costs.
- **Twelve-Factor App** — a set of principles for building disposable, horizontally scalable
  services; "processes are stateless and share-nothing" is the key one here.
- **Elasticity** — the ability to add/remove instances automatically in response to load
  (autoscaling), which *requires* statelessness.

## 4. Deep dive

### 4.1 Up vs out, head to head

```
   VERTICAL (scale up)              HORIZONTAL (scale out)
   ┌───────────────┐                ┌────┐ ┌────┐ ┌────┐ ┌────┐
   │   BIG  BOX    │                │box │ │box │ │box │ │box │
   │  more CPU/RAM │      vs        └────┘ └────┘ └────┘ └────┘
   └───────────────┘                        ▲ load balancer ▲
   one powerful node                 many commodity nodes
```

| Dimension | Vertical (up) | Horizontal (out) |
|-----------|---------------|------------------|
| **Complexity** | trivial — no code change | high — needs LB, statelessness, distributed concerns |
| **Ceiling** | hard cap (biggest box) | effectively unlimited |
| **Cost curve** | super-linear at the top (premium for big iron) | ~linear with commodity boxes |
| **Resilience** | still a SPOF | redundant — survives node loss |
| **Elasticity** | no (resize = downtime) | yes (autoscale up/down) |
| **Latency** | great (in-process locality) | adds network hops between tiers |
| **Failure granularity** | all-or-nothing | one node = a fraction of capacity |

The headline: **scale up for simplicity and as the first move; scale out for resilience,
elasticity, and unbounded growth.** They're not exclusive — real systems scale *each box* up to a
cost-effective size, then run *many* of them.

### 4.2 Why scaling out demands statelessness

Picture two app servers behind a load balancer that spreads requests round-robin. If a server keeps
state in memory:

```mermaid
sequenceDiagram
    participant C as Client
    participant LB as Load Balancer
    participant A as Server A (has your session)
    participant B as Server B (empty)
    C->>LB: login  (req 1)
    LB->>A: routed to A
    A-->>C: ok, session in A's RAM
    C->>LB: view cart (req 2)
    LB->>B: routed to B
    B-->>C: "who are you?" ❌  (B never saw the login)
```

Every piece of in-memory, per-client state breaks the instant a later request lands on a different
instance. The same bug hits: locally stored uploaded files (server B can't find the file server A
saved), in-process caches (each box has a different, inconsistent view), and any multi-step flow
that assumed the same server handled both steps.

**Stateless = any instance can serve any request.** That's the property that makes a fleet
interchangeable, and interchangeable instances are what let you add/remove/replace boxes freely.

### 4.3 Externalizing state: the refactor

The fix is always the same shape: **move state out of the instance into a shared backing service.**

| Local state (the problem) | Externalize to (the fix) |
|---------------------------|--------------------------|
| Session in server RAM | Shared session store: **Redis/Memcached**, or a signed token (**JWT**) so there's no server state at all ([Ch 25](../05-caching/ch25-distributed-caching.md), Ch 50) |
| Shopping cart in memory | Database or Redis keyed by user |
| Uploaded files on local disk | **Object storage** (S3/GCS) + CDN ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)) |
| In-process cache | Shared distributed cache (Redis), or accept per-node caches that are read-only/derived |
| In-memory job queue / scheduler | A real queue/broker ([Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)) or a DB-backed scheduler |
| Counters / rate-limit state | Shared store (Redis) ([Ch 42](../09-resilience/ch42-rate-limiting.md)) |

```mermaid
flowchart TB
    LB[Load Balancer] --> A[App instance 1]
    LB --> B[App instance 2]
    LB --> C[App instance N]
    A & B & C --> R[(Redis<br/>sessions/cache)]
    A & B & C --> DB[(Database)]
    A & B & C --> S[(Object storage<br/>files)]
```

After this, the app instances are **stateless and identical**. You can kill one mid-request (the LB
retries on another), deploy a new version by rolling instances one at a time (zero downtime), and
autoscale from 3 to 300 to 3 based on load — none of which is possible while state lives in a box.

> **The deeper truth:** you don't *eliminate* state — state has to live somewhere. You **relocate**
> it from the easy-to-scale tier (stateless app servers) to the hard-to-scale tier (the data
> stores), where the rest of this book's machinery — replication, sharding, caching — manages it.
> Scaling out moves the hard problem *down the stack*, it doesn't make it vanish.

### 4.4 The Twelve-Factor essentials (for scaling)

The [Twelve-Factor App](https://12factor.net) is a checklist for disposable, scalable services. The
ones that matter most here:

- **Processes are stateless and share-nothing** — the core principle of this chapter.
- **Store config in the environment** — so the *same* image runs in any environment/instance.
- **Treat backing services as attached resources** — DB, cache, queue are swappable URLs, not
  baked-in assumptions.
- **Disposability** — fast startup, graceful shutdown; instances come and go (essential for
  autoscaling and rolling deploys).
- **Concurrency via the process model** — scale out by running more processes, not by making one
  process bigger.

"Cattle, not pets": you don't lovingly name and nurse individual servers back to health; you shoot
the sick one and start a fresh, identical one.

### 4.5 Sticky sessions: the tempting shortcut

A load balancer can pin each client to one backend (via a cookie or source-IP hash), so in-memory
session state "just works" without refactoring. Sometimes that's pragmatic — but know the costs:

- **Uneven load:** a few heavy users stuck to one box create hot spots; you lose even distribution.
- **Lost state on failure:** if that box dies, those users lose their sessions anyway — you didn't
  actually solve resilience, just hid it.
- **Defeats elasticity:** you can't freely add/drain instances when users are glued to specific
  ones; deploys and autoscaling get awkward.
- **It's a deferral, not a fix:** the underlying state is still trapped in a box.

Verdict: acceptable as a temporary bridge or for legacy apps, but **externalizing state is the real
answer.** Reach for sticky sessions knowingly, not by default. (More in
[Ch 8 — Load Balancing](ch08-load-balancing.md).)

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One stateful box is fine — state in memory is simplest. Don't refactor for scale you don't have. | The first second server (added for redundancy or load) breaks every in-memory assumption. |
| 🟡 **Growth** | 100s–1,000s req/s | **Make services stateless:** externalize sessions/files/caches to Redis/object storage. Run 2–3 identical instances behind a LB. Vertical-scale each box to a sweet spot. | Shared state stores (DB, Redis) become the new bottleneck and SPOF; deploy/scale coordination grows. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Stateless fleets autoscale across AZs; instances are fully disposable (Twelve-Factor). Focus shifts to scaling the *data* tier the state moved into (Part VI). | The externalized state tier needs replication/sharding; cross-AZ traffic and cost appear. |
| 🔴 **Hyperscale** | global, millions QPS | Statelessness is assumed everywhere; thousands of ephemeral instances/pods; scaling effort is almost entirely in the data and coordination layers. | The compute tier is "solved"; all remaining hard problems are stateful (data placement, consistency). |

## 6. Trade-offs & decision guide

- **Up vs out — do both, in order.** Scale *up* first (simple, no code change) to a cost-effective
  box size; scale *out* for resilience, elasticity, and growth past the ceiling. Most production
  systems are "moderately big boxes × many."
- **Statelessness cost:** every externalized read/write is now a network hop to Redis/DB (recall
  [Ch 4](../01-foundations/ch04-life-of-a-request.md): ~0.5 ms vs in-process ~ns). You trade a tiny
  per-request latency for massive gains in scalability and resilience — almost always worth it, but
  it does push load onto the data tier.
- **Sticky sessions vs externalized state:** stickiness avoids a refactor but sacrifices even
  distribution, true resilience, and elasticity. Use as a bridge, not a destination.
- **Where does the hard problem go?** Scaling out doesn't delete state complexity; it **relocates**
  it to the data tier. Budget for scaling that tier (Parts IV–VI), because that's where you just
  moved the difficulty.

**Decision guide:**
1. Need more capacity and a bigger box is still cheap? → **scale up.**
2. Need uptime/elasticity/zero-downtime deploys, or past the box ceiling? → **scale out** — which
   means **make it stateless first.**
3. Can't refactor state right now? → **sticky sessions as a temporary bridge**, with a plan to
   externalize.

## 7. Failure modes & war stories

- **The "random logout" bug (the opener).** Sessions in server memory + round-robin LB = users
  bounced between instances that don't share state. The fix is externalizing sessions, not adding
  stickiness. This is nearly a rite of passage for teams scaling out the first time.
- **Files on local disk.** An upload feature saved files to the app server's filesystem; after
  scaling out, downloads worked only when you happened to hit the same server that saved the file —
  so ~1/N of the time. Object storage is the answer; local disk is never shared state.
- **The in-process cache that lied.** Each instance cached config/feature-flags in memory; an admin
  toggled a flag, and the change took effect on *one* server while the others served the old value
  for hours, producing maddening, irreproducible "works on some requests" bugs. Shared cache or
  cache-invalidation events fix it ([Ch 24](../05-caching/ch24-cache-strategies.md)).
- **Vertical scaling into a wall (and a bill).** A team kept buying bigger DB instances to avoid
  the sharding refactor; they eventually hit the largest instance available *and* were paying a
  huge premium for it — then had to do the horizontal work anyway, now under emergency pressure.
  Scaling up buys time; it doesn't repeal the ceiling.
- **Sticky sessions hiding a SPOF.** A system "scaled out" with sticky sessions; when one node
  failed, every user pinned to it lost their cart and session — the exact outage horizontal scaling
  was supposed to prevent. Stickiness gave the *appearance* of resilience without the substance.

## 8. Summary & cheat sheet

- **Vertical (up)** = simple, no code change, but capped, pricey at the top, and still a SPOF.
  **Horizontal (out)** = resilient, elastic, ~unlimited, but requires statelessness and adds
  distributed concerns. **Do both: big-ish boxes × many.**
- **Statelessness is the key that unlocks scaling out.** Any per-client state in an instance's
  memory/disk breaks the moment a request lands on a different instance.
- **Externalize state:** sessions → Redis/JWT; files → object storage; caches → shared/derived;
  queues/counters → real backing services. Then instances are **interchangeable** ("cattle, not
  pets").
- Statelessness enables **zero-downtime rolling deploys, autoscaling, and node-failure tolerance.**
- **Twelve-Factor:** stateless share-nothing processes, config in env, disposability.
- **Sticky sessions** are a bridge, not a fix — they cost even-load, true resilience, and
  elasticity.
- Scaling out **relocates** the hard (state) problem to the data tier; it doesn't eliminate it.

## 9. Further reading

- *The Twelve-Factor App* (12factor.net) — the canonical principles, especially factors VI
  (processes) and IV (backing services).
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 1 on scaling approaches; later chapters
  on the data tier the state moves to.
- Bill Baker / Microsoft, "Pets vs Cattle" — the metaphor's origin.
- AWS / Google Cloud autoscaling docs — how elasticity works in practice (and why it needs
  statelessness).
- Next: [Ch 8 — Load Balancing](ch08-load-balancing.md), the component that makes a stateless
  fleet usable.

---
_Part: II - Scaling the Compute Tier | Prev: [Ch 6 — The Single Server and Its Limits](ch06-single-server-and-its-limits.md) | Next: [Ch 8 — Load Balancing](ch08-load-balancing.md) | [Index](../../README.md)_
