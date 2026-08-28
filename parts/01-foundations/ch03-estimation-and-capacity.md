---
type: chapter
chapter: 3
part: "I - Foundations & Mental Models"
title: "Back-of-the-Envelope Estimation & Capacity Planning"
slug: estimation-and-capacity
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-20
prerequisites: [discipline-of-system-design, requirements-and-slos]
---

# Chapter 3 - Back-of-the-Envelope Estimation & Capacity Planning

> **The one-line promise:** After this chapter you'll be able to estimate the QPS, storage,
> bandwidth, and server count of a system in under five minutes on a whiteboard — and use those
> numbers to decide whether a design needs one box or one thousand.

---

## 1. Why this matters

An interviewer asks you to design a URL shortener. A junior candidate immediately starts drawing
boxes: "We'll need a load balancer, microservices, Kafka, a cache…" A strong candidate first
asks: *how many URLs per day?* The answer — say 100 million new URLs/day, 100:1 read:write —
changes everything. It tells you writes are ~1,200/s (a single Postgres can do that), reads are
~120,000/s (now you need caching and read replicas), and that you'll store ~36 billion rows in
five years (now sharding is on the table). **The numbers design the system. The boxes are just
how you draw the consequences.**

This isn't only an interview skill. In real life, estimation is how you avoid both failure modes
from Chapter 1: it stops you from over-engineering ("we don't need Cassandra — that's 1,200
writes/s, a laptop does that") and from under-engineering ("a single box cannot serve 120k reads
per second; plan for it now, not during the outage"). Capacity planning is the same math
projected forward: how much hardware do I need to buy, and when will I run out?

The goal is **order-of-magnitude accuracy.** You are not computing a budget to the dollar; you're
deciding whether the answer is "1, 10, 100, or 10,000." Getting the *power of ten* right is 90%
of the value, and you can do it in your head.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Recall the **latency numbers** and **powers-of-two** that anchor all estimates.
- [ ] Convert **daily active users / actions** into **average and peak QPS**.
- [ ] Estimate **storage** (per-item size × volume × replication × retention) and **bandwidth**.
- [ ] Apply **Little's Law** to size thread pools, connections, and concurrency.
- [ ] Translate a workload into a **server/instance count** with a safety margin.
- [ ] Sanity-check any number against the rule: *if it sounds implausible, it probably is.*

## 3. Core concepts

- **QPS (queries/requests per second)** — the fundamental throughput unit. Always distinguish
  **average** QPS (total/86,400) from **peak** QPS (the spike you must actually provision for).
- **Read:write ratio** — how many reads per write. Most consumer systems are read-heavy
  (often 10:1 to 1000:1). It dictates where you spend effort (caching & replicas vs write path).
- **Working set** — the subset of data that's actively accessed (and thus worth caching). Usually
  far smaller than total data, per the **80/20 rule**.
- **Little's Law** — `L = λ × W`: the average number of items *in* a system equals arrival rate ×
  average time each spends inside. The single most useful formula for sizing concurrency.
- **Headroom / safety margin** — you never run at 100%. Provision for peak × a multiplier (often
  2–3×) to absorb spikes, failures, and growth.
- **Fan-out** — one incoming request triggering N downstream calls; multiplies internal QPS.

## 4. Deep dive

### 4.1 The numbers to memorize

You can't estimate without anchors. Memorize these (full table in
[Appendix A](../../appendices/a-numbers-to-know.md)).

**Latency (orders of magnitude, ~2020s hardware):**

| Operation | Time | Mnemonic |
|-----------|------|----------|
| L1 cache reference | ~1 ns | the floor |
| Main memory (RAM) reference | ~100 ns | 100× slower than L1 |
| SSD random read | ~16 µs | ~150× slower than RAM |
| Datacenter network round-trip | ~0.5 ms | memory is ~5000× faster |
| Read 1 MB sequentially from SSD | ~50 µs–1 ms | |
| HDD seek | ~10 ms | spinning rust is *slow* |
| Cross-continent round-trip (e.g. CA↔Netherlands) | ~150 ms | physics, not your code |

The single most important takeaway: **memory is ~5,000× faster than a network round-trip, and a
disk seek is ~20,000× slower than memory.** This is *why* caches and avoiding disk seeks dominate
performance work.

**Powers of two (for storage/data sizing):**

| Power | Approx | Name | Bytes |
|-------|--------|------|-------|
| 2^10 | ~1 thousand | KB (KiB) | 1,024 |
| 2^20 | ~1 million | MB (MiB) | ~1.05 M |
| 2^30 | ~1 billion | GB (GiB) | ~1.07 B |
| 2^40 | ~1 trillion | TB (TiB) | ~1.1 T |
| 2^50 | ~1 quadrillion | PB (PiB) | ~1.13 P |

**Time, for QPS math:** 1 day ≈ **86,400 s ≈ 10^5 s** (rounding 86,400 → 100,000 makes mental
math trivial and is accurate enough). 1 month ≈ 2.5M s. 1 year ≈ 31.5M s ≈ 3×10^7 s.

**ASCII sizing crib:** a typical char/ASCII byte = 1 B; a UUID = 16 B; a timestamp = ~8 B; a
short tweet ≈ 100–300 B; a metadata row ≈ 100 B–1 KB; a compressed photo ≈ 200 KB–2 MB; a minute
of 1080p video ≈ tens of MB.

### 4.2 From users to QPS (the core recipe)

```
1. Daily actions      = DAU × actions per user per day
2. Average QPS        = daily actions / 86,400   (≈ / 10^5)
3. Peak QPS           = average QPS × peak factor (commonly 2×–10×)
4. Internal QPS       = peak QPS × fan-out (downstream calls per request)
5. Split by type      = apply the read:write ratio
```

**Worked example — a Twitter-like feed read path:**

- Assume 300M DAU, each opens the app and loads their timeline ~20×/day.
- Daily timeline reads = 300M × 20 = **6 billion/day**.
- Average QPS = 6×10^9 / 10^5 = **60,000 req/s** average.
- Peak factor ~2× (people cluster around mornings/evenings) → **~120,000 req/s peak**.
- If each timeline render fans out to, say, 5 internal service calls → **~600,000 internal req/s**.

Already this tells you: a single server is laughably insufficient; you need horizontal scaling,
aggressive caching of timelines, and a fan-out strategy (this is exactly the problem the
[Twitter/X case study](../../case-studies/twitter-x.md) is built around).

> **Peak factor heuristics:** a global consumer app with a flat-ish daily curve ≈ 2×. A
> regional/business app concentrated in working hours ≈ 3–5×. An event-driven spike (ticket
> on-sale, flash sale, breaking news) ≈ 10–100×. Provision for *your* peak, not the average.

### 4.3 Storage estimation

```
Storage = (item size) × (number of items) × (replication factor) × (overhead)
          then projected over the retention period / growth horizon
```

**Worked example — storing the tweets themselves:**

- Assume 300M DAU write 200M tweets/day (not everyone posts).
- Per tweet: ~300 B text + ~200 B metadata (id, user, timestamps, counts) ≈ **0.5 KB**.
- Daily = 200M × 0.5 KB = **100 GB/day** of raw tweet data.
- Per year = 100 GB × 365 ≈ **36.5 TB/year**.
- Replication ×3 (for durability/availability) → **~110 TB/year**.
- Add indexes, but ignore media (media dwarfs this and goes to object storage + CDN, see
  [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)). Over 5 years: **~0.5 PB** just for text.

The lesson: text is cheap; **media is the real storage cost** and belongs in blob storage, not
your database. Always separate "metadata in a DB" from "blobs in object storage."

### 4.4 Bandwidth estimation

```
Bandwidth (egress) = response size × QPS
```

If each timeline response is ~50 KB and you serve 120,000 req/s at peak:
`50 KB × 120,000 = 6 GB/s = 48 Gbps` of egress. That number tells you a CDN and compression
aren't optional — and that egress will be a major line on the cloud bill (cloud providers charge
heavily for egress). For media-heavy systems (YouTube), bandwidth, not compute or storage, is the
dominant cost — which is why they push everything to CDNs and build their own
([YouTube case study](../../case-studies/youtube.md)).

### 4.5 Little's Law — sizing concurrency

`L = λ × W` where **L** = items in system, **λ** = arrival rate (req/s), **W** = time in system (s).

This is how you size thread pools, connection pools, and worker counts without guessing.

**Worked example — how many concurrent threads/connections do I need?**
- Arrival rate λ = 10,000 req/s.
- Each request holds a worker for W = 20 ms = 0.02 s (mostly waiting on the DB).
- Concurrent in-flight requests `L = 10,000 × 0.02 = 200`.

So you need ~200 workers/connections *in flight* to keep up — plus headroom. If your thread pool
is 50, you'll queue and latency will explode; if it's 5,000, you're wasting memory and risking
the DB connection cliff ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
Little's Law also explains why **reducing W (latency) reduces required concurrency**: make
requests faster and you need fewer resources to handle the same load. Latency and capacity are
linked.

### 4.6 From workload to server count

```
Servers needed = Peak QPS / (QPS one server handles) × safety factor
```

If one app instance comfortably serves ~2,000 req/s and peak is 120,000 req/s:
`120,000 / 2,000 = 60 instances`, ×~1.5 for headroom and failure tolerance ≈ **~90 instances**.
Then ask: across how many AZs? (So one AZ failing doesn't drop you below capacity — if you run in
3 AZs, each must hold ~⅓ *plus* enough to absorb one AZ's share when it dies, i.e. provision for
N-1.) Capacity planning is QPS math plus failure math.

### 4.7 A repeatable estimation checklist

1. **Clarify scale inputs:** DAU/MAU, actions per user, read:write ratio, item sizes, retention.
2. **Compute average QPS**, then **peak QPS** (apply a peak factor).
3. **Apply fan-out** to get internal QPS.
4. **Storage:** item size × volume × replication × retention.
5. **Bandwidth:** response size × QPS (don't forget media → CDN).
6. **Concurrency:** Little's Law for pools/threads.
7. **Servers:** peak QPS / per-server capacity × headroom, then × redundancy for N-1.
8. **Sanity check:** does any number sound absurd? Recompute. Round aggressively throughout.

## 5. The Scale Ladder 🪜

How estimation/capacity practice changes as you grow.

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Estimation tells you you *don't* need to scale — one box + managed DB is plenty. Mostly used to avoid over-building. | A growth spike you didn't project; you discover the single box's ceiling the hard way. |
| 🟡 **Growth** | 100s–1,000s req/s | Estimate to find the *first* bottleneck (usually DB reads). Size a cache and read replicas with real numbers. Track actual QPS vs estimate. | Peak factor surprises (a launch, a viral moment) overrun provisioned capacity; storage growth outpaces a single DB. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Capacity planning becomes continuous: forecast growth, provision for N-1 AZ failure, autoscale on real metrics, budget egress/storage cost explicitly. | Fan-out amplifies internal QPS unexpectedly; cross-region bandwidth and cost dominate; estimates must be per-region. |
| 🔴 **Hyperscale** | global, millions QPS | Capacity is modeled per service/region with demand forecasting; provisioning is automated; a 1% efficiency gain is worth a team's salary. Estimation feeds cost models directly. | The limits are economic and physical — power, datacenter space, egress cost, and the speed of light. |

## 6. Trade-offs & decision guide

- **Precision vs speed.** Round hard. Aiming for two significant figures wastes time and adds no
  decision value; you're choosing a power of ten. `86,400 → 100,000` is fine.
- **Provision for peak vs pay for idle.** Provisioning for peak wastes money at the trough;
  autoscaling reclaims it but adds latency (spin-up time) and complexity. Bursty workloads favor
  autoscaling/serverless; steady ones favor reserved capacity.
- **Headroom vs cost.** More safety margin = fewer 2 a.m. pages but a bigger bill. Match margin to
  the cost of running out (checkout path: generous; nightly report: thin).
- **Estimate vs measure.** Estimates plan the system; once it's running, *measured* numbers beat
  any estimate. Use estimation to design, then replace assumptions with telemetry
  ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)).

**Decision guide:** if peak QPS fits comfortably on one (replicated) box and data fits on one
disk for the foreseeable horizon — *don't shard, don't add a queue, don't add a cache cluster.*
Estimation's first job is to give you permission to keep it simple.

## 7. Failure modes & war stories

- **Designing for the average, dying at the peak.** A retailer provisioned for average traffic
  and fell over on Black Friday at ~30× normal load. Average QPS is for capacity *cost*; **peak
  QPS is for capacity *planning*.** Always size for the spike you can foresee.
- **Forgetting fan-out.** "We get 10k req/s" — but each request made 30 internal microservice
  calls, so the internal services saw 300k req/s and the database saw the brunt. Fan-out turns a
  modest front-door number into an internal flood; always multiply it through.
- **Ignoring the read:write ratio.** A team built a beautiful write-optimized pipeline for a
  1000:1 read-heavy product. They optimized the 0.1% and left the 99.9% (reads) to melt the
  primary DB. Know which side of the ratio your effort belongs on.
- **The connection-pool cliff (Little's Law ignored).** A service set its DB pool to a "round"
  100 while `λ×W` demanded ~300; requests queued, timeouts cascaded, retries amplified the load,
  and it spiraled into a full outage. Sizing concurrency by gut instead of `L = λ×W` is a classic
  self-inflicted outage ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Media in the database.** Storing images as BLOBs in Postgres because it was "simpler,"
  then watching the DB hit terabytes, backups take a day, and replication fall behind. Estimation
  (media = 1000× the text) would have screamed "object storage + CDN" on day one.

## 8. Summary & cheat sheet

- Estimation targets **order-of-magnitude** accuracy — get the *power of ten* right, round hard.
- Anchor on memorized numbers: **memory ≈ 5000× faster than a network hop; disk seek ≈ 10 ms;
  1 day ≈ 10^5 s.**
- **QPS recipe:** daily actions → ÷10^5 = avg QPS → × peak factor → × fan-out → split by R:W.
- **Storage** = size × count × replication × retention. **Media → object storage + CDN, never
  the DB.**
- **Bandwidth** = response size × QPS; egress is a major cost and a CDN trigger.
- **Little's Law** `L = λ × W` sizes pools/threads; faster requests need less concurrency.
- **Servers** = peak QPS / per-server capacity × headroom, then × redundancy for N-1.
- The first job of estimation is often to give you **permission to keep it simple.**

### Pocket card

```
1 day ≈ 10^5 s        peak = avg × (2–10×)        internal = front-door × fan-out
avg QPS = daily / 10^5     Little: L = λ·W      servers = peakQPS / perServer × margin
Storage = size·count·replicas·retention          Bandwidth = respSize · QPS
Memory ≈ 5000× a network round-trip. Disk seek ≈ 10 ms. Media ≫ text → CDN/object store.
```

## 9. Further reading

- Jeff Dean, *"Numbers Everyone Should Know"* (Google) — the original latency-numbers list.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 1 frames throughput/latency rigorously.
- Neil Gunther, *Guerrilla Capacity Planning* — practical, math-light capacity modeling.
- "Latency Numbers Every Programmer Should Know" (interactive, by year) — see how the numbers
  shift with hardware generations.
- [Appendix A](../../appendices/a-numbers-to-know.md) — this book's consolidated cheat sheets;
  [Appendix C](../../appendices/c-performance-and-cost.md) — turning these numbers into dollars.

---
_Part: I - Foundations & Mental Models | Prev: [Ch 2 — Requirements & SLI/SLO/SLA](ch02-requirements-and-slos.md) | Next: [Ch 4 — The Life of a Request](ch04-life-of-a-request.md) | [Index](../../README.md)_
