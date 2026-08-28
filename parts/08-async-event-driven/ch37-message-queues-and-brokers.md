---
type: chapter
chapter: 37
part: "VIII - Asynchronous & Event-Driven Systems"
title: "Message Queues & Brokers"
slug: message-queues-and-brokers
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [idempotency-retries-breakers, cdc-and-outbox]
---

# Chapter 37 - Message Queues & Brokers

> **The one-line promise:** After this chapter you'll know why putting a queue between two services is
> one of the highest-leverage moves in backend design, the delivery guarantees you actually get
> (at-least-once, not exactly-once), the difference between a **queue** and a **log**, and how to avoid
> the classic traps — lost messages, poison messages, and the dead-letter queue you forgot to monitor.

---

## 1. Why this matters

Everything so far has mostly been **synchronous**: a request comes in, you do the work, you respond. That
model has a brittle failure mode — if any downstream step is slow or down, the whole request is slow or
fails, and load spikes hit your services directly. The classic example: a user signs up, and your handler
synchronously sends a welcome email, generates a thumbnail, updates analytics, and provisions an account
— so signup takes 4 seconds, and if the email service is down, **signup fails** for a reason that has
nothing to do with signing up. Worse, a traffic spike of 10,000 signups/second hits every one of those
downstream services at full force simultaneously.

A **message queue** breaks this coupling. The signup handler does the essential work (create the user),
drops a message on a queue ("UserCreated"), and responds in milliseconds. Consumers process the email,
thumbnail, and analytics **asynchronously, at their own pace**. Now signup is fast and resilient (email
being down doesn't break signup), the spike is **absorbed** by the queue (10,000 messages buffer up and
drain at a sustainable rate instead of crushing the consumers), and you've **decoupled** producer from
consumer in time, scale, and failure. This — decoupling, buffering, and resilience — is why asynchronous
messaging is fundamental infrastructure, and it's the foundation the rest of Part VIII builds on (Kafka,
event-driven architecture, stream processing). But async isn't free: it trades immediate consistency for
eventual ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)), and "the message will be
delivered" hides genuinely hard guarantees (you get *at-least-once*, not *exactly-once*) that this chapter
makes precise.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain the three wins of async messaging: **decoupling, buffering (load leveling), and resilience**.
- [ ] Distinguish **point-to-point queues** from **publish-subscribe**, and **queue** from **log**.
- [ ] Reason about **delivery semantics**: at-most-once, at-least-once, exactly-once (and why true exactly-once is a myth).
- [ ] Explain **acknowledgements, redelivery, visibility timeouts**, and why consumers must be **idempotent**.
- [ ] Handle **poison messages** with **dead-letter queues (DLQs)** and retries.
- [ ] Choose among **RabbitMQ, SQS, Kafka, Pulsar** for a given need.

## 3. Core concepts

- **Message broker** — middleware that accepts messages from **producers** and delivers them to
  **consumers**, decoupling the two (RabbitMQ, SQS, Kafka, Pulsar, NATS).
- **Queue (point-to-point)** — messages go to a queue; **each message is consumed by exactly one**
  consumer (competing consumers share the load). Message typically deleted after ack.
- **Publish-subscribe (pub/sub / topic)** — a message is delivered to **all** interested subscribers
  (fan-out); one event, many consumers.
- **Log** — an **append-only, ordered, retained** sequence of messages that consumers read by **offset**;
  messages aren't deleted on read (Kafka-style, [Ch 38](ch38-the-log-kafka.md)).
- **Acknowledgement (ack)** — a consumer's signal that it processed a message; until acked, the broker may
  redeliver.
- **Visibility timeout** — (SQS-style) after a consumer picks up a message, it's hidden from others for a
  window; if not acked in time, it reappears for redelivery.
- **Delivery semantics** — **at-most-once** (may lose), **at-least-once** (may duplicate), **exactly-once**
  (the holy grail, only achievable as exactly-once *effect* via idempotency).
- **Dead-letter queue (DLQ)** — where messages that repeatedly fail processing are routed, so one bad
  message doesn't block the queue forever.
- **Backpressure** — signaling/limiting when consumers can't keep up
  ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)).

## 4. Deep dive

### 4.1 The three wins: decoupling, buffering, resilience

```mermaid
flowchart LR
    P["Producer<br/>(signup handler)"] -->|drop message, return fast| Q[(Queue / Broker)]
    Q --> C1["Consumer: email"]
    Q --> C2["Consumer: thumbnail"]
    Q --> C3["Consumer: analytics"]
```

1. **Decoupling (in time, scale, failure).** The producer doesn't know or wait for consumers. Email being
   down doesn't fail signup; the consumer can be redeployed/scaled independently; producer and consumer
   evolve separately. This is the same loose-coupling that makes systems maintainable
   ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)), applied across services.
2. **Buffering / load leveling.** A spike of 10,000 messages/sec is *absorbed* by the queue and drained at
   the consumers' sustainable rate. The queue is a shock absorber that converts a traffic spike into a
   *backlog* (latency) instead of an *outage* (dropped work) — protecting downstreams from being
   overwhelmed ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)).
3. **Resilience.** If a consumer crashes, unacked messages are redelivered when it recovers — no work is
   lost. The queue **durably holds** in-flight work across failures.

The cost (always state it): **eventual consistency** — the email isn't sent the instant of signup, it's
sent *soon* ([Ch 32](../07-distributed-theory/ch32-cap-pacelc-consistency.md)); added operational
complexity (another system); and harder debugging (the flow is now spread across async hops). Use a queue
when the work is **deferrable** (doesn't need to block the response) — which is most side-effects.

### 4.2 Queue vs pub/sub vs log

Three delivery topologies, often confused:

```
POINT-TO-POINT QUEUE          PUB/SUB (topic)              LOG (append-only)
producer → [queue] → ONE      producer → [topic] → ALL     producer → [log] → consumers read
of N competing consumers       subscribers (fan-out)        by OFFSET; messages RETAINED, replayable
(load sharing; msg removed)    (one event, many handlers)   (Kafka — Ch 38)
```

- **Point-to-point queue:** each message handled by **one** consumer; add consumers to **share load**
  (competing consumers). For *work distribution* — tasks, jobs. (RabbitMQ queues, SQS.)
- **Publish-subscribe:** each message delivered to **every** subscriber. For *event broadcast* — "order
  placed" → email + inventory + analytics each get it. (RabbitMQ exchanges, SNS, Kafka consumer groups.)
- **Log:** an **append-only, retained, ordered** sequence; consumers track their own **offset** and can
  **replay** from any point; messages aren't deleted on consumption. Combines pub/sub fan-out with
  durability + replay. (Kafka, Pulsar — [Ch 38](ch38-the-log-kafka.md).)

The **queue-vs-log distinction is the most important** to internalize: a traditional queue *deletes*
messages after they're consumed (transient, work-distribution); a log *retains* them (a durable record you
can replay, reprocess, and have many independent consumers read at different positions). Logs power event
sourcing, stream processing, and CDC ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md),
[Ch 39](ch39-eda-event-sourcing-cqrs.md)) precisely because they keep the data.

### 4.3 Delivery semantics — and why exactly-once is a myth

The crux of messaging correctness. When a message is sent and processed across an unreliable network with
crashes, what's guaranteed?

- **At-most-once:** deliver and forget; if it's lost, it's lost. **May lose messages**, never duplicates.
  Fine only for data you can drop (some metrics). Rarely what you want.
- **At-least-once:** keep redelivering until the consumer **acks**; if the ack is lost or the consumer
  crashes mid-process, the message is **redelivered** → **may be processed more than once** (duplicates),
  never lost. **The standard, practical guarantee.**
- **Exactly-once:** each message processed once and only once. The *holy grail* — and, in the strict sense
  of "the side effect happens exactly once across crashes," **impossible** to guarantee end-to-end, because
  you can't atomically "process the message AND ack it" across two systems (the two-generals/dual-write
  problem again, [Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).

The resolution the industry settled on: **at-least-once delivery + idempotent consumers = exactly-once
*effect*.** You accept that a message might arrive twice, and you make processing it twice **harmless**
(dedup on a message ID, upsert instead of insert, natural idempotency —
[Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)). The result is *as if* each message were
processed once. When a system advertises "exactly-once" (Kafka does, within its bounds), it means
exactly-once *processing within the framework* via transactional offsets + idempotent producers — still
relying on idempotency at the edges. **Design every consumer to be idempotent; never assume a message
arrives exactly once.**

### 4.4 Acks, redelivery, and visibility

The mechanics that make at-least-once work:

```mermaid
sequenceDiagram
    participant Q as Broker
    participant C as Consumer
    Q->>C: deliver message (now "in-flight" / invisible to others)
    Note over C: process...
    alt success
      C->>Q: ACK → message removed
    else crash / no ack within timeout
      Note over Q: visibility timeout expires → message REDELIVERED (to any consumer)
    end
```

- A consumer **acks only after successfully processing** (not on receipt) — so a crash mid-processing means
  no ack, and the message is redelivered (at-least-once). Acking on *receipt* turns it into at-most-once
  (you'll lose messages that crash mid-process).
- **Visibility timeout** (SQS) / **unacked redelivery** (RabbitMQ): while a consumer holds a message it's
  hidden from others; if not acked in time, it reappears. Set the timeout > your processing time, or you'll
  get spurious redeliveries (and duplicate work).
- **Ordering:** most queues don't guarantee global order (parallel consumers process out of order); ordered
  delivery requires a single consumer per ordering key or partition-keyed logs
  ([Ch 38](ch38-the-log-kafka.md)). Don't assume order unless the broker guarantees it.

### 4.5 Poison messages and dead-letter queues

What if a message **can never be processed** — it's malformed, references a deleted entity, or hits a bug?
With at-least-once, the broker redelivers it forever, and it can **block the queue** (head-of-line
blocking) or burn resources in an infinite retry loop. The solution is a **dead-letter queue (DLQ)**:
after N failed attempts, route the message to a separate DLQ instead of redelivering endlessly.

- The main queue keeps flowing (the poison message is set aside).
- The DLQ is **inspected and alerted on** — it's where you find bugs, bad data, and downstream outages.
- ⚠️ **The classic mistake: an unmonitored DLQ.** Teams set up a DLQ and never look at it; messages
  silently pile up there (lost work) for weeks. **A DLQ with no alerting is a black hole** — monitor its
  depth ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)) and have a replay path.
- Pair DLQs with **retry with backoff** ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md))
  for *transient* failures (retry a few times → then DLQ), distinguishing "temporarily down" (retry) from
  "permanently broken" (DLQ).

### 4.6 Choosing a broker

| Broker | Model | Strengths | Best for |
|--------|-------|-----------|----------|
| **RabbitMQ** | queue + pub/sub (AMQP) | flexible routing, mature, low latency, per-message ack | task queues, complex routing, request/work distribution |
| **AWS SQS / SNS** | queue (SQS) + pub/sub (SNS) | fully managed, simple, scalable, DLQ built in | cloud-native decoupling with zero ops; SQS+SNS fan-out |
| **Apache Kafka** | **log** (retained, partitioned) | huge throughput, replay, ordered per-partition, stream processing | event streaming, event sourcing, CDC, high-volume pipelines ([Ch 38](ch38-the-log-kafka.md)) |
| **Apache Pulsar** | log + queue (unified) | log *and* queue semantics, multi-tenancy, tiered storage | teams wanting both models; geo-replication |
| **NATS / Redis Streams** | lightweight pub/sub / stream | very low latency, simple | lightweight messaging, in-app eventing |

**Rule of thumb:** need a **task/work queue** (process each job once, maybe complex routing)? → **RabbitMQ
or SQS**. Need an **event stream/log** (retain, replay, many consumers, high throughput, ordering)? →
**Kafka or Pulsar**. Want **zero ops**? → managed (SQS/SNS, MSK, Confluent). Don't reach for Kafka's
complexity if a simple SQS queue does the job ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Often no broker — do work inline, or a simple DB-backed job table / Redis list for the few deferrable tasks. Don't over-engineer. | A slow side-effect (email, image processing) makes requests slow; a spike overwhelms a downstream. |
| 🟡 **Growth** | 100s–1,000s req/s | Introduce a managed queue (**SQS/RabbitMQ**) to move side-effects async: decouple signup from email/thumbnails. **Idempotent consumers**, a **DLQ with alerting**, retries with backoff. | Ordering needs; many consumers of the same event; replay/reprocessing; throughput beyond a simple queue. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Event-driven core: a **log (Kafka)** for high-volume events with replay + many consumers + per-partition ordering; pub/sub fan-out; outbox-driven publishing ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)); backpressure/consumer autoscaling. | Exactly-once-effect at scale; consumer lag; partition/ordering design; broker as tier-0 infra. |
| 🔴 **Hyperscale** | global, millions QPS | Kafka/Pulsar as the central **nervous system**; thousands of topics, stream processing ([Ch 40](ch40-stream-processing.md)), tiered storage, geo-replication; messaging underpins the whole architecture. | Global ordering/replication, consumer-lag at scale, schema governance, cost of retention. |

## 6. Trade-offs & decision guide

- **Sync vs async.** Sync = simple, immediately consistent, but couples latency/failure across services and
  exposes downstreams to spikes. Async = decoupled, buffered, resilient, but eventually consistent and
  operationally more complex. **Make deferrable side-effects async; keep the essential, must-be-immediate
  work sync.**
- **Queue vs log.** Queue = transient, work-distribution, message deleted after consume (simple, no
  replay). Log = retained, replayable, many independent consumers, ordered per partition (powerful, more
  complex). Choose log when you need replay/multiple consumers/ordering/event-sourcing; queue for simple
  task distribution.
- **Delivery semantics.** At-most-once (may lose — only for droppable data); **at-least-once + idempotency**
  (the practical standard → exactly-once *effect*); "exactly-once" is framework-bounded, not magic. **Always
  build idempotent consumers.**
- **Ack on receipt vs after processing.** Ack-after-processing = at-least-once (safe, may duplicate);
  ack-on-receipt = at-most-once (fast, may lose). Default to ack-after-processing for anything that matters.
- **Broker choice: simple vs powerful.** A managed queue (SQS) is operationally trivial; Kafka is powerful
  but heavy. Don't adopt Kafka's complexity for a simple task queue; don't force a simple queue to do event
  streaming.

**Decision guide:**
1. Is the work **deferrable** (doesn't need to block the response)? → **put it on a queue.**
2. Process each job **once** with simple distribution? → **point-to-point queue (SQS/RabbitMQ).** One event,
   **many** handlers? → **pub/sub.** Need **replay / retention / ordering / many consumers**? → **log
   (Kafka)**.
3. **Always:** ack **after** processing, make consumers **idempotent**, add a **DLQ with alerting** +
   retries-with-backoff.
4. Publishing events from a DB write reliably? → **outbox/CDC**, not a dual-write
   ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)).
5. Zero ops? → managed. Heavy event streaming? → Kafka/Pulsar; otherwise a simple queue.

## 7. Failure modes & war stories

- **Synchronous side-effects broke the main flow.** Signup synchronously called a flaky email service; when
  email was slow/down, **signups failed** and latency spiked — a side-effect taking down the core feature.
  Moving email to a queue made signup fast and immune to email outages. The canonical reason to go async.
- **The spike that crushed a downstream.** A burst of events hit a downstream service synchronously at full
  rate and knocked it over (no buffer). A queue in front absorbed the spike and drained it at a sustainable
  rate (load leveling) — turning an outage into a harmless backlog.
- **Non-idempotent consumer double-charged.** A payment consumer wasn't idempotent; an at-least-once
  redelivery (ack lost after processing) charged the customer **twice**. Dedup on the payment/message ID
  fixed it — at-least-once *requires* idempotency ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Acked on receipt → lost messages.** A consumer acked messages immediately, then crashed mid-processing;
  those messages were **gone** (at-most-once by accident). Moving the ack to *after* successful processing
  made it at-least-once and stopped the silent data loss.
- **The unmonitored DLQ black hole.** Failing messages were routed to a DLQ nobody watched; weeks later they
  discovered tens of thousands of unprocessed orders/events silently sitting there. A DLQ **must** be
  alerted on (depth > 0) and have a replay path — otherwise it's just a place work goes to die.
- **Poison message blocked the queue.** A malformed message failed forever and, without a DLQ, was
  redelivered infinitely, blocking the queue (head-of-line) and starving all other messages. A retry-limit
  → DLQ kept the queue flowing.
- **Kafka for a to-do list.** A team adopted Kafka (partitions, consumer groups, ZooKeeper/KRaft ops) for a
  low-volume task queue a simple SQS would have handled; they drowned in operational complexity for no
  benefit. Match the broker to the need.

## 8. Summary & cheat sheet

- A **message queue/broker** decouples producer from consumer, giving three wins: **decoupling** (failure/
  latency/scale isolation), **buffering/load-leveling** (absorb spikes as backlog, not outage), and
  **resilience** (durable in-flight work, redelivery on crash). Cost: **eventual consistency** + ops
  complexity. **Make deferrable side-effects async.**
- **Topologies:** **point-to-point queue** (one consumer per message, work distribution) · **pub/sub** (all
  subscribers, event broadcast) · **log** (retained, replayable, ordered per partition, many consumers —
  Kafka). **Queue deletes on consume; log retains** — the key distinction.
- **Delivery semantics:** at-most-once (may lose), **at-least-once (may duplicate — the standard)**,
  exactly-once (impossible end-to-end; achieved as **exactly-once *effect* = at-least-once + idempotent
  consumers**). **Always build idempotent consumers; never assume exactly-once.**
- **Mechanics:** **ack after processing** (not on receipt) → at-least-once; set **visibility timeout** >
  processing time; don't assume ordering unless guaranteed.
- **Poison messages** → **dead-letter queue (with alerting!) + retry-with-backoff**; an unmonitored DLQ is
  a black hole.
- **Choose the broker to the need:** **SQS/RabbitMQ** for task/work queues; **Kafka/Pulsar** for event
  streaming/logs (replay, ordering, many consumers, high throughput); managed for zero ops. Don't over-reach
  for Kafka if a simple queue suffices.

### Quick card

```
why async: DECOUPLE (failure/latency/scale isolation) + BUFFER (spike→backlog not outage) + RESILIENCE (durable, redeliver on crash). cost = eventual consistency.
topologies: QUEUE (1 consumer/msg, work share, deleted on ack) · PUB/SUB (all subscribers) · LOG (retained, replayable, ordered/partition — Kafka). queue DELETES, log RETAINS.
delivery: at-most-once (lose) · AT-LEAST-ONCE (duplicate — standard) · exactly-once = MYTH end-to-end → at-least-once + IDEMPOTENT consumers = exactly-once EFFECT.
mechanics: ACK AFTER processing (not on receipt) · visibility timeout > processing time · no ordering unless guaranteed.
poison message → DLQ (with ALERTING!) + retry-with-backoff. unmonitored DLQ = black hole.
broker: SQS/RabbitMQ = task queue · Kafka/Pulsar = event log/stream. publish from DB write → OUTBOX/CDC not dual-write (Ch30).
```

## 9. Further reading

- Hohpe & Woolf, *Enterprise Integration Patterns* — the canonical catalog of messaging patterns (DLQ,
  competing consumers, pub/sub, idempotent receiver).
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 11 ("Stream Processing") on messaging,
  logs-vs-queues, and delivery semantics.
- RabbitMQ, AWS SQS/SNS, and Kafka documentation — acks, visibility timeouts, DLQs, and consumer groups in
  practice.
- "You Cannot Have Exactly-Once Delivery" (Tyler Treat) — the clear argument for at-least-once + idempotency.
- Next: [Ch 38 — The Log: Apache Kafka Deep Dive](ch38-the-log-kafka.md), the retained, partitioned log that
  powers modern event streaming.

---
_Part: VIII - Asynchronous & Event-Driven Systems | Prev: [Ch 36 — Quorums, Anti-Entropy & CRDTs](../07-distributed-theory/ch36-quorums-and-crdts.md) | Next: [Ch 38 — The Log: Apache Kafka Deep Dive](ch38-the-log-kafka.md) | [Index](../../README.md)_
