---
type: chapter
chapter: 2
part: "I - Foundations & Mental Models"
title: "Requirements: Functional, Non-Functional, SLI/SLO/SLA"
slug: requirements-and-slos
status: done
difficulty: 1   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-20
prerequisites: [discipline-of-system-design]
---

# Chapter 2 - Requirements: Functional, Non-Functional, SLI/SLO/SLA

> **The one-line promise:** After this chapter you'll be able to turn vague goals like "it should
> be fast and reliable" into *measurable* targets — latency percentiles, availability nines,
> consistency levels — and express them as SLIs, SLOs, and SLAs that actually drive design.

---

## 1. Why this matters

"The site is slow." It's the most expensive sentence in engineering, because it's unmeasurable
and therefore unfixable. Slow for whom? At what percentile? On which endpoint? Compared to what
target? Until you answer those, every "fix" is a guess, and you'll spend a sprint optimizing the
average while the p99 — the experience that actually makes users leave — stays broken.

Here's the trap: **the average lies.** Imagine 100 requests; 99 take 50 ms and one takes 5,000 ms
(a GC pause, a cold cache, a lock). The *average* is ~100 ms — looks great on a dashboard. But 1
in 100 of your users just waited 5 seconds. On a page that makes 50 backend calls to render,
*almost every page load* hits at least one of those slow calls. You shipped a "100 ms average"
and your users experience a janky, unreliable product. Amazon famously found that **every 100 ms
of added latency cost them measurable revenue**; Google found that an extra 500 ms on search
reduced traffic. Latency is not a vanity metric — it's money.

This chapter is how you stop guessing. It's also the prerequisite for *every* design decision in
this book, because — as Chapter 1 argued — architecture is driven by **non-functional
requirements**, and you can't trade off what you haven't quantified.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Separate **functional** requirements (what it does) from **non-functional** requirements (how well).
- [ ] Read and reason about **latency percentiles** (p50/p90/p99/p99.9) and explain why the average is misleading.
- [ ] Convert availability "nines" into real downtime budgets and understand how they *compound*.
- [ ] Define an **SLI**, an **SLO**, and an **SLA**, and explain how they relate.
- [ ] Use an **error budget** to make data-driven decisions about shipping vs stabilizing.
- [ ] Name the key NFRs and how each one pushes a design.

## 3. Core concepts

- **Functional requirement (FR)** — a behavior the system must have. "Users can post a comment."
- **Non-functional requirement (NFR)** — a quality constraint on that behavior. "Posting a
  comment returns in < 200 ms at p99 and succeeds 99.95% of the time."
- **SLI (Service Level *Indicator*)** — a *measurement* of some aspect of service, expressed as a
  ratio of good events to total events. E.g. "proportion of requests served in < 300 ms," or
  "proportion of requests that return non-5xx." An SLI is a number you can graph.
- **SLO (Service Level *Objective*)** — a *target* for an SLI over a window. E.g. "99.9% of
  requests succeed, measured over 28 days." This is what your team commits to internally.
- **SLA (Service Level *Agreement*)** — a *contract* with an external party that includes
  consequences (refunds, credits) if an SLO-like target is missed. SLAs are looser than your
  internal SLOs *on purpose* (you want to catch problems before you breach a contract).
- **Error budget** — `1 − SLO`. If your SLO is 99.9% success, your error budget is 0.1% of
  requests (or of time). It's the amount of unreliability you're *allowed* to spend — a feature,
  not a failure.
- **Percentile (pN)** — the value below which N% of observations fall. p99 latency = "99% of
  requests were at least this fast; the slowest 1% were worse."

> **The relationship in one line:** You **measure** an SLI, you **target** an SLO, you **promise**
> an SLA, and you **spend** an error budget.

## 4. Deep dive

### 4.1 The non-functional requirements that drive design

These are the dials. Every architectural decision in this book is ultimately about moving one of
these at the expense of another.

| NFR | The question it answers | Example target |
|-----|------------------------|----------------|
| **Latency** | How long does one request take? | p99 < 200 ms |
| **Throughput** | How many requests per unit time? | 50,000 req/s sustained |
| **Availability** | What fraction of the time is it up/working? | 99.95% monthly |
| **Durability** | Once written, how safe is the data? | 99.999999999% ("11 nines") |
| **Consistency** | Do all readers see the same, latest value? | "read-your-writes" for the author |
| **Scalability** | How does it behave as load grows? | linear to 10× with added nodes |
| **Cost** | What does it cost to run per unit of work? | < $0.001 per request |
| **Security / Privacy** | Who can access what, and is it protected? | encrypted in transit + at rest |

Note **latency vs throughput are not the same** and often trade off. Batching increases
throughput (more work per syscall/round-trip) but increases latency (you wait to fill the batch).
A highway analogy: latency is how long *your* car takes end-to-end; throughput is how many cars
pass per minute. Adding lanes (parallelism) raises throughput without helping your single trip.

### 4.2 Percentiles, and why the average is a liar

Latency distributions are **right-skewed with a long tail** — a big cluster of fast requests and
a thin tail of very slow ones (caused by GC pauses, cache misses, lock contention, retries, a
slow replica). The mean gets dragged around by that tail and hides it at the same time.

```
Requests by latency (one slow box poisons the tail):

 count
   │ ███
   │ ████
   │ █████
   │ ██████
   │ ███████▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▁▂   ← the tail that hurts
   └────────────────────────────────────────────────────► latency
     50ms        p50    p90  p99           p99.9 = 3s
```

**Always specify a percentile.** Conventions:
- **p50 (median)** — the typical experience.
- **p90 / p95** — what a noticeably unlucky user sees.
- **p99 / p99.9** — the tail. At scale this is *most page loads*, because of **tail amplification**:
  if rendering a page requires 100 independent backend calls, the chance *all* of them beat p99
  is `0.99^100 ≈ 37%` — so ~63% of page loads hit at least one p99-slow call. **The tail is the
  common case.** This is why hyperscalers obsess over p99.9.

> Rule: optimize the percentile your users actually feel. For an interactive API that's usually
> p99; for a fan-out service feeding other services, even p99.9.

### 4.3 Availability: the nines, and how they compound

Availability is usually quoted in "nines." Convert it to a *downtime budget* to make it real:

| Availability | Downtime / year | Downtime / month | Downtime / day |
|-------------|-----------------|------------------|----------------|
| 99% ("two nines") | ~3.65 days | ~7.2 hours | ~14.4 min |
| 99.9% ("three nines") | ~8.77 hours | ~43.8 min | ~1.44 min |
| 99.95% | ~4.38 hours | ~21.9 min | ~43 s |
| 99.99% ("four nines") | ~52.6 min | ~4.4 min | ~8.6 s |
| 99.999% ("five nines") | ~5.26 min | ~26 s | ~0.86 s |

Two things engineers consistently underestimate:

**1. Each nine is exponentially more expensive.** Going 99.9% → 99.99% is not "10% more work";
it typically means removing single points of failure, multi-AZ redundancy, automated failover,
and rigorous deploy safety. Going to five nines usually means you can't have a human in the
recovery loop at all — 26 seconds/month isn't enough time to *read the page*, let alone fix it.

**2. Availability compounds in series and is rescued by parallel.** If a request must traverse
three independent services that are each 99.9% available:

```
A_series = 0.999 × 0.999 × 0.999 ≈ 0.997  → ~99.7%  (worse than any single component!)
```

Dependencies in the critical path *multiply down*. The fixes: remove dependencies from the
critical path (make them async/optional), or add redundancy so a component's availability is
itself the parallel combination of replicas:

```
A_parallel = 1 − (1 − 0.99)²  = 1 − 0.0001 = 0.9999  → two 99% nodes give ~99.99%
```

This single idea — *series multiplies risk, parallel divides it* — underlies load balancing,
replication, and multi-region design throughout the book.

### 4.4 SLI → SLO → SLA, concretely

Work from the user's experience inward:

```mermaid
flowchart TB
    U["User-centric question:<br/>'Did the request work, and was it fast?'"]
    U --> SLI["SLI (measure it)<br/>good events / total events<br/>e.g. % of requests &lt;300ms AND non-5xx"]
    SLI --> SLO["SLO (target it)<br/>99.9% over rolling 28 days<br/>(internal commitment)"]
    SLO --> EB["Error budget = 1 − SLO<br/>0.1% → ~40 min/28d of 'allowed' badness"]
    SLO --> SLA["SLA (promise it)<br/>99.5% or refunds<br/>(external contract, looser)"]
```

**Good SLIs are request-based and user-centric.** Prefer "proportion of valid requests that
succeed quickly" over server-side proxies like CPU. A common, robust SLI shape:

> `SLI = (count of requests with status < 500 AND latency < threshold) / (count of valid requests)`

**Setting the SLO:** base it on what users actually need, not on what's technically maximal.
100% is the wrong target — it's infinitely expensive and removes your ability to ever take risk.
Pick the lowest number that keeps users happy, then defend it.

### 4.5 The error budget: reliability as a currency

This is the operational payoff of the whole chapter. If your SLO is 99.9%, you are *expected* to
fail 0.1% of the time. That 0.1% is a **budget you get to spend** — on risky deploys, experiments,
migrations, and chaos testing.

The policy that makes it powerful (popularized by Google SRE):

- **Budget remaining → ship fast.** You're comfortably within SLO; take risks, release features,
  run experiments. Reliability that's "too good" is wasted opportunity to move faster.
- **Budget exhausted → freeze features, fix reliability.** No new releases until you're back
  under SLO. This aligns dev (wants to ship) and ops (wants stability) around one number instead
  of an argument.

The error budget turns "how reliable should we be?" from a religious debate into arithmetic.

## 5. The Scale Ladder 🪜

How requirements practice changes as you grow.

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Informal targets ("feels fast"). Maybe an uptime check. Don't over-formalize. | First real users complain about a slow endpoint you never measured; no data to diagnose it. |
| 🟡 **Growth** | 100s–1,000s req/s | Define a handful of SLIs (latency p99, success rate) on key endpoints. Set internal SLOs. Start tracking error budget informally. | A few "slow" endpoints turn out to dominate tail latency; you need per-endpoint and per-percentile breakdowns. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Formal SLOs per critical user journey, error-budget policy governs releases, SLAs with key customers. Tail (p99.9) becomes a board-level metric. | Tail amplification across many services; one slow dependency violates many SLOs at once. |
| 🔴 **Hyperscale** | global, millions QPS | Per-region, per-tier SLOs; budgets drive automated rollback; reliability is staffed (SRE) and the error budget gates the entire org's velocity. | The cost of the *next nine* rivals the cost of the product; you trade features for reliability and vice-versa, explicitly. |

## 6. Trade-offs & decision guide

- **Higher availability ⇄ lower velocity & higher cost.** Every nine narrows your error budget
  and slows safe change. Don't buy nines you don't need; a batch analytics job does not need the
  availability of a checkout flow.
- **Strong consistency ⇄ availability & latency.** Promising "always the latest value" limits how
  available and fast you can be (the heart of CAP, [Chapter 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)).
  Decide consistency *per data type*, not globally.
- **Tight latency SLO ⇄ cost.** Shaving the tail means more capacity headroom, caching, and
  redundancy — all of which cost money. Trim p99.9 only where users feel it.
- **SLA looser than SLO — always.** Your external promise (SLA) must be more lenient than your
  internal target (SLO), so you get alerted and recover *before* you breach a contract.

**Decision guide for setting an SLO:**
1. Identify the **critical user journey** (checkout, post, search) — not internal services.
2. Pick an **SLI** that reflects that journey from the user's side.
3. Set the SLO to the **lowest reliability users won't notice** — then protect it.
4. Derive the **error budget** and write the policy *before* you're out of budget.

## 7. Failure modes & war stories

- **Optimizing the mean.** A team cut average latency 30% by speeding up already-fast requests,
  while the p99 (the slow tail that users actually abandoned on) was untouched. Conversion didn't
  move. The dashboard looked great; the business didn't care.
- **The 100% SLO trap.** Promising "zero downtime" removes your error budget entirely, so *any*
  change is "too risky," velocity collapses, and ironically reliability gets *worse* because you
  stop practicing safe deploys. Target the right number, not the maximum.
- **Hidden series dependency.** A "99.99%" checkout flow that synchronously called a "99.9%"
  recommendations service inherited the weaker number — and added the recs service's outages to
  its own. The fix was making recommendations *optional* (degrade gracefully, [Chapter 44](../09-resilience/ch44-backpressure-and-degradation.md))
  so a recs outage no longer broke checkout.
- **AWS S3 us-east-1, 2017.** A command run during routine maintenance removed more capacity than
  intended and cascaded; a swath of the internet that depended on S3 in one region went down.
  Lesson for *your* SLOs: your availability is bounded by the availability of everything in your
  critical path, including third parties — count them in your budget.
- **The meaningless SLA.** "99.9% uptime" with no definition of "up," no measurement method, and
  a refund of 5% of one month's bill. It satisfied procurement and protected nobody. An SLA
  without a clear SLI behind it is theater.

## 8. Summary & cheat sheet

- **FR = what it does; NFR = how well.** NFRs (latency, throughput, availability, durability,
  consistency, cost) drive architecture.
- **The average lies.** Always quote a **percentile**; optimize the one users feel (usually p99).
- **Tail amplification:** with many backend calls per page, the p99 path is the *common* path.
- **Nines → downtime budget;** each nine is exponentially harder. **Series multiplies risk;
  parallel divides it.**
- **SLI = measure, SLO = target, SLA = promise, error budget = 1 − SLO = currency to spend.**
- **Don't target 100%.** Pick the lowest reliability users won't notice; defend it with an
  error-budget policy.
- **SLA must be looser than SLO**, so you catch breaches internally first.

### Quick-reference

```
Availability    Downtime/year   Downtime/month
99%             ~3.65 days       ~7.2 h
99.9%           ~8.8 h           ~44 min
99.99%          ~52.6 min        ~4.4 min
99.999%         ~5.26 min        ~26 s

Series:   A_total = A1 × A2 × A3      (dependencies multiply down)
Parallel: A_total = 1 − (1−A)^n       (redundancy multiplies up)
Error budget = 1 − SLO
```

## 9. Further reading

- *Site Reliability Engineering* (Google, O'Reilly, 2016) — Ch. 3–4 on SLIs/SLOs and error
  budgets; the canonical source.
- *The Site Reliability Workbook* (Google, 2018) — practical SLO-setting worksheets.
- Gil Tene, *"How NOT to Measure Latency"* (talk) — coordinated omission and why your latency
  numbers are probably optimistic.
- Jeffrey Dean & Luiz Barroso, *"The Tail at Scale"* (CACM, 2013) — the definitive paper on why
  the tail dominates at scale.
- See also [Appendix A](../../appendices/a-numbers-to-know.md) for the latency/availability
  cheat sheets and [Appendix B](../../appendices/b-interview-playbook.md) for eliciting
  requirements in an interview.

---
_Part: I - Foundations & Mental Models | Prev: [Ch 1 — The Discipline of System Design](ch01-discipline-of-system-design.md) | Next: [Ch 3 — Estimation & Capacity Planning](ch03-estimation-and-capacity.md) | [Index](../../README.md)_
