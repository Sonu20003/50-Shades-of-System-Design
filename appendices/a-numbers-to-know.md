---
type: appendix
appendix: "A"
title: "Numbers Every Backend Engineer Should Know"
slug: a-numbers-to-know
status: done
last_updated: 2026-06-21
---

# Appendix A - Numbers Every Backend Engineer Should Know

> A one-stop reference for the constants, ratios, and cheat sheets the rest of the book leans on.
> Used heavily by [Ch 3 — Estimation](../parts/01-foundations/ch03-estimation-and-capacity.md) and
> [Ch 4 — Life of a Request](../parts/01-foundations/ch04-life-of-a-request.md). **Memorize the
> bold rows;** look up the rest.

> ⚠️ All figures are **order-of-magnitude** anchors for back-of-the-envelope reasoning on ~2020s
> commodity/cloud hardware. Real numbers vary by generation, vendor, and workload. The *ratios*
> between rows are stabler than the absolute values and are what matter for design.

---

## A.1 Latency numbers ("Jeff Dean numbers")

The single most important table in system design. Internalize the **ratios**.

| Operation | Latency | In human terms (×10⁹) |
|-----------|--------:|----------------------|
| **L1 cache reference** | **~1 ns** | 1 second |
| Branch mispredict | ~3 ns | 3 s |
| **L2 cache reference** | **~4 ns** | 4 s |
| Mutex lock/unlock | ~17 ns | 17 s |
| **Main memory (RAM) reference** | **~100 ns** | ~1.5 min |
| Compress 1 KB (fast algo) | ~2 µs | ~33 min |
| **Read 1 MB sequentially from RAM** | **~3–10 µs** | ~1–3 h |
| **SSD random read** | **~16 µs** | ~4.5 h |
| Read 1 MB sequentially from SSD | ~50–200 µs | ~14 h–2 days |
| **Round-trip within a datacenter** | **~0.5 ms** | ~6 days |
| Read 1 MB sequentially from disk (HDD) | ~2–5 ms | ~1 month |
| **HDD seek** | **~10 ms** | ~4 months |
| **Round-trip CA ↔ Netherlands** | **~150 ms** | ~5 years |

**The three ratios to never forget:**
- **RAM is ~100× faster than an SSD random read**, and an SSD is ~1000× faster than an HDD seek.
- **A datacenter round-trip (~0.5 ms) is ~5,000× slower than a RAM reference (~100 ns).**
- **A cross-continent round-trip (~150 ms) is ~300× slower than an in-datacenter one.** → put data
  near users.

> **Design corollary:** the entire hierarchy of caching, indexing, and CDNs exists to climb this
> table toward the top. Every "10× faster" win is really "moved the data up one row."

## A.2 Throughput / bandwidth anchors

| Thing | Rough number |
|-------|-------------|
| Modern NIC | 10–100 Gbps (≈ 1.25–12.5 GB/s) |
| RAM bandwidth | ~10–50 GB/s |
| NVMe SSD sequential | ~1–7 GB/s |
| NVMe SSD random IOPS | ~10⁵–10⁶ IOPS |
| HDD | ~100–200 MB/s, ~100–200 IOPS |
| Single Redis instance | ~10⁵ ops/s (often more for simple GET/SET) |
| Single well-tuned Postgres/MySQL primary | ~10³–10⁴ writes/s, ~10⁴–10⁵ reads/s (workload-dependent) |
| Single app server (typical web handler) | ~10²–10⁴ req/s (depends entirely on work per request) |
| Kafka broker | ~10⁵–10⁶ messages/s per broker (small messages) |

These are deliberately wide ranges — use them to answer "is one box enough?" not to size a cluster
precisely.

## A.3 Time, for QPS math

| Period | Seconds | Round number |
|--------|--------:|--------------|
| 1 second | 1 | |
| 1 minute | 60 | |
| 1 hour | 3,600 | |
| **1 day** | **86,400** | **≈ 10⁵** |
| 1 week | 604,800 | ≈ 6×10⁵ |
| 1 month | ~2,592,000 | ≈ 2.5×10⁶ |
| 1 year | ~31,536,000 | ≈ 3×10⁷ (≈ π×10⁷ — a real mnemonic) |

> **Mental-math trick:** `avg QPS ≈ daily_events / 10⁵`. So 1M events/day ≈ 10 QPS; 1B/day ≈ 10,000
> QPS; 100M/day ≈ 1,150 QPS.

## A.4 Powers of two (storage & data sizing)

| Power | ≈ Value | Unit | Exact bytes |
|------:|---------|------|------------:|
| 2¹⁰ | ~1 thousand | KiB | 1,024 |
| 2²⁰ | ~1 million | MiB | 1,048,576 |
| 2³⁰ | ~1 billion | GiB | 1,073,741,824 |
| 2⁴⁰ | ~1 trillion | TiB | ~1.1 × 10¹² |
| 2⁵⁰ | ~1 quadrillion | PiB | ~1.13 × 10¹⁵ |
| 2⁶⁰ | ~1 quintillion | EiB | ~1.15 × 10¹⁸ |

> **KB vs KiB:** disk/marketing uses decimal (1 KB = 1,000 B); memory uses binary (1 KiB = 1,024 B).
> For estimation it's noise — but in [Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)
> and a real bill it can matter; be explicit.

## A.5 Typical object sizes (for storage estimates)

| Item | Rough size |
|------|-----------|
| Boolean / small int | 1–4 B |
| Timestamp | 8 B |
| UUID | 16 B |
| A "row" of metadata (id, fks, timestamps, counters) | ~100 B – 1 KB |
| A tweet/short post (text + metadata) | ~0.3 – 1 KB |
| A typical JSON API response | ~1 – 100 KB |
| A web page (HTML+CSS+JS, uncompressed) | ~1 – 5 MB |
| A compressed photo | ~200 KB – 5 MB |
| 1 minute of 1080p video (compressed) | ~30 – 100 MB |
| 1 hour of 1080p video | ~2 – 5 GB |

> **The 1000× rule:** media is ~1000× the size of its metadata. Metadata → database; blobs →
> object storage + CDN ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)). Never the
> other way around.

## A.6 Availability: nines → downtime

| Availability | Per year | Per month (30 d) | Per week | Per day |
|-------------|---------:|-----------------:|---------:|--------:|
| 90% ("one nine") | 36.5 days | 3 days | 16.8 h | 2.4 h |
| 99% ("two nines") | 3.65 days | 7.2 h | 1.68 h | 14.4 min |
| 99.9% ("three nines") | 8.77 h | 43.8 min | 10.1 min | 1.44 min |
| 99.95% | 4.38 h | 21.9 min | 5.04 min | 43.2 s |
| 99.99% ("four nines") | 52.6 min | 4.38 min | 1.01 min | 8.64 s |
| 99.999% ("five nines") | 5.26 min | 26.3 s | 6.05 s | 0.86 s |

**Combining availability ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)):**
- **Series** (all must work): `A = A₁ × A₂ × … × Aₙ` — risk multiplies *down*. Three 99.9% deps in
  the critical path ≈ 99.7%.
- **Parallel** (any one suffices / redundancy): `A = 1 − (1 − A₁)(1 − A₂)…` — redundancy multiplies
  *up*. Two 99% replicas ≈ 99.99%.

## A.7 Durability: the eleven nines

| Durability | Expected loss |
|-----------|---------------|
| 99.9% (3 nines) | lose ~1 in 1,000 objects/year |
| 99.999999999% (11 nines, e.g. S3-class) | lose ~1 object in ~10 million, once every ~10,000 years |

Durability (will my data survive?) ≠ availability (can I read it right now?). You can have one
without the other. Durability comes from **replication + erasure coding + checksums + geographic
spread** ([Ch 26](../parts/06-scaling-data/ch26-replication.md)).

## A.8 Percentiles & tail amplification

- Always quote a percentile, never just the mean ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)).
- **Tail amplification:** if one call beats p99 with probability 0.99, then `N` independent calls
  all beating it is `0.99^N`:

| Backend calls per request (N) | P(all ≤ p99) | P(≥1 is slow) |
|------------------------------:|-------------:|--------------:|
| 1 | 99% | 1% |
| 10 | ~90% | ~10% |
| 100 | ~37% | ~63% |
| 1000 | ~0.004% | ~99.996% |

> At fan-out scale, **the p99 path is the common path.** This is why hyperscalers optimize p99.9.

## A.9 Concurrency: Little's Law

```
L = λ × W
  L = average number of in-flight requests (→ size pools/threads to this, + headroom)
  λ = arrival rate (requests/second)
  W = average time each request spends in the system (seconds)
```

Examples:
- 10,000 req/s × 20 ms = **200 concurrent** → ~200 workers/connections needed (+ margin).
- 1,000 req/s × 200 ms = **200 concurrent** (slow requests need just as many).
- Halving W halves required concurrency → **latency and capacity are linked.**

## A.10 Estimation recipes (condensed)

```
avg QPS      = daily_events / 10⁵
peak QPS     = avg QPS × peak_factor         (flat global ~2×; business hours ~3–5×; spike 10–100×)
internal QPS = front-door QPS × fan-out
storage      = item_size × item_count × replication_factor × retention
bandwidth    = response_size × QPS           (media dominates → CDN)
concurrency  = λ × W                          (Little's Law)
servers      = peak_QPS / per_server_capacity × headroom, then × redundancy (provision for N−1)
```

## A.11 Cost order-of-magnitude (cloud, rough, region-dependent)

Use only for relative reasoning; real prices change and vary by provider/commitment. See
[Appendix C](c-performance-and-cost.md) for turning these into a per-request cost.

| Resource | Rough relative cost signal |
|----------|---------------------------|
| Compute (vCPU-hour) | the baseline unit |
| RAM | cheap per GB-hour, but caches live or die on it |
| Block storage (SSD) | cheap per GB-month |
| Object storage | ~10× cheaper per GB-month than block; where blobs belong |
| **Egress (data out to internet)** | **often the silent budget-killer — why CDNs save money, not just latency** |
| Inter-AZ / cross-region transfer | non-trivial; influences data-placement design |
| Managed DB / proprietary services | convenience premium over self-managed |

> **The recurring cost lesson:** at media scale, **egress bandwidth**, not compute or storage, is
> usually the dominant bill — which is why YouTube/Netflix-class systems push everything to CDNs
> and edge ([YouTube case study](../case-studies/youtube.md)).

## A.12 The one-screen cheat card

```
LATENCY     L1 1ns · RAM 100ns · SSD read 16µs · DC RTT 0.5ms · disk seek 10ms · cross-cont 150ms
RATIOS      RAM ≈ 5000× DC-RTT · SSD ≈ 1000× HDD · cross-cont ≈ 300× intra-DC
TIME        1 day ≈ 10⁵ s  →  avg QPS = daily/10⁵ · 1 yr ≈ π×10⁷ s
SIZE        UUID 16B · row ~100B–1KB · tweet ~0.5KB · photo ~1MB · 1min 1080p ~50MB · media ≈ 1000×meta
NINES       99%→3.65d/yr · 99.9%→8.8h · 99.99%→52min · 99.999%→5min   (series ×, parallel 1−Π(1−A))
TAIL        100 calls @ p99 → 63% of requests hit a slow one. Optimize p99(.9).
CONCURRENCY L = λ·W. 10k req/s × 20ms = 200 in flight.
COST        egress is the silent killer → CDN. media → object store, not DB.
```

---
_[Appendices index](./README.md) | [Book Index](../README.md)_
