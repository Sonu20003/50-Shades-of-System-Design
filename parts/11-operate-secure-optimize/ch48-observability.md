---
type: chapter
chapter: 48
part: "XI - Operate, Secure & Optimize"
title: "Observability: Metrics, Logs & Traces"
slug: observability
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [requirements-and-slos, service-comms-and-mesh]
---

# Chapter 48 - Observability: Metrics, Logs & Traces

> **The one-line promise:** After this chapter you'll understand the three pillars of observability —
> **metrics, logs, and traces** — what each is for, how to instrument a system so you can answer "why is
> it broken?" about failures you didn't anticipate, and the methods (RED, USE) and pitfalls (cardinality,
> alert fatigue) that separate useful telemetry from expensive noise.

---

## 1. Why this matters

You cannot operate what you cannot see. Every chapter in this book has, at some point, said "monitor this,"
"check the metric," "trace the request" — because the difference between a system that recovers from
incidents in minutes and one that flails for hours is almost entirely **observability**: the ability to
understand what your system is doing *from the outside*, especially when something goes wrong. At 3 a.m.,
when the pager fires, observability is the difference between "p99 latency on the checkout service jumped at
14:32, correlated with a deploy, and traces show the DB call is slow" and "the site feels slow, I have no
idea why, let me start guessing."

The critical distinction this chapter draws is **monitoring vs observability.** *Monitoring* answers
**known** questions — "is CPU high? is the error rate up?" — dashboards and alerts for failure modes you
*anticipated*. *Observability* is the property of being able to answer **questions you didn't anticipate** —
to explore and debug **novel** failures ("why are requests from this one region, for this one customer
tier, on this new code path, intermittently slow?") without shipping new code to investigate. In a simple
system, monitoring is enough; in a distributed system of many services (Parts VI–X), failures are emergent
and novel, and you *need* observability — because you can't predict every way a hundred services can
interact badly. The **three pillars — metrics, logs, and traces** — are the data types that give you it.
This chapter is how to instrument systems so they're debuggable, and it ties together the SLI/SLO foundation
from [Chapter 2](../01-foundations/ch02-requirements-and-slos.md) and the resilience signals from Part IX.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Distinguish **monitoring** (known questions) from **observability** (unknown questions).
- [ ] Explain the **three pillars** — metrics, logs, traces — what each is good and bad at, and how they combine.
- [ ] Apply the **RED** (Rate, Errors, Duration) and **USE** (Utilization, Saturation, Errors) methods.
- [ ] Reason about **cardinality** and why it's the cost/scaling limit of metrics.
- [ ] Use **distributed tracing** (spans, trace IDs, context propagation) to debug across services.
- [ ] Build **actionable alerts** (symptom-based, SLO-driven) and avoid alert fatigue.

## 3. Core concepts

- **Observability** — the ability to understand a system's internal state from its external outputs;
  specifically, to answer **novel** questions without new instrumentation.
- **Monitoring** — collecting and alerting on **predefined** metrics for **anticipated** problems.
- **Metric** — a numeric measurement over time (a time series): request rate, error count, latency,
  CPU. Aggregated, cheap, great for dashboards/alerts/trends; lacks per-request detail.
- **Log** — a timestamped, often-structured record of a discrete event ("order 42 created", an error with
  stack trace). Detailed, but high-volume and expensive to store/search at scale.
- **Trace** — the end-to-end record of a single request as it flows through **multiple services**, composed
  of **spans** (one operation each) linked by a **trace ID**.
- **Span** — a single timed operation within a trace (a service call, a DB query), with start/end and
  metadata; spans nest to form the trace.
- **Cardinality** — the number of unique label/dimension combinations on a metric; the main driver of metrics
  cost and the thing that explodes if you label by user ID.
- **RED / USE** — instrumentation methods: **RED** (Rate, Errors, Duration) for **services/requests**; **USE**
  (Utilization, Saturation, Errors) for **resources**.
- **SLI/SLO** — the user-centric reliability targets observability measures
  ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)).

## 4. Deep dive

### 4.1 Monitoring vs observability

```
MONITORING (known questions)              OBSERVABILITY (unknown questions)
"Is CPU > 80%? Is error rate up?"          "Why is THIS request, from THIS region,
dashboards + alerts for anticipated         on THIS code path, intermittently slow?"
failure modes                               explore + debug NOVEL failures, no new code
```

Monitoring tells you *that* something is wrong (a known signal crossed a threshold). Observability lets you
figure out *why* — including for problems you never imagined. In a monolith with a handful of failure modes,
predefined dashboards suffice. In a distributed system, the number of possible interaction failures is
combinatorial and **you cannot predict them all**, so you need data rich enough to *ask new questions after
the fact*. The goal: when an unforeseen incident happens, you can investigate it with the telemetry you
*already have*, rather than adding logging and waiting for it to recur. Observability is a *property of the
system* (is it debuggable?), achieved through the three pillars.

### 4.2 The three pillars: metrics, logs, traces

Each pillar answers a different question; you need all three because each is strong where the others are weak.

```mermaid
flowchart LR
    M["METRICS<br/>numeric time series<br/>'WHAT is wrong & how much?'<br/>cheap, aggregated, alertable"]
    L["LOGS<br/>discrete event records<br/>'WHAT exactly happened?'<br/>detailed, high-volume"]
    T["TRACES<br/>per-request across services<br/>'WHERE is the time/failure?'<br/>the request's journey"]
    M -.detect.-> T -.localize.-> L
```

**Metrics — "what is wrong, and how much?"** Numeric aggregates over time (rate, error %, p99 latency, queue
depth, CPU). **Cheap** (pre-aggregated), perfect for **dashboards, alerts, and trends** — the *detection*
layer. Weakness: aggregated, so no per-request detail (you know error rate is 5%, not *which* requests or
*why*). Tools: **Prometheus** (pull-based, the de facto standard), Grafana (dashboards), Datadog. Often
backed by a time-series DB ([Ch 20](../04-data-foundations/ch20-nosql-landscape.md)).

**Logs — "what exactly happened?"** Discrete, detailed event records. Invaluable for digging into a specific
event (the full error, the exact inputs). **Structured logging** (JSON with consistent fields, not free
text) makes logs searchable/aggregatable. Weakness: **high volume + expensive** to store and search at scale
(you can't log everything forever); and without correlation, a log line in isolation lacks context. Tools:
the ELK/OpenSearch stack ([Ch 31](../06-scaling-data/ch31-search-at-scale.md)), Loki, Splunk.

**Traces — "where is the time/failure across services?"** The end-to-end journey of **one request** as it
hops through services, as a tree of **spans**. This is the pillar **distributed systems can't live without**:
when a request touches 15 services ([Ch 45–46](../10-architecture-delivery/ch45-monolith-vs-microservices.md)),
a trace shows you *exactly which hop* is slow or failing — answering "where did the 800 ms go?" that metrics
and logs alone can't. Tools: **OpenTelemetry** (the vendor-neutral instrumentation standard), Jaeger,
Zipkin, Tempo; the service mesh ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)) can
generate traces automatically.

**They work together:** a **metric** alert fires (error rate up) → a **trace** localizes which service/hop is
failing → **logs** for that span reveal the exact error. Detection → localization → root cause. Modern
observability links them (exemplars from metrics to traces, trace IDs in logs) so you can pivot between them.

### 4.3 The RED and USE methods — what to actually measure

"Instrument everything" is useless guidance. Two battle-tested methods tell you the *minimum* high-value
signals:

**RED — for every service/endpoint (request-centric):**
- **Rate:** requests per second.
- **Errors:** failed requests per second (and error %).
- **Duration:** latency distribution (**percentiles** p50/p99/p99.9 — never just the average,
  [Ch 2](../01-foundations/ch02-requirements-and-slos.md)).

If you instrument *only* RED on every service, you can detect and localize most user-facing problems. RED maps
directly to your **SLOs** (error rate and latency are your SLIs).

**USE — for every resource (resource-centric, [Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)):**
- **Utilization:** % busy (CPU, memory, disk, network).
- **Saturation:** how much work is queued/waiting (the leading indicator of overload —
  [Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)).
- **Errors:** error counts for the resource.

USE finds *which resource* is the bottleneck ([Ch 6](../02-scaling-compute/ch06-single-server-and-its-limits.md)).
Together: **RED tells you a service is unhealthy; USE tells you which resource is starving it.** Start here
before adding bespoke metrics.

### 4.4 Cardinality: the cost limit of metrics

The single most important operational gotcha in metrics. A metric's cost scales with its **cardinality** —
the number of unique combinations of its **labels/dimensions**. `http_requests_total{service, endpoint,
status}` with 10 services × 20 endpoints × 5 statuses = 1,000 time series: fine. But add a **high-cardinality
label** like `user_id` (millions of values) or `request_id` (unbounded), and you get **millions of time
series** — a "cardinality explosion" that blows up memory and cost in your metrics backend (Prometheus has
famously fallen over on this).

The rule: **labels must be low-cardinality and bounded** (service, region, endpoint, status — yes; user_id,
email, request_id, full URL with IDs — *no*). High-cardinality, per-request data belongs in **logs and
traces** (which are designed for it), not metrics. This is the natural division of labor between the pillars:
aggregate, bounded dimensions → metrics; per-request, high-cardinality detail → logs/traces.

### 4.5 Distributed tracing in depth

When a request fans out across services, you need to follow it. Tracing works by **context propagation**:
- A unique **trace ID** is generated at the entry point (gateway/first service) and **propagated** in
  headers through every downstream call ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)).
- Each service creates **spans** for its operations (incoming request, outgoing calls, DB queries), tagged
  with the trace ID and a parent span ID, and reports them to a trace collector.
- The collector assembles all spans with the same trace ID into a **trace** — a timeline tree showing each
  hop's duration and status.

```
trace abc123:
  [gateway 800ms]
    └─[order-svc 780ms]
        ├─[inventory-svc 30ms]
        └─[payment-svc 740ms]   ← here's the 740ms! the slow hop is obvious
              └─[DB query 720ms] ← root cause: a slow query (Ch 17/19)
```

This is *the* tool for "where did the time go / where did it fail" across services — impossible to answer
with metrics/logs alone. **Correlation IDs** (a request/trace ID stamped into every log line) tie logs to
traces, so you can jump from a slow span to its exact logs. At high volume, traces are usually **sampled**
(keep a fraction, e.g. 1%, plus all errors/slow requests) to control cost — a completeness-vs-cost trade.
**OpenTelemetry** is the open standard for instrumenting all three pillars consistently; instrument with it
to avoid vendor lock-in.

### 4.6 Alerting: actionable, symptom-based, SLO-driven

Telemetry is only useful if it *tells you when to act* — and bad alerting is worse than none, because **alert
fatigue** (too many noisy, non-actionable alerts) trains humans to ignore the pager, so the *real* alert gets
missed. Good alerting:
- **Alert on symptoms (user impact), not causes.** Alert "checkout error rate > 1% / p99 > 2s" (a user-facing
  symptom, tied to your SLO) — not "CPU > 80%" (a cause that may not affect users). High CPU isn't a problem
  if users are fine; a broken checkout is, even at low CPU.
- **Make every alert actionable.** If an alert fires and there's nothing to do, it shouldn't be an alert.
  Every page should mean "a human needs to act now."
- **Tie alerts to SLOs and error budgets** ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)): alert
  when you're **burning your error budget** too fast (burn-rate alerts), which catches real reliability
  problems and ignores harmless blips.
- **Separate pages (act now) from tickets (look later).** Not everything needs to wake someone up.

The goal: **few, high-signal, actionable alerts** that map to user impact — so the pager is trusted.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Basic **metrics** (a few dashboards), **structured logs**, an uptime check, one or two symptom alerts. That's plenty. | As you add services, a single log/metric view can't show *why* a cross-service request is slow. |
| 🟡 **Growth** | 100s–1,000s req/s | **RED** on every service + **USE** on resources; structured logs with **correlation IDs**; **SLO-based alerts** (symptom, not cause); watch **cardinality**. Introduce basic **tracing**. | Debugging across many services; metrics cost from cardinality; log volume/cost; alert fatigue. |
| 🟠 **Scale** | 10k+ req/s, many services | **Distributed tracing** (OpenTelemetry) across all services, sampled; metrics/logs/traces **correlated** (pivot between them); mesh-generated telemetry ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)); burn-rate alerting on SLOs; cardinality discipline. | Telemetry volume/cost at scale; trace sampling trade-offs; signal-to-noise; data retention. |
| 🔴 **Hyperscale** | global, millions QPS | Observability as a platform: standardized OTel instrumentation, high-cardinality observability tooling (e.g. column stores for events), intelligent sampling, automated anomaly detection, SLO dashboards per service; observability cost is itself a budget line. | Cost of observing everything, cardinality at planetary scale, finding signal in massive telemetry, sampling fidelity. |

## 6. Trade-offs & decision guide

- **Monitoring vs observability.** Monitoring (known questions, cheap) suffices for simple systems;
  observability (novel questions, richer/costlier data) is required for distributed systems where failures are
  emergent. Invest in observability proportional to system complexity.
- **The three pillars — cost vs detail.** **Metrics** = cheap, aggregated, alertable, but no per-request
  detail; **logs** = detailed but high-volume/expensive; **traces** = per-request cross-service insight but
  need propagation + sampling. **Use all three** — each covers the others' blind spots. Push high-cardinality
  detail to logs/traces, keep metrics low-cardinality.
- **Cardinality: insight vs cost.** More labels = more queryable dimensions but exponentially more time series
  and cost; high-cardinality labels (user_id) **explode** metrics. Keep metric labels **bounded**; use
  logs/traces for per-entity detail.
- **Trace sampling: completeness vs cost.** Tracing everything is expensive at scale; sampling (keep 1% + all
  errors/slow) cuts cost but may miss rare traces. Tune the rate; bias toward keeping errors/outliers.
- **Alerting: coverage vs fatigue.** Too few alerts = miss incidents; too many = **alert fatigue** (ignored
  pager). **Alert on symptoms/SLO burn, make every alert actionable**, separate pages from tickets. Fewer,
  higher-signal alerts win.

**Decision guide:**
1. Instrument **RED** (rate/errors/duration, with **percentiles**) on every service and **USE** (utilization/
   saturation/errors) on every resource — the high-value minimum.
2. **Structured logs** with **correlation/trace IDs**; keep metric labels **low-cardinality** (push per-request
   detail to logs/traces).
3. Many services? → **distributed tracing** (OpenTelemetry), sampled (+ all errors); correlate the three
   pillars.
4. **Alert on symptoms tied to SLOs** (error budget burn rate), make alerts **actionable**, separate pages
   from tickets — avoid alert fatigue.
5. Match observability investment to system **complexity**; don't over-instrument a hobby app.

## 7. Failure modes & war stories

- **"The site is slow" with no observability.** A team got reports of slowness but had only basic uptime
  checks; they spent hours **guessing** (restarting things, reading code) because they had no metrics/traces to
  localize it. With RED metrics + tracing, they'd have seen "p99 on payment-svc spiked, trace shows a slow DB
  query" in minutes. The defining reason observability exists.
- **Cardinality explosion took down monitoring.** A team added `user_id` (and a full URL with IDs) as metric
  labels; the Prometheus server's memory exploded into millions of time series and **the monitoring system
  itself crashed** — blinding them during an incident. Moving high-cardinality data to logs/traces and keeping
  metric labels bounded fixed it.
- **Alert fatigue missed the real outage.** A system had hundreds of noisy, non-actionable alerts (every CPU
  blip paged someone); the team had learned to ignore the pager, so when a *real* checkout outage alert fired,
  it was lost in the noise for an hour. Cutting to **few, symptom-based, SLO-driven** alerts restored trust.
- **Alerted on cause, not symptom.** A "CPU > 80%" alert paged the team constantly during normal high-traffic
  periods when users were perfectly fine — while a low-CPU latency problem that *did* hurt users went
  unalerted. Alerting on **user-facing symptoms** (latency/errors) aligned alerts with reality.
- **Logs without correlation IDs.** During a multi-service incident, logs from different services couldn't be
  tied to the same request, so reconstructing what happened to one failing request was nearly impossible.
  Adding a **trace/correlation ID** to every log line let them follow a request across services.
- **Couldn't find the slow hop.** A request was slow but metrics only showed aggregate latency per service;
  nobody could tell *which* downstream call ate the time. Distributed tracing immediately showed the 740 ms
  payment→DB span. Metrics detect; **traces localize.**

## 8. Summary & cheat sheet

- **You can't operate what you can't see.** **Monitoring** answers *known* questions (anticipated failures);
  **observability** is the ability to answer *unknown/novel* questions — essential for distributed systems
  where failures are emergent.
- **Three pillars** (use all three; each covers the others' blind spots): **METRICS** (numeric time series —
  cheap, aggregated, alertable; "what & how much") · **LOGS** (discrete detailed events — high-volume; "what
  exactly happened") · **TRACES** (one request across services as spans — "where did the time/failure go",
  *essential for distributed systems*). Flow: metric **detects** → trace **localizes** → log **root-causes**.
- **RED** (Rate, Errors, **Duration as percentiles**) for every **service**; **USE** (Utilization, Saturation,
  Errors) for every **resource** — the high-value minimum, mapped to your **SLOs**.
- **Cardinality** is the cost limit of metrics: keep labels **low-cardinality/bounded** (service/region/
  endpoint/status — yes; **user_id/request_id — no**, they explode metrics). Per-request detail → logs/traces.
- **Distributed tracing** = **trace ID** propagated through every hop + **spans** assembled into the request's
  journey; **correlation IDs** link logs to traces; **sample** at scale (keep errors/outliers). Use
  **OpenTelemetry**.
- **Alerting:** alert on **symptoms/user impact tied to SLOs (error-budget burn)**, **not causes**; make every
  alert **actionable**; separate pages from tickets — few high-signal alerts beat alert fatigue.

### Quick card

```
can't operate what you can't see. MONITORING = known questions (anticipated). OBSERVABILITY = unknown/novel questions (distributed systems need it).
3 PILLARS: METRICS (numeric time series, cheap, aggregated, ALERT) · LOGS (detailed events, high-volume, "what exactly") · TRACES (1 request across services = spans, "WHERE went the time"). detect→localize→root-cause.
RED (Rate/Errors/Duration-as-PERCENTILES) per SERVICE · USE (Utilization/Saturation/Errors) per RESOURCE. map to SLOs.
CARDINALITY = metrics cost limit. labels LOW-cardinality/bounded (service/region/endpoint/status). NEVER user_id/request_id on metrics → explodes. per-request detail → logs/traces.
tracing = TRACE ID propagated every hop + SPANS assembled. correlation IDs link logs↔traces. SAMPLE at scale (keep errors). use OpenTelemetry.
ALERT on SYMPTOMS/SLO burn, NOT causes (not "CPU>80%"). every alert ACTIONABLE. pages vs tickets. avoid ALERT FATIGUE.
```

## 9. Further reading

- *Site Reliability Engineering* (Google) and *The Site Reliability Workbook* — SLO-based alerting, the "four
  golden signals" (latency, traffic, errors, saturation), and monitoring philosophy.
- Tom Wilkie, "The RED Method"; Brendan Gregg, "The USE Method" — the two instrumentation methods, from their
  authors.
- Charity Majors et al., *Observability Engineering* — the modern (high-cardinality, traces-first) view;
  monitoring vs observability.
- OpenTelemetry, Prometheus, Grafana, and Jaeger documentation — the open-source observability stack.
- Cindy Sridharan, *Distributed Systems Observability* (free O'Reilly report) — the three pillars, concisely.
- Next: [Ch 49 — Reliability Engineering: SRE, Chaos & Disaster Recovery](ch49-reliability-chaos-dr.md), turning
  this visibility into reliability practice.

---
_Part: XI - Operate, Secure & Optimize | Prev: [Ch 47 — API Design & Versioning: REST, GraphQL, gRPC](../10-architecture-delivery/ch47-api-design-and-versioning.md) | Next: [Ch 49 — Reliability Engineering: SRE, Chaos & Disaster Recovery](ch49-reliability-chaos-dr.md) | [Index](../../README.md)_
