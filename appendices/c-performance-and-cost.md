---
type: appendix
appendix: "C"
title: "Performance & Cost Engineering"
slug: c-performance-and-cost
status: done
last_updated: 2026-06-21
---

# Appendix C - Performance & Cost Engineering

> How to make systems *fast* and *affordable* — the two NFRs ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md))
> that don't get their own chapter but matter on every page. This appendix gathers the methods: profiling
> and finding bottlenecks, reasoning about latency (p99 not mean), and the FinOps discipline of costing a
> request and cutting the bill without cutting the product.

---

## C.1 Performance: the disciplines

### Measure, don't guess
The first rule of performance ([Ch 6](../parts/02-scaling-compute/ch06-single-server-and-its-limits.md)):
**find the bottleneck before optimizing.** Optimizing anything other than the bottleneck buys nothing
(Theory of Constraints). Use:
- **Profiling** — where does the time/CPU/memory actually go? (flame graphs, sampling profilers).
- **The USE method** — Utilization, Saturation, Errors per resource (CPU/mem/disk/net) to find *which*
  resource is the bottleneck ([Ch 6](../parts/02-scaling-compute/ch06-single-server-and-its-limits.md),
  [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)).
- **The RED method** — Rate, Errors, Duration per service to find *which* service is slow
  ([Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)).
- **Distributed tracing** — *where* in a multi-service request the time goes
  ([Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)).

> The cardinal sin ([Ch 6](../parts/02-scaling-compute/ch06-single-server-and-its-limits.md)): optimizing the
> wrong resource (rewriting CPU-bound code when the workload is I/O-bound and waiting on the DB).

### Optimize p99, not the mean
Latency distributions are right-skewed; **the average lies** ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)).
Optimize the **percentile users feel** (usually p99), and remember **tail amplification**: a page making 100
backend calls hits a p99-slow call ~63% of the time, so **the tail is the common case**
([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md), [App A](a-numbers-to-know.md)).

### The performance hierarchy (highest leverage first)
Climb the latency hierarchy ([App A](a-numbers-to-know.md), [Ch 4](../parts/01-foundations/ch04-life-of-a-request.md)) —
each rung up is ~10–1000× faster:
1. **Don't do the work** — cache the answer (Part V); a cache hit is ~100× faster than a DB query.
2. **Don't go far** — serve from the edge/CDN ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md));
   a metro hop beats a cross-ocean one by ~10×.
3. **Don't re-handshake** — reuse connections (keep-alive/pooling,
   [Ch 14](../parts/03-edge-and-network/ch14-tls-and-connections.md)); collapse round-trips (HTTP/2/3,
   [Ch 13](../parts/03-edge-and-network/ch13-web-protocols.md)).
4. **Don't hit disk** — index well ([Ch 17](../parts/04-data-foundations/ch17-indexing-deep-dive.md)), keep the
   working set in RAM ([Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md) buffer pool).
5. **Don't block** — async I/O so threads aren't idle on waits
   ([Ch 10](../parts/02-scaling-compute/ch10-concurrency-models.md)).
6. **Then** micro-optimize CPU. (Usually the *last* and least valuable lever for I/O-bound web apps.)

### Common wins, ranked by typical leverage
| Win | Typical impact | Chapter |
|-----|----------------|---------|
| Add the missing index | seconds → ms (1000×) | [17](../parts/04-data-foundations/ch17-indexing-deep-dive.md) |
| Cache the hot read | ~10–100× + huge load offload | [23–25](../parts/05-caching/ch23-caching-fundamentals.md) |
| CDN for media/static | cross-ocean → metro; 90%+ origin offload | [12](../parts/03-edge-and-network/ch12-cdn-and-edge.md) |
| Fix the N+1 query | 101 round-trips → 2 | [19](../parts/04-data-foundations/ch19-query-optimization-pooling.md) |
| Connection pooling / keep-alive | removes per-request handshake | [14](../parts/03-edge-and-network/ch14-tls-and-connections.md), [19](../parts/04-data-foundations/ch19-query-optimization-pooling.md) |
| Right-size the connection pool | avoids the connection-count cliff | [19](../parts/04-data-foundations/ch19-query-optimization-pooling.md) |
| Don't block the event loop | "low CPU, high p99" → fixed | [10](../parts/02-scaling-compute/ch10-concurrency-models.md) |
| Compression / payload trimming | less bytes over the wire | [9](../parts/02-scaling-compute/ch09-reverse-proxies-and-gateways.md), [47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md) |

## C.2 Cost: FinOps for engineers

At scale, **cost is a first-class NFR** ([Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md))
— a design that's fast but bankrupting is a failed design. Engineers, not just finance, control the bill.

### Cost the request
Know the **cost per request / per user / per unit of work** ([Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)).
A request's cost = compute + memory + storage I/O + **network egress** + the managed-service premium. If you
can't cost a request, you can't optimize it.

### Where the money actually goes (and the usual surprises)
| Cost driver | Reality | Lever |
|-------------|---------|-------|
| **Egress (data out)** | **the silent budget-killer** — often the biggest line at media scale | **CDN** (cheaper egress + origin offload), compression, codecs ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)) |
| Cross-AZ / cross-region transfer | non-trivial; surprises people | data placement, locality; keep chatty traffic in-AZ |
| Compute (over-provisioning) | paying for peak 24/7 | autoscaling, right-sizing, spot/preemptible for batch |
| Storage tiers | hot storage for cold data | tier by access (hot→warm→cold/archive, [Ch 23](../parts/05-caching/ch23-caching-fundamentals.md)'s 80/20) |
| Managed-service premium | convenience costs money | worth it at small scale; reassess at large scale |
| Idle/zombie resources | forgotten instances, unattached disks | tagging, cleanup, cost monitoring |
| Observability data | logs/traces at full fidelity get pricey | sampling, retention policy ([Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)) |

> **The recurring lesson of the whole book:** at media scale, **egress bandwidth — not compute or storage —
> is the dominant cost**, which is why CDNs ([Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)) save
> *money*, not just latency, and why YouTube/Netflix/Instagram push everything to the edge
> ([case studies](../case-studies/README.md), [App A](a-numbers-to-know.md)).

### Cost levers (highest leverage first)
1. **Cache / CDN** — every cache hit is a request you *didn't* pay full price for; CDN slashes egress + origin
   compute (Part V, [Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)).
2. **Right-size + autoscale** — stop paying for peak capacity at the trough
   ([Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)); scale to demand.
3. **Tier storage** — hot data on fast storage, cold data on cheap/archive; blobs in object storage not the DB
   ([Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)).
4. **Use the right tool** — a fitting datastore/engine ([Ch 16](../parts/04-data-foundations/ch16-storage-engines.md),
   [Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)) avoids paying to brute-force a mismatch.
5. **Reserved/committed + spot** — reserved capacity for steady load, spot/preemptible for fault-tolerant
   batch ([Ch 41](../parts/08-async-event-driven/ch41-batch-and-pipelines.md)).
6. **Kill waste** — idle resources, over-replication, unbounded retention, chatty cross-AZ traffic.

### Efficiency at scale is real money
A **1% efficiency gain on a 10,000-machine fleet** is worth an engineer's salary
([Ch 6](../parts/02-scaling-compute/ch06-single-server-and-its-limits.md)) — which is why hyperscalers obsess
over per-request efficiency. At small scale, **don't** micro-optimize cost (engineer time costs more than the
infra); at large scale, cost engineering is a dedicated discipline.

## C.3 The performance ⇄ cost ⇄ reliability triangle

These three pull against each other, and against velocity:
- **Faster** (more caching/replicas/headroom) usually costs **more money**.
- **Cheaper** (less redundancy, smaller pools, aggressive autoscaling) can cost **reliability/latency**.
- **More reliable** (more nines, redundancy) costs money *and* velocity
  ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md), [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)).

The art is hitting the **NFR targets** ([Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)) — the
*required* latency/availability — at **minimum cost**, no more. Don't buy nines or milliseconds users won't
notice; don't starve the critical path to save pennies. Measure, target, optimize the bottleneck, stop.

## C.4 Cheat sheet

```
PERFORMANCE
 measure first — find the BOTTLENECK (USE per resource, RED per service, profiler, tracing). optimize IT, nothing else.
 optimize p99 not the MEAN (tail amplification: 100 calls → 63% hit a p99-slow one → tail = common case).
 hierarchy (10–1000× each rung): don't do the work (CACHE) → don't go far (CDN/EDGE) → don't re-handshake (pool/HTTP2-3) → don't hit disk (INDEX + RAM) → don't BLOCK (async) → then CPU.
 top wins: missing INDEX (1000×) · cache hot read · CDN · fix N+1 · pooling · right-size pool · don't block loop.

COST (FinOps)
 cost the request = compute+mem+storage I/O+EGRESS+managed premium. can't cost it → can't cut it.
 EGRESS is the silent killer (dominant at media scale) → CDN saves MONEY not just latency. tier storage (hot/cold). blobs→object store not DB.
 levers: cache/CDN → right-size+autoscale → tier storage → right tool → reserved+spot → kill idle/zombie/cross-AZ waste.
 1% on a 10k fleet = a salary. small scale: DON'T micro-optimize cost. large scale: dedicated discipline.

TRIANGLE: faster↔cheaper↔reliable (↔velocity). hit the NFR TARGET at MINIMUM cost — no extra nines/ms users can't feel.
```

## C.5 Further reading

- Brendan Gregg, *Systems Performance* (2nd ed.) and his USE-method / flame-graph work — the definitive
  performance bottleneck-hunting reference.
- *The Tail at Scale* (Dean & Barroso, CACM 2013) — why p99/p99.9 dominate at scale.
- *Cloud FinOps* (Storment & Fuller) — the discipline of cloud cost management.
- AWS/GCP cost-optimization and Well-Architected (Cost Pillar) docs; the providers' egress pricing pages.
- [Appendix A](a-numbers-to-know.md) (the latency/cost numbers these methods use) and
  [Chapter 3](../parts/01-foundations/ch03-estimation-and-capacity.md) (turning numbers into a design/budget).

---
_[Appendices index](./README.md) | [Book Index](../README.md)_
