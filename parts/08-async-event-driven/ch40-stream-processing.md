---
type: chapter
chapter: 40
part: "VIII - Asynchronous & Event-Driven Systems"
title: "Stream Processing: Windows, Watermarks & Exactly-Once"
slug: stream-processing
status: done
difficulty: 4   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [the-log-kafka, eda-event-sourcing-cqrs, time-clocks-ordering]
---

# Chapter 40 - Stream Processing: Windows, Watermarks & Exactly-Once

> **The one-line promise:** After this chapter you'll understand how to compute continuously over
> never-ending streams of events — the hard problems of **windowing** (bounding an infinite stream),
> **event-time vs processing-time** and **watermarks** (handling late/out-of-order data), **stateful**
> processing, and **exactly-once** — and when to reach for stream processing instead of batch.

---

## 1. Why this matters

You have a log of events flowing through Kafka ([Ch 38](ch38-the-log-kafka.md)). Now you want to *compute*
over it **continuously and in real time**: count clicks per minute, detect fraud as transactions happen,
maintain a live leaderboard, build the CQRS read models from [Ch 39](ch39-eda-event-sourcing-cqrs.md),
trigger alerts the instant a metric crosses a threshold, join a stream of orders with a stream of payments.
This is **stream processing** — and it's a genuinely different and harder paradigm than the request/response
and batch processing you're used to, because the input **never ends**.

That "never ends" breaks everything you take for granted. You can't "count all the events" — the stream is
infinite, so you must define **windows** (e.g. "per 1-minute bucket"). You can't trust that events arrive in
order or on time — a mobile event from 30 seconds ago might arrive *now* (the phone was in a tunnel), so you
must distinguish **when the event happened** (event time) from **when you processed it** (processing time)
and decide how long to wait for stragglers (**watermarks**). You must maintain **state** (running counts,
joins) across a continuous flow, and survive failures without losing or double-counting it (**exactly-once**).
These problems — windowing, time semantics, late data, stateful fault-tolerance — are the substance of
stream processing, and getting them wrong silently produces wrong numbers (the worst kind of bug: a
dashboard that's confidently incorrect). This chapter is the conceptual toolkit, building directly on the
log ([Ch 38](ch38-the-log-kafka.md)) and the ordering/clock theory of
[Chapter 34](../07-distributed-theory/ch34-time-clocks-ordering.md).

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why **unbounded streams** require **windowing**, and the window types (tumbling, sliding, session).
- [ ] Distinguish **event time vs processing time** and why event time is what you usually want.
- [ ] Explain **watermarks** and the **completeness vs latency** trade-off for late/out-of-order data.
- [ ] Describe **stateful stream processing** (aggregations, joins) and how state is made fault-tolerant.
- [ ] Explain **exactly-once** stream processing (checkpointing, transactional sinks) and its limits.
- [ ] Compare **stream vs batch** and choose between them (and know the **lambda/kappa** architectures).

## 3. Core concepts

- **Stream processing** — computing continuously over an **unbounded** (never-ending) stream of events, in
  near-real-time, often maintaining state.
- **Bounded vs unbounded data** — *bounded* = a finite dataset (a file, a table → batch); *unbounded* = an
  infinite stream (events forever → stream).
- **Event time** — the timestamp of **when the event actually happened** (at the source).
- **Processing time** — **when the stream processor handled** the event (wall clock at processing).
- **Window** — a way to slice an unbounded stream into finite chunks to aggregate over (by time or count).
- **Watermark** — a marker asserting "I believe all events with event-time ≤ T have now arrived"; it lets
  the system decide when a window is *complete* enough to emit.
- **Late event** — an event that arrives after the watermark for its window has passed.
- **Stateful processing** — operations that remember information across events (running counts, joins,
  sessionization); the state must be fault-tolerant.
- **Checkpoint / state snapshot** — periodic durable snapshots of processing state for fault recovery.
- **Exactly-once (stream)** — each event affects the result exactly once despite failures (via checkpoints +
  transactional/idempotent sinks).

## 4. Deep dive

### 4.1 The unbounded problem: why streams need windows

Batch processing ([Ch 41](ch41-batch-and-pipelines.md)) operates on **bounded** data: "process today's
file." It can wait for *all* the data, then compute. Stream processing operates on **unbounded** data: the
events never stop, so "count all the clicks" is meaningless (the answer is always "more coming"). To produce
results, you must **bound the unbounded** — slice the infinite stream into finite **windows** and compute
per window:

```
TUMBLING (fixed, non-overlapping):  [0–1m][1–2m][2–3m]   each event in exactly one window. "clicks per minute."
SLIDING (fixed size, overlapping):  [0–5m][1–6m][2–7m]   overlapping; "5-min moving average updated every 1m."
SESSION (gap-based, dynamic):       [activity]...gap...[activity]   windows defined by inactivity gaps. "user sessions."
```

- **Tumbling:** fixed-size, non-overlapping — each event belongs to exactly one window. The default for "per
  minute/hour" aggregates.
- **Sliding:** fixed-size but overlapping (advance by a smaller step) — for moving averages / "last 5 minutes,
  updated every minute."
- **Session:** dynamic, defined by **gaps of inactivity** — group a user's bursts of activity into a
  "session," closing the window after N minutes of silence. Great for user behavior analysis.

Windows turn "compute over infinity" into "compute over a series of finite buckets" — the foundational move
of stream processing.

### 4.2 Event time vs processing time — the heart of the matter

This distinction is *the* thing people get wrong, and it produces silently-wrong results. Consider counting
"events per minute":
- **Processing time:** bucket events by *when your processor sees them*. Simple, but **wrong** when events are
  delayed — a batch of events from 14:00 that arrives at 14:05 (network lag, a phone offline in a tunnel,
  a retry) gets counted in the 14:05 bucket, not 14:00. Your "per-minute" counts are distorted by *your
  system's* delays, not reality.
- **Event time:** bucket events by *when they actually happened* (the source timestamp). **Correct** — the
  14:00 events count in the 14:00 window no matter when they arrive — but it forces you to handle **out-of-
  order and late** events (you're filling in a window for 14:00 while also processing 14:05).

```
event happened 14:00:30, arrived 14:05:00 (5-min delay):
  processing-time window: counted in 14:05  ← WRONG (distorted by delay)
  event-time window:      counted in 14:00  ← RIGHT (reflects reality)
```

**You almost always want event time** for correctness (analytics, billing, fraud must reflect *when things
happened*). But event-time processing collides with reality: events arrive **out of order** and **late**
(because of the clock/network truths of [Ch 34](../07-distributed-theory/ch34-time-clocks-ordering.md)). So
the central question becomes: *for an event-time window like "14:00–14:01", how long do I wait for
straggler events before I declare it done and emit the result?* That's what watermarks answer.

### 4.3 Watermarks: completeness vs latency

A **watermark** is the stream processor's assertion: *"I believe I've now seen all events with event-time ≤
T."* When the watermark passes a window's end, the system considers that window **complete** and emits its
result. The watermark is essentially a heuristic estimate of "how far behind real time the slowest events
are":

```
watermark advances as event-time progresses, lagging behind to allow for late data:
  current event-time seen: 14:06   watermark: 14:04 (allowing ~2 min for stragglers)
  → windows ending ≤ 14:04 are "complete" → emit their results
  → an event for 14:03 arriving now (watermark already 14:04) is LATE
```

This creates a fundamental **trade-off** with no perfect answer:
- **Wait longer (watermark lags more)** → more **complete/accurate** results (fewer stragglers missed), but
  **higher latency** (results emitted later) and more state held open.
- **Wait less (watermark lags little)** → **lower latency** (fast results), but you'll **miss late events**
  (incomplete/less accurate).

You choose where to sit on the completeness-vs-latency spectrum per use case. And you decide how to handle
**late events** that arrive after the watermark: **drop** them (simplest, lose data), **side-output** them
(send to a separate stream for special handling), or **update** the already-emitted result (allow late
corrections — accurate but means downstream consumers must handle retractions/updates). There's no free
lunch — the stream is infinite and the data is late, so you're always trading completeness for latency.

### 4.4 Stateful stream processing

Many useful computations need **state** carried across events: a running count per key, a join of two
streams, deduplication, sessionization, "alert if this user's transaction count in 5 minutes > 10." The
processor maintains this state (often in an embedded key-value store like RocksDB —
[Ch 16](../04-data-foundations/ch16-storage-engines.md) — partitioned by key, the same per-key partitioning
as Kafka [Ch 38](ch38-the-log-kafka.md)).

The hard part is **fault tolerance**: if a processor crashes, its in-memory state must not be lost or
corrupted. The standard solution is **checkpointing** — periodically snapshot the state (and the input
positions/offsets) durably; on failure, **restore from the last checkpoint and replay** the input from the
corresponding offset (the log's replayability, [Ch 38](ch38-the-log-kafka.md), is what makes this possible).
Flink's distributed snapshots (Chandy-Lamport algorithm) and Kafka Streams' changelog-backed state stores
(state changes written to a compacted Kafka topic, [Ch 38](ch38-the-log-kafka.md)) are the two canonical
approaches. **Stream joins** are especially stateful — joining two streams requires buffering events from
both within a window until their match arrives (a stream-stream join), or joining a stream against a slowly-
changing table (stream-table join, the basis of enrichment).

### 4.5 Exactly-once stream processing

Combine the lessons of [Ch 37](ch37-message-queues-and-brokers.md) (delivery semantics) with stateful
processing and you get the stream-processing version of exactly-once. The danger: if a processor crashes
mid-computation and replays from a checkpoint, it might **double-count** events (process them again) — so a
naive replay gives at-least-once, and your "count" is wrong. **Exactly-once stream processing** ensures each
event affects the state and output **exactly once** despite failures, via:
- **Checkpointed state + input offsets together** — the state snapshot and the consumed offset are committed
  atomically, so on recovery you resume from a consistent point (no gap, no overlap).
- **Transactional sinks** — output is written transactionally tied to the checkpoint (e.g. Kafka transactions,
  [Ch 38](ch38-the-log-kafka.md), or idempotent writes), so partial/duplicate outputs from a failed-then-
  recovered run are not visible.

The **same asterisk as always** ([Ch 37–38](ch37-message-queues-and-brokers.md)): exactly-once is guaranteed
**within the framework's boundary** (Kafka→Flink→Kafka, or Kafka Streams' Kafka↔Kafka). The moment you write
to an **external** system (a database, an email API), you're back to needing **idempotency / the outbox
pattern** at that edge ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)). Exactly-once stream processing
is real and valuable, but it doesn't magically make your external side-effects exactly-once.

### 4.6 Stream vs batch — and lambda/kappa

Stream and batch are two ways to process data, with a classic tension:

| | **Batch** ([Ch 41](ch41-batch-and-pipelines.md)) | **Stream** |
|---|------|--------|
| Data | bounded (files, tables) | unbounded (events) |
| Latency | minutes–hours (run on a schedule) | seconds–subsecond (continuous) |
| Correctness | easy (all data present; recompute) | harder (windows, late data, watermarks) |
| Reprocessing | natural (just rerun) | needs replay from the log |
| Use for | reports, ETL, ML training, large historical aggregates | real-time dashboards, alerting, fraud, live features |

Historically, the **Lambda architecture** ran *both*: a **batch layer** for accurate, complete results
(recomputed periodically) plus a **speed/streaming layer** for low-latency approximate results, merged at
query time. It works but means maintaining **two codebases** computing the same thing — a notorious
operational and correctness burden (keeping batch and stream logic in sync). The **Kappa architecture**
(Jay Kreps) is the modern simplification: **use the stream (the log) for everything** — for "batch"
reprocessing, just **replay** the log through the same streaming code. One codebase, one paradigm; the log's
retention/replay ([Ch 38](ch38-the-log-kafka.md)) makes historical reprocessing possible without a separate
batch layer. Kappa is increasingly the default where the stream engine is powerful enough; batch still wins
for huge historical aggregates and ML training where latency doesn't matter
([Ch 41](ch41-batch-and-pipelines.md)).

**The tooling:** **Apache Flink** (the most powerful: true event-time, exactly-once, complex stateful jobs),
**Kafka Streams** (a library, not a cluster — great when you're already on Kafka), **Spark Structured
Streaming** (micro-batch, unifies with Spark batch), and cloud services (Google Dataflow/Beam, Kinesis Data
Analytics).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | You almost certainly don't need stream processing. A scheduled query/cron job (batch) computes your metrics fine. Don't stand up Flink. | Real-time needs (live dashboard, instant alerting/fraud) that a periodic batch job can't meet. |
| 🟡 **Growth** | 100s–1,000s req/s | Simple stream processing where real-time matters: **Kafka Streams** (a library, no cluster) for per-key aggregates/enrichment/read-model building. Event time + tumbling windows; idempotent sinks. | Out-of-order/late data correctness; stateful fault tolerance; joins; exactly-once across systems. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Real stream engine (**Flink**) for event-time windowing, watermarks, large stateful jobs, exactly-once pipelines; checkpointing; building/maintaining CQRS read models ([Ch 39](ch39-eda-event-sourcing-cqrs.md)) from the log; consider **kappa** (replay for reprocessing). | State size/scaling, watermark tuning (completeness vs latency), exactly-once at external boundaries, operational weight of a streaming cluster. |
| 🔴 **Hyperscale** | global, millions QPS | Stream processing is core infra: large stateful Flink/streaming jobs computing real-time features, fraud, dashboards, and projections off the log; kappa-style unified processing; the log + streaming = the data platform. | Massive state management, global event-time correctness, cost of always-on processing, exactly-once across a complex estate. |

## 6. Trade-offs & decision guide

- **Stream vs batch.** Stream = low latency (real-time), but harder correctness (windows, late data,
  watermarks) and always-on cost. Batch = simpler, accurate, cheaper per unit, but high latency. **Use stream
  only where real-time genuinely matters** (dashboards, alerting, fraud, live features); batch for reports/
  ETL/training. Don't stream what a cron job can compute.
- **Event time vs processing time.** Event time = correct (reflects when things happened) but must handle
  out-of-order/late data; processing time = simple but distorted by your system's delays. **Default to event
  time** for correctness; processing time only when "when we saw it" is genuinely what you want.
- **Watermark: completeness vs latency.** Wait longer = more accurate, slower, more state; wait less = faster,
  misses late events. Tune per use case; decide whether to drop / side-output / update for late events.
- **Exactly-once vs simplicity.** Exactly-once (checkpoints + transactional sinks) prevents double-counting
  but adds complexity and overhead; at-least-once + idempotency is often enough. Either way you need
  idempotency at **external** boundaries — framework exactly-once stops at its edge.
- **Lambda vs kappa.** Lambda (batch + stream layers) = accurate + low-latency but **two codebases** to keep
  in sync (painful); kappa (stream + replay) = one codebase, simpler, if the engine + log retention support
  it. **Prefer kappa** where feasible.

**Decision guide:**
1. Does the result need to be **real-time** (seconds)? If no → **batch** ([Ch 41](ch41-batch-and-pipelines.md)),
   simpler and cheaper. If yes → **stream**.
2. Already on Kafka, per-key aggregates/enrichment? → **Kafka Streams** (library). Complex event-time/state/
   exactly-once? → **Flink**.
3. **Use event time + watermarks** for correct time-based aggregates; choose window type (tumbling/sliding/
   session) by the question.
4. Stateful? → **checkpointing** for fault tolerance; **exactly-once** if double-counting is unacceptable —
   plus **idempotency/outbox** at external sinks ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
5. Need historical reprocessing? → **replay the log (kappa)** rather than a separate batch layer where
   possible.

## 7. Failure modes & war stories

- **Processing-time windows gave wrong counts.** A team bucketed "events per minute" by processing time;
  whenever ingestion lagged (a spike, a retry storm, mobile clients reconnecting), events from minute N
  landed in minute N+k, and the per-minute dashboard was visibly, confidently **wrong**. Switching to
  **event-time** windows with a watermark fixed the numbers. The defining stream-processing bug.
- **Watermark too tight dropped real data.** To minimize latency, a job set a tiny watermark delay; mobile
  events that were legitimately a few minutes late (offline phones) arrived after the watermark and were
  **dropped**, undercounting. Widening the watermark (accepting more latency) or side-outputting late events
  recovered the data. Completeness vs latency is a real dial, not a default.
- **Lost state on crash.** A stateful aggregation kept running counts only in memory; a processor crash
  **lost the state**, and on restart the counts reset/were wrong. Checkpointing state + offsets durably (and
  replaying from the log) made it fault-tolerant.
- **Double-counting on replay.** After a failure, a job replayed events from before the crash and
  **re-applied** them to the state, inflating counts (at-least-once without exactly-once). Atomic
  checkpoint-of-state-and-offsets (exactly-once) eliminated the double-count.
- **Exactly-once misunderstood at the sink.** A Flink job was "exactly-once," but its sink wrote to an
  external database non-idempotently; a recovery re-emitted records and **double-wrote** to the DB —
  exactly-once held inside Flink but not past its boundary. Idempotent/transactional DB writes were needed
  ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Lambda's two-codebase drift.** A team ran a Lambda architecture; the batch and streaming layers computed
  the "same" metric with subtly different logic, and they **disagreed**, eroding trust in both. Migrating to
  **kappa** (one streaming codebase + replay for reprocessing) removed the drift.
- **Streamed what should've been batched.** A team built an always-on Flink job for a daily report that a
  nightly SQL query would have produced — paying for 24/7 streaming infra and complexity for a result nobody
  needed in real time. Match the paradigm to the latency requirement.

## 8. Summary & cheat sheet

- **Stream processing** computes continuously over **unbounded** event streams in near-real-time, often
  **statefully** — a harder paradigm than batch because the input never ends.
- **Windows** bound the infinite stream: **tumbling** (fixed, non-overlapping — "per minute"), **sliding**
  (overlapping — moving averages), **session** (gap-based — user activity).
- **Event time** (when it happened) vs **processing time** (when you saw it): **default to event time** for
  correctness — processing time is distorted by *your* delays — but event time forces handling **out-of-order
  and late** events.
- **Watermarks** assert "all events ≤ T have arrived" to decide when a window is complete → the
  **completeness vs latency** trade-off (wait longer = accurate but slow; wait less = fast but miss late
  data). Handle late events by **drop / side-output / update**.
- **Stateful** processing (counts, joins) needs fault tolerance via **checkpointing** (snapshot state +
  offsets durably; recover by restore + **replay** from the log).
- **Exactly-once** stream processing (atomic checkpoint of state+offsets + **transactional/idempotent
  sinks**) prevents double-counting — but only **within the framework**; external sinks still need
  **idempotency/outbox** ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Stream vs batch:** stream for real-time (dashboards/alerting/fraud/live features), batch for reports/ETL/
  training. **Lambda** (batch+stream, two codebases — painful) vs **kappa** (one stream + replay — preferred).
  **Don't stream what a cron job can compute.**
- Tooling: **Flink** (powerful, event-time, exactly-once), **Kafka Streams** (library), **Spark Structured
  Streaming** (micro-batch), Dataflow/Beam.

### Quick card

```
stream = compute over UNBOUNDED events, real-time, stateful. harder than batch (input never ends).
WINDOWS bound infinity: tumbling (fixed, "per minute") · sliding (overlapping, moving avg) · session (gap-based, user activity).
EVENT TIME (when it happened) > processing time (when seen). default event time for correctness; but must handle OUT-OF-ORDER + LATE events.
WATERMARK = "all events ≤ T arrived" → emit window. trade COMPLETENESS vs LATENCY (wait more=accurate/slow, less=fast/miss late). late → drop / side-output / update.
STATEFUL (counts/joins): fault tolerance via CHECKPOINT (snapshot state + offsets; recover = restore + REPLAY log).
EXACTLY-ONCE = atomic checkpoint(state+offset) + transactional/idempotent sink → no double-count. WITHIN framework only; external sinks need idempotency/outbox (Ch30).
stream (real-time) vs BATCH (reports/ETL/training). LAMBDA (2 codebases, drift) vs KAPPA (1 stream + replay — prefer). don't stream a cron job.
tools: Flink (powerful) · Kafka Streams (library) · Spark Structured Streaming · Dataflow/Beam.
```

## 9. Further reading

- Tyler Akidau et al., *"The Dataflow Model"* (VLDB 2015) and the *"Streaming 101 / 102"* articles — the
  definitive treatment of event time, windows, and watermarks. Read Streaming 101/102.
- *Streaming Systems* (Akidau, Chernyak, Lax) — the book-length version; the best resource on these concepts.
- Jay Kreps, *"Questioning the Lambda Architecture"* — the kappa argument.
- Apache Flink documentation — event time, watermarks, state, checkpointing, exactly-once; and Kafka Streams
  docs for the library approach.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 11 (stream processing, time, joins).
- Next: [Ch 41 — Batch Processing & Data Pipelines](ch41-batch-and-pipelines.md), the other half — processing
  bounded data at scale.

---
_Part: VIII - Asynchronous & Event-Driven Systems | Prev: [Ch 39 — Event-Driven Architecture, Event Sourcing & CQRS](ch39-eda-event-sourcing-cqrs.md) | Next: [Ch 41 — Batch Processing & Data Pipelines](ch41-batch-and-pipelines.md) | [Index](../../README.md)_
