---
type: chapter
chapter: 5
part: "I - Foundations & Mental Models"
title: "A Repeatable Design Framework"
slug: design-framework
status: done
difficulty: 1   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-20
prerequisites: [discipline-of-system-design, requirements-and-slos, estimation-and-capacity, life-of-a-request]
---

# Chapter 5 - A Repeatable Design Framework

> **The one-line promise:** After this chapter you'll have a seven-step process you can run on
> *any* system-design problem — in an interview or at work — that takes you from a vague prompt
> to a justified architecture without freezing, flailing, or jumping straight to boxes.

---

## 1. Why this matters

Two engineers get the same prompt: "Design a URL shortener." The first starts drawing boxes
immediately — load balancer, three microservices, Kafka — and ten minutes in has an impressive
diagram that answers a question nobody asked, with no idea if it meets any requirement. The
second spends two minutes on questions ("how many URLs/day? read-heavy? custom aliases? analytics?
how long do links live?"), two minutes on scale math, *then* draws a deliberately small design
and grows it only where the numbers demand. The second engineer looks slower for the first five
minutes and is unmistakably stronger by minute fifteen.

The difference isn't knowledge — it's **process**. Under pressure (an interview, an incident, a
blank design doc), people abandon process and reach for familiar boxes. A repeatable framework is
what keeps you from doing that. It turns "design a system" from an act of inspiration into a
checklist you can execute calmly every time. This chapter assembles the four preceding chapters —
trade-offs ([Ch 1](ch01-discipline-of-system-design.md)), requirements
([Ch 2](ch02-requirements-and-slos.md)), estimation ([Ch 3](ch03-estimation-and-capacity.md)),
and the request path ([Ch 4](ch04-life-of-a-request.md)) — into one method.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Run the **7-step framework** (Requirements → Scope → Estimate → API & Data → High-level →
      Deep-dive → Bottlenecks) on any prompt.
- [ ] **Resist the urge to draw boxes first**, and explain why questions come before architecture.
- [ ] **Time-box** the steps so you finish a design in ~45 minutes (or a design doc in a sitting).
- [ ] Start from the **simplest design that works** and scale only where evidence demands.
- [ ] Communicate trade-offs out loud so a reviewer/interviewer can follow your reasoning.

## 3. Core concepts

- **The framework** — a fixed sequence of steps applied in order; the sequence *is* the value.
- **Time-boxing** — allocating a fixed budget to each step so you don't sink the whole session
  into one (usually requirements or one favorite component).
- **Iterative scaling** — design the small version first, then evolve it; the "before/after"
  story is what demonstrates senior judgment.
- **Driving question** — the single hardest requirement that the architecture must be organized
  around (e.g. "the read:write ratio is 1000:1" or "feeds must load in <200 ms").
- **Bottleneck-first scaling** — you only add a component when you can name the specific
  bottleneck it removes (the earns-its-keep test from Ch 1).

## 4. Deep dive

### 4.1 The framework at a glance

```mermaid
flowchart TB
    S1["1. Requirements<br/>functional + non-functional"]
    S2["2. Scope & assumptions<br/>state what you WON'T do"]
    S3["3. Estimate scale<br/>QPS, storage, bandwidth"]
    S4["4. API + Data model<br/>the contract & the schema"]
    S5["5. High-level design<br/>the simplest box diagram that works"]
    S6["6. Deep-dive components<br/>the 1–2 hard parts"]
    S7["7. Identify bottlenecks & scale<br/>evolve: cache, replicate, shard, queue"]
    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7
    S7 -.->|new constraint discovered| S1
```

A suggested **45-minute time-box** (scale to your context):

| Step | Time | Output |
|------|------|--------|
| 1. Requirements | ~5 min | a written list of FRs + NFRs |
| 2. Scope | ~2 min | explicit in/out of scope |
| 3. Estimate | ~5 min | QPS, storage, bandwidth numbers |
| 4. API & data | ~5 min | endpoints + core schema |
| 5. High-level | ~10 min | the box diagram |
| 6. Deep-dive | ~10 min | the hard component(s) |
| 7. Bottlenecks/scale | ~8 min | evolution + trade-offs |

### 4.2 Step 1 — Requirements (ask before you build)

Start with questions, not boxes. Separate **functional** ("users can shorten a URL and be
redirected") from **non-functional** ("redirects in <100 ms at p99, 99.99% available, links never
collide"). Pin down, at minimum:

- **Who/what:** core use cases — the 2–3 things the system *must* do (resist scope creep).
- **Read vs write:** the ratio (it decides where you spend effort —
  [Ch 3](ch03-estimation-and-capacity.md)).
- **Consistency need:** strong or eventual, *per data type* ([Ch 2](ch02-requirements-and-slos.md)).
- **Scale:** users, traffic, growth horizon.
- **Latency budget:** p50/p99 for the key journeys.

> **Interview tip:** the questions you ask *are* part of your score. Asking "what's the read:write
> ratio?" signals you know it drives the design. (More on this in
> [Appendix B](../../appendices/b-interview-playbook.md).)

### 4.3 Step 2 — Scope & assumptions (say no on purpose)

State explicitly what you are **not** building. "I'll assume we don't need custom vanity aliases
or per-click analytics in v1; I'll mention where they'd slot in." This is the single most
underrated move: it shows judgment (Ch 1's complexity budget), prevents you from boiling the
ocean, and keeps the session focused on the interesting 20%. Write your assumptions down so they
can be challenged.

### 4.4 Step 3 — Estimate scale

Run the [Chapter 3](ch03-estimation-and-capacity.md) recipe: daily actions → average QPS → peak
QPS → fan-out; then storage and bandwidth. These numbers are not busywork — **they decide the
shape of steps 5–7.** 1,200 writes/s and 36 TB over 5 years tells you "single primary, but plan
to shard." 120,000 reads/s tells you "caching and read replicas are mandatory." Let the math, not
your instincts, justify every later component.

### 4.5 Step 4 — API & data model

Define the **contract** before the internals — it forces clarity about what the system actually
does:

- **API:** a handful of endpoints with their inputs/outputs (`POST /urls {long_url} → {short}`;
  `GET /{short} → 302 redirect`). Choose a style deliberately (REST/gRPC/GraphQL —
  [Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)).
- **Data model:** the core entities and their key fields and access patterns. *Model around the
  queries*, not just the entities ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)).
  Decide the primary key — for a URL shortener, *how you generate the short key* (counter? hash?
  random?) is half the design.

This step often surfaces the **driving question** — the one hard requirement everything else bends
around.

### 4.6 Step 5 — High-level design (start small, deliberately)

Now, and only now, draw boxes — and draw the **simplest design that satisfies the requirements**,
explicitly the single-server-ish version. Use the [Chapter 4](ch04-life-of-a-request.md) request
path as your template: client → (LB) → app → data store. Walk a **read path and a write path**
end-to-end through your diagram so it's concrete.

Starting small is a feature, not naivety: it gives you a baseline to *evolve* in step 7, and the
evolution story is what demonstrates seniority. Resist the urge to pre-add Kafka and sharding —
you haven't earned them yet.

### 4.7 Step 6 — Deep-dive the hard part(s)

Every system has one or two genuinely hard components — the part the whole problem is really
about. Spend your depth there, not on the load balancer everyone understands:

- URL shortener → **unique short-key generation** and the redirect read path.
- Twitter → **timeline fan-out** ([case study](../../case-studies/twitter-x.md)).
- Chat → **message delivery, ordering, presence**.
- Rate limiter → **the counting algorithm and its distributed coordination**
  ([Ch 42](../09-resilience/ch42-rate-limiting.md)).

Identify the driving question and solve *it* well. Discuss alternatives and why you chose one.

### 4.8 Step 7 — Identify bottlenecks & scale

Take your simple design and **stress it against the step-3 numbers.** Walk up the Scale Ladder:

1. *Where does it break first?* (Usually DB reads.) → add a **cache** (Part V).
2. *Read throughput still short?* → **read replicas** ([Ch 26](../06-scaling-data/ch26-replication.md)).
3. *Single DB can't hold the data/writes?* → **shard/partition**
   ([Ch 27](../06-scaling-data/ch27-partitioning-and-sharding.md)).
4. *Synchronous work too slow / spiky?* → **queue it** (Part VIII).
5. *Single points of failure?* → **redundancy, multi-AZ** ([Ch 2](ch02-requirements-and-slos.md)'s
   series-vs-parallel availability math; [Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)).

For each addition, **name the bottleneck it removes and the cost it adds** (Ch 1's lenses). This
"before → bottleneck → fix → new bottleneck" narration is the core of a strong design discussion.
If a new fix reveals a new requirement, loop back to step 1 — the arrow in the diagram is real.

### 4.9 Worked micro-example: URL shortener in one pass

1. **Requirements:** shorten + redirect; 100M new URLs/day; read:write ≈ 100:1; redirects
   <100 ms p99; links live ~5 years; no analytics v1.
2. **Scope:** out — vanity aliases, analytics, link editing.
3. **Estimate:** writes ≈ 1,200/s; reads ≈ 120,000/s peak; ~0.5 KB/row → ~36 B rows / ~18 TB over
   5 yr (×replication).
4. **API/data:** `POST /urls`, `GET /{key}`; row = `{key, long_url, created_at}`; key = base62 of
   a distributed counter (collision-free) — *this is the driving question*.
5. **High-level:** client → LB → app → DB (single primary). Write inserts a row; read looks up key
   → 302.
6. **Deep-dive:** key generation (counter vs hash vs random + collision check); redirect read path.
7. **Bottlenecks:** 120k reads/s ⇒ put a **cache** in front (links are immutable → near-100% hit
   ratio, ideal); add **read replicas**; the 18 TB ⇒ **shard by key**; front everything with a
   **CDN** since redirects are cacheable. Each step tied to a number from (3).

That's a complete, defensible design in seven moves — and notice the architecture *emerged from
the requirements and the math*, exactly as Chapter 1 promised.

## 5. The Scale Ladder 🪜

The framework is the same at every scale, but where you *spend your time* shifts.

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Steps 1–5 dominate; step 7 is "we don't need to scale yet, here's the single-box design." The framework mostly stops you from over-building. | The prompt grows (real users, an SLA); you need the estimation and bottleneck steps you skipped. |
| 🟡 **Growth** | 100s–1,000s req/s | Step 3 (estimation) and step 7 (first bottleneck: cache, replica) become the meat. The evolution story starts to matter. | One bottleneck fix reveals the next; you must iterate steps 5–7 several times instead of once. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Step 6 deep-dives get serious (sharding, consistency, fan-out); step 7 loops repeatedly; trade-offs are explicit and costed. Requirements now include multi-region and failure. | Organizational scope: the "system" is many teams' services; the framework applies per-service and to their interactions. |
| 🔴 **Hyperscale** | global, millions QPS | The framework runs continuously as a design-doc + review discipline; estimation feeds cost models; every component's bottleneck and budget are quantified and owned. | The hard problems are cross-cutting (data placement, global consistency, cost) and require composing many instances of the framework. |

## 6. Trade-offs & decision guide

- **Process rigor vs speed.** The framework adds a few minutes up front and saves you from a wrong
  architecture. In a 45-min interview, *skipping* steps 1–3 is the most common way to fail; in a
  real design doc, skipping them is the most common way to ship the wrong thing.
- **Breadth vs depth.** You can't deep-dive everything. Go *wide* in step 5 (cover the whole
  system) and *deep* in step 6 (only the 1–2 hard parts). Spending all your time on one favorite
  component is the second most common failure.
- **Simple-first vs impressive-first.** Starting simple looks less flashy but reads as more
  senior, because the *evolution* under pressure is where judgment shows. Starting with a
  100-service diagram reads as cargo-culting (Ch 1).
- **Stating assumptions vs assuming silently.** Always voice assumptions — they let a reviewer
  correct your course early instead of after you've designed the wrong system.

**When to deviate from the order:** if the prompt has an obvious driving question (a rate limiter
*is* its algorithm), you can jump to a quick step-6 sketch to anchor the discussion — but still
circle back and cover 1–7. The sequence is a default, not a straitjacket.

## 7. Failure modes & war stories

- **Boxes before questions.** The classic interview tank: drawing architecture in minute one,
  then discovering in minute twenty that you mis-scoped the whole thing. *Fix:* force yourself to
  spend the first five minutes only asking and writing requirements.
- **The requirements rabbit hole.** The opposite failure: 25 minutes clarifying edge cases,
  leaving no time to design. *Fix:* time-box step 1, capture open questions as assumptions, and
  move on.
- **One-component obsession.** Spending the whole session lovingly detailing the caching layer
  while the data model and bottlenecks go untouched. *Fix:* go wide (step 5) before deep (step 6),
  and budget step 6 to the 1–2 hard parts.
- **Premature scaling in the design itself.** Presenting a globally-sharded, multi-region,
  event-sourced behemoth for a problem that's 1,200 writes/s — the very over-engineering Chapter 1
  warns against, now committed on a whiteboard. *Fix:* start with the simple design; let step-3
  numbers *earn* each escalation.
- **Real-world version: the design doc nobody can review.** A 40-page design doc that jumps
  straight to a complex architecture with no stated requirements, estimates, or alternatives —
  impossible to evaluate, so it gets rubber-stamped and the wrong thing ships. The framework
  doubles as a **design-doc template** precisely to prevent this.

## 8. Summary & cheat sheet

- Use a **fixed 7-step sequence**; the order is the value: **Requirements → Scope → Estimate →
  API & Data → High-level → Deep-dive → Bottlenecks/Scale.**
- **Questions before boxes.** The first five minutes are requirements, not architecture.
- **Time-box** each step so you finish; the two classic failures are "boxes too early" and
  "requirements rabbit hole."
- **Let the numbers design the system** (step 3 drives steps 5–7) — straight from
  [Ch 3](ch03-estimation-and-capacity.md).
- **Start with the simplest design that works**, then evolve it bottleneck-by-bottleneck, naming
  the cost of each addition (Ch 1's lenses).
- Go **wide then deep:** cover the whole system, then deep-dive only the 1–2 hard parts.
- The framework is also a **design-doc template** and the backbone of every
  [case study](../../case-studies/README.md) in this book.

### The framework, pocket-sized

```
1 Requirements (FR + NFR, read:write, consistency, scale, latency)   ~ask, don't draw
2 Scope        (state what you WON'T build)
3 Estimate     (QPS, storage, bandwidth)                             ~numbers drive design
4 API + Data   (contract first, model around queries)
5 High-level   (simplest box diagram; walk read & write paths)
6 Deep-dive    (the 1–2 genuinely hard parts / driving question)
7 Bottlenecks  (cache → replicate → shard → queue → redundancy; cost each)
            ↺  loop to 1 if a new constraint appears
```

## 9. Further reading

- Alex Xu, *System Design Interview* (Vols. 1–2) — popularized a very similar step-by-step method
  with many worked examples.
- *Designing Data-Intensive Applications*, Kleppmann — the depth behind each step's choices.
- "The System Design Primer" (open-source repo) — a large catalog of worked designs to practice
  the framework on.
- [Appendix B](../../appendices/b-interview-playbook.md) — this book's interview-specific script,
  scoring rubric, and common prompts.
- The four [case studies](../../case-studies/README.md) — the framework applied end-to-end to
  Reddit, Twitter/X, Instagram, and YouTube.

---
_Part: I - Foundations & Mental Models | Prev: [Ch 4 — The Life of a Request](ch04-life-of-a-request.md) | Next: [Ch 6 — The Single Server and Its Limits](../02-scaling-compute/ch06-single-server-and-its-limits.md) | [Index](../../README.md)_
