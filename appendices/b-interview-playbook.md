---
type: appendix
appendix: "B"
title: "The System Design Interview Playbook"
slug: b-interview-playbook
status: done
last_updated: 2026-06-21
---

# Appendix B - The System Design Interview Playbook

> A practical, time-boxed script for the system-design interview, plus the common prompts, a scoring
> rubric, and the traps that sink candidates. It operationalizes the design framework from
> [Chapter 5](../parts/01-foundations/ch05-design-framework.md) for the 45-minute whiteboard.

---

## B.1 What the interview is actually testing

A system-design interview is **not** about getting "the right answer" (there isn't one). It tests whether
you can:
- **Navigate ambiguity** — turn a vague prompt ("design Twitter") into a scoped problem.
- **Reason about trade-offs** — every choice has costs; can you name them? ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md))
- **Drive the conversation** — it's a *collaboration*; lead it, don't wait to be told what to do.
- **Go broad and deep** — cover the whole system, then dive into the hard parts.
- **Communicate** — think out loud; a brilliant silent design scores zero.

The single biggest differentiator: **strong candidates ask questions and state trade-offs; weak candidates
start drawing boxes immediately.** (The opening failure mode of [Ch 5](../parts/01-foundations/ch05-design-framework.md).)

## B.2 The 45-minute script (time-boxed)

Run the [Chapter 5](../parts/01-foundations/ch05-design-framework.md) framework against the clock. A typical
45-minute slot:

| Phase | Time | What you do |
|-------|-----:|-------------|
| **1. Requirements** | ~5 min | Clarify functional + non-functional. Ask questions. Write them down. |
| **2. Scope** | ~2 min | State what's in/out of scope. Pick 2–3 core features. |
| **3. Estimation** | ~5 min | QPS, storage, bandwidth ([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)). |
| **4. API + Data model** | ~5 min | A few endpoints; the core schema / key generation. |
| **5. High-level design** | ~10 min | The box diagram. Walk a read path and a write path. |
| **6. Deep dive** | ~10 min | The 1–2 hard components (the *driving question*). |
| **7. Bottlenecks & scale** | ~8 min | Evolve it: cache → replicate → shard → queue; name each cost. |

**Adapt to signals.** If the interviewer steers you to a specific area ("how would you handle the feed?"),
follow them — they're telling you where the points are. Keep an eye on the clock; **finishing a coherent
design beats a perfect-but-half-built one.**

## B.3 Phase-by-phase, what to say

**1. Requirements (ask before you build).** Pin down, out loud:
- Core use cases (the 2–3 things it *must* do).
- **Scale:** users (DAU/MAU), and growth.
- **Read:write ratio** ([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)) — drives everything.
- **Consistency** needs *per data type* ([Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)).
- **Latency** budget (p99) for the key journey.
> *Asking "what's the read:write ratio?" signals you know it shapes the design — that question alone scores
> points.*

**2. Scope.** "I'll focus on posting and reading the feed; I'll assume no DMs/ads/search for now and mention
where they'd slot in." Shows judgment ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md)'s
complexity budget) and prevents boiling the ocean.

**3. Estimation.** Out loud: daily actions → ÷10⁵ = avg QPS → ×peak factor → ×fan-out; storage = size×count×
replication×retention ([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md), [App A](a-numbers-to-know.md)).
*These numbers justify your later choices* ("120k reads/s ⇒ we need caching + replicas").

**4. API + data model.** A handful of endpoints (`POST /tweets`, `GET /feed`) and the core schema. Often the
**key-generation / partition-key** decision is half the problem ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md),
[Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)). This surfaces the *driving question*.

**5. High-level design.** Draw the **simplest** design that meets the requirements
([Ch 4](../parts/01-foundations/ch04-life-of-a-request.md)'s path: client → LB → app → data). **Walk a read
path and a write path** through it. Starting simple is a *feature* — it gives you something to evolve.

**6. Deep dive.** Spend depth on the 1–2 genuinely hard parts (timeline fan-out, comment trees, the rate
limiter's algorithm, video transcoding) — see the [case studies](../case-studies/README.md). Discuss
alternatives and why you chose one.

**7. Bottlenecks & scale.** Stress the simple design against your step-3 numbers and evolve: *"reads at 120k/s
melt the DB → add a cache (Part V); single primary write ceiling → shard ([Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md));
synchronous work too slow → queue it (Part VIII); SPOFs → redundancy ([Ch 26](../parts/06-scaling-data/ch26-replication.md))."*
**Name the cost of each addition.** This "before → bottleneck → fix → new bottleneck" narration is the core of
a senior-level answer.

## B.4 Common prompts (and their driving question)

| Prompt | Driving question (where the depth is) | Key chapters |
|--------|--------------------------------------|--------------|
| **URL shortener** (TinyURL) | unique short-key generation; redirect read path | [22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [25](../parts/05-caching/ch25-distributed-caching.md) |
| **Twitter / news feed** | timeline **fan-out** (push vs pull) + celebrity hot key | [Twitter case study](../case-studies/twitter-x.md), [22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md) |
| **Chat (WhatsApp/Slack)** | real-time delivery, ordering, presence, online/offline | [13](../parts/03-edge-and-network/ch13-web-protocols.md), [37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md) |
| **Rate limiter** | the counting algorithm + distributed coordination | [42](../parts/09-resilience/ch42-rate-limiting.md) |
| **Web crawler** | politeness, dedup, the frontier queue, scale | [37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md), [31](../parts/06-scaling-data/ch31-search-at-scale.md) |
| **Search / autocomplete** | inverted index / trie; ranking | [31](../parts/06-scaling-data/ch31-search-at-scale.md) |
| **YouTube / Netflix** | video transcode pipeline + CDN + ABR | [YouTube case study](../case-studies/youtube.md), [12](../parts/03-edge-and-network/ch12-cdn-and-edge.md) |
| **Uber / ride-matching** | geospatial indexing, real-time matching | [17](../parts/04-data-foundations/ch17-indexing-deep-dive.md), [20](../parts/04-data-foundations/ch20-nosql-landscape.md) |
| **Payment / wallet** | **strong consistency**, idempotency, ledgers | [18](../parts/04-data-foundations/ch18-transactions-and-isolation.md), [35](../parts/07-distributed-theory/ch35-distributed-transactions.md), [43](../parts/09-resilience/ch43-idempotency-retries-breakers.md) |
| **Notification system** | fan-out, multi-channel delivery, dedup | [37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md), [43](../parts/09-resilience/ch43-idempotency-retries-breakers.md) |
| **Distributed cache / KV store** | consistent hashing, replication, quorums | [28](../parts/06-scaling-data/ch28-consistent-hashing.md), [36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md) |
| **Google Docs / collaboration** | concurrent editing, CRDTs/OT | [36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md) |

Most prompts reduce to a handful of recurring sub-problems: **fan-out, hot keys, consistency, idempotency,
geospatial, real-time delivery, dedup.** Know those cold.

## B.5 Scoring rubric (what interviewers look for)

| Dimension | Weak | Strong |
|-----------|------|--------|
| **Requirements** | jumps to design | clarifies scope, scale, R:W, consistency, latency |
| **Estimation** | hand-waves | uses numbers to justify choices |
| **Trade-offs** | states one option | names options *and their costs*; "it depends, on X" |
| **Breadth** | gets stuck on one component | covers the whole system |
| **Depth** | stays shallow | deep-dives the hard part with alternatives |
| **Scaling** | static design | evolves it, identifies bottlenecks, names costs |
| **Communication** | silent / rambling | thinks out loud, structured, drives the discussion |
| **Seniority** | over-engineers OR ignores scale | right-sizes; starts simple, scales when justified |

The meta-signal interviewers reward: **judgment** — starting simple and scaling *deliberately* (not a
100-service diagram for a CRUD app, not a single box for a global system). Both over- and under-engineering
lose points ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md)).

## B.6 Traps that sink candidates

- **Boxes before questions.** Drawing architecture in minute one, mis-scoping the whole thing. → *Force the
  first 5 minutes to be requirements.*
- **The requirements rabbit hole.** 25 minutes clarifying edge cases, no time to design. → *Time-box;
  capture open questions as assumptions; move on.*
- **One-component obsession.** Lovingly detailing the cache while the data model and bottlenecks go untouched.
  → *Go wide (step 5) before deep (step 6).*
- **Premature scaling.** A globally-sharded, event-sourced behemoth for 1,200 writes/s. → *Start simple; let
  the numbers earn each escalation.*
- **No trade-offs.** Stating a choice without its cost. → *Every component: "this buys X, costs Y."*
- **Silence.** Designing in your head. → *Narrate everything; the interviewer scores what you say.*
- **Ignoring the interviewer's steer.** They're telling you where the points are; follow them.
- **Forgetting failure/scale.** No redundancy, no bottleneck analysis. → *Always end with "what breaks, and
  how do we scale/survive it?"* ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md), [Ch 26](../parts/06-scaling-data/ch26-replication.md)).

## B.7 The one-page cheat sheet

```
TESTS: ambiguity · trade-offs · driving the convo · breadth+depth · communication · JUDGMENT.
SCRIPT (45 min): Requirements(5) → Scope(2) → Estimate(5) → API+Data(5) → High-level(10) → Deep-dive(10) → Bottlenecks(8).
1 ASK first (scale, R:W ratio, consistency, latency) — don't draw boxes.
2 SCOPE: pick 2-3 core features, say what's out.
3 ESTIMATE: daily/10⁵=avg QPS ×peak ×fan-out; storage=size·count·replicas·retention. numbers JUSTIFY choices.
4 API + data model (key/partition choice = often half the problem = the driving question).
5 SIMPLEST design that works; WALK a read path + write path.
6 DEEP-DIVE the 1-2 hard parts (fan-out / consistency / hot key / real-time...).
7 SCALE: cache → replicate → shard → queue → redundancy; NAME each cost. "before→bottleneck→fix→new bottleneck."
TRAPS: boxes-first · requirements rabbit hole · one-component obsession · premature scaling · no trade-offs · SILENCE · ignoring the steer.
right-size: not 1 box for global, not 100 services for CRUD. start simple, scale DELIBERATELY.
```

## B.8 Practice & sources

- **Practice on the [case studies](../case-studies/README.md)** — Reddit, Twitter/X, Instagram, YouTube are
  worked end-to-end with this exact framework.
- Alex Xu, *System Design Interview* (Vols. 1–2) — many worked prompts with the same step-by-step method.
- "The System Design Primer" (open-source repo) — a large catalog of designs to practice on.
- *Designing Data-Intensive Applications*, Kleppmann — the depth behind every step's choices.
- See [Chapter 5](../parts/01-foundations/ch05-design-framework.md) (the framework) and [Appendix A](a-numbers-to-know.md)
  (the numbers you'll need on the whiteboard).

---
_[Appendices index](./README.md) | [Book Index](../README.md)_
