# 50 Shades of System Design

> A complete, opinionated field guide to **modern backend system design** — from a single
> server humming along on a hobby project to globe-spanning systems serving millions of
> requests per second. Every chapter tells you not just *what* a technique is, but *when it
> starts to matter*, *what breaks if you skip it*, and *what it costs you*.

**Status:** 🏗️ Under construction · **Chapters:** 50 + 5 appendices + 4 architecture deep-dives
**Maintenance & conventions:** see [AGENT.md](AGENT.md)

---

## Why this book exists

Most system-design material is either a shallow listicle ("use a cache!") or a 600-page
distributed-systems textbook that never tells you what to do on a Tuesday. This book sits in
the middle on purpose:

- **Practitioner-first.** Real numbers, real failure modes, real post-mortems.
- **Scale-aware.** The right answer at 100 req/s is the *wrong* answer at 1,000,000 req/s, and
  vice versa. We make that explicit everywhere.
- **Trade-off honest.** There are no free lunches — only bills that arrive later. Every choice
  lists what it costs.

### The recurring motif: **The Scale Ladder** 🪜

Every chapter carries a **Scale Ladder** section that walks the same topic up four rungs:

| Rung | Roughly | Mindset |
|------|---------|---------|
| 🟢 **Hobby** | < 100 req/s, one box | Don't over-engineer. Ship. |
| 🟡 **Growth** | 100s–1,000s req/s | First cracks: add caching, replicas, queues. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ/region | Shard, partition, decouple, observe. |
| 🔴 **Hyperscale** | global, millions QPS | Custom infra, cell-based, ruthless trade-offs. |

If you only remember one thing from this book: **scale is not a switch, it's a ladder.** You
buy each rung with complexity, and you should only climb when the pain is real.

---

## How to read it

- **Newcomers:** read Parts I → V in order. That's the 80/20 of everyday backend work.
- **Interview prep:** Parts I, II, IV, VI + [Appendix A](appendices/a-numbers-to-know.md) +
  [Appendix B](appendices/b-interview-playbook.md), then the [case studies](#part-xii--architecture-deep-dives-case-studies).
- **Distributed-systems depth:** Parts VI → VIII.
- **On-call / SRE:** Parts IX & XI.
- **Browsing:** jump anywhere — chapters are self-contained, with cross-links and listed prerequisites.

**Difficulty** is marked 1 (gentle intro) → 5 (deep theory).

---

## The Plan — Full Table of Contents

### Part I — Foundations & Mental Models
*The vocabulary and the thinking tools. Read this first.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 1 | [The Discipline of System Design](parts/01-foundations/ch01-discipline-of-system-design.md) | 1 | Trade-offs as the core skill; first principles; "it depends" decoded. |
| 2 | [Requirements: Functional, Non-Functional, SLI/SLO/SLA](parts/01-foundations/ch02-requirements-and-slos.md) | 1 | Latency, throughput, availability, durability, consistency — and how to *measure* them. |
| 3 | [Back-of-the-Envelope Estimation & Capacity Planning](parts/01-foundations/ch03-estimation-and-capacity.md) | 2 | QPS, storage, bandwidth math; the latency numbers every engineer should know. |
| 4 | [The Life of a Request: DNS to Response](parts/01-foundations/ch04-life-of-a-request.md) | 2 | End-to-end tour: every hop from a keypress to bytes on the wire and back. |
| 5 | [A Repeatable Design Framework](parts/01-foundations/ch05-design-framework.md) | 1 | A step-by-step process for designing *any* system, in interviews and at work. |

### Part II — Scaling the Compute Tier
*Going from one server to many without losing your mind.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 6 | [The Single Server and Its Limits](parts/02-scaling-compute/ch06-single-server-and-its-limits.md) | 1 | The low-traffic baseline; where one box actually starts to hurt. |
| 7 | [Vertical vs Horizontal Scaling & Statelessness](parts/02-scaling-compute/ch07-vertical-vs-horizontal.md) | 2 | Scale up vs out; the Twelve-Factor app; why state is the enemy of scale. |
| 8 | [Load Balancing](parts/02-scaling-compute/ch08-load-balancing.md) | 2 | L4 vs L7, algorithms, health checks, sticky sessions, the thundering herd. |
| 9 | [Reverse Proxies, API Gateways & the BFF Pattern](parts/02-scaling-compute/ch09-reverse-proxies-and-gateways.md) | 2 | Nginx/Envoy, gateways, backend-for-frontend, edge concerns. |
| 10 | [Concurrency Models & Connection Handling](parts/02-scaling-compute/ch10-concurrency-models.md) | 3 | Threads vs event loops vs async/coroutines; C10k → C10M. |

### Part III — The Edge & The Network
*Everything between your user and your servers.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 11 | [DNS, Anycast & Service Discovery](parts/03-edge-and-network/ch11-dns-anycast-discovery.md) | 2 | How names resolve, GeoDNS, anycast routing, finding services internally. |
| 12 | [CDNs & Edge Compute](parts/03-edge-and-network/ch12-cdn-and-edge.md) | 2 | Caching at the edge, push vs pull, edge functions, cache invalidation. |
| 13 | [Web Protocols: HTTP/1→2→3, QUIC, gRPC, WebSockets](parts/03-edge-and-network/ch13-web-protocols.md) | 3 | Head-of-line blocking, multiplexing, streaming, when to use each. |
| 14 | [TLS, mTLS & the Economics of Connections](parts/03-edge-and-network/ch14-tls-and-connections.md) | 3 | Handshakes, session resumption, keep-alive, connection pooling costs. |

### Part IV — Data Storage Foundations
*The hardest part of any system is its data.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 15 | [Relational Databases & ACID](parts/04-data-foundations/ch15-relational-and-acid.md) | 2 | What ACID really guarantees; the WAL; why SQL is still the default answer. |
| 16 | [Storage Engines: B-Trees vs LSM-Trees](parts/04-data-foundations/ch16-storage-engines.md) | 4 | Read-vs-write amplification; why your DB choice is really an engine choice. |
| 17 | [Indexing Deep Dive](parts/04-data-foundations/ch17-indexing-deep-dive.md) | 3 | Clustered/secondary/covering/composite indexes; when indexes hurt. |
| 18 | [Transactions, Isolation Levels & Locking](parts/04-data-foundations/ch18-transactions-and-isolation.md) | 4 | MVCC, snapshot isolation, phantom reads, deadlocks, the anomalies. |
| 19 | [Query Optimization & Connection Pooling](parts/04-data-foundations/ch19-query-optimization-pooling.md) | 3 | Reading EXPLAIN, N+1, pool sizing, the connection-count cliff. |
| 20 | [The NoSQL Landscape](parts/04-data-foundations/ch20-nosql-landscape.md) | 2 | KV, document, wide-column, graph, time-series — what each is *for*. |
| 21 | [Choosing a Datastore: A Decision Framework](parts/04-data-foundations/ch21-choosing-a-datastore.md) | 2 | A no-hype flowchart for picking storage by access pattern. |
| 22 | [Data Modeling for Scale](parts/04-data-foundations/ch22-data-modeling-for-scale.md) | 3 | Normalize vs denormalize; model around queries, not entities. |

### Part V — Caching
*The two hardest problems in computer science, and one of them.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 23 | [Caching Fundamentals & the Memory Hierarchy](parts/05-caching/ch23-caching-fundamentals.md) | 2 | Where caches live (CPU→browser→CDN→app→DB), TTLs, hit ratios. |
| 24 | [Cache Strategies, Invalidation & Coherence](parts/05-caching/ch24-cache-strategies.md) | 3 | Cache-aside, read/write-through, write-back; the invalidation problem. |
| 25 | [Distributed Caching: Redis, Stampedes & Hot Keys](parts/05-caching/ch25-distributed-caching.md) | 3 | Redis/Memcached at scale, eviction, stampede protection, hot-key fixes. |

### Part VI — Scaling the Data Tier
*When one database is no longer enough.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 26 | [Replication](parts/06-scaling-data/ch26-replication.md) | 3 | Leader-follower, multi-leader, leaderless; sync vs async; replica lag. |
| 27 | [Partitioning & Sharding](parts/06-scaling-data/ch27-partitioning-and-sharding.md) | 4 | Range vs hash, hot shards, rebalancing, the cross-shard query tax. |
| 28 | [Consistent Hashing](parts/06-scaling-data/ch28-consistent-hashing.md) | 3 | The ring, virtual nodes, and minimizing reshuffles on membership change. |
| 29 | [Polyglot Persistence & Database Federation](parts/06-scaling-data/ch29-polyglot-and-federation.md) | 3 | Right tool per job; splitting databases by function. |
| 30 | [Change Data Capture, Outbox & the Dual-Write Problem](parts/06-scaling-data/ch30-cdc-and-outbox.md) | 4 | Keeping systems in sync without losing your data — and your mind. |
| 31 | [Search at Scale & Inverted Indexes](parts/06-scaling-data/ch31-search-at-scale.md) | 3 | How search engines work; Elasticsearch; relevance, indexing pipelines. |

### Part VII — Distributed Systems Theory
*The laws of physics for systems that span machines.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 32 | [CAP, PACELC & the Consistency Spectrum](parts/07-distributed-theory/ch32-cap-pacelc-consistency.md) | 3 | The real meaning of CAP; from strong to eventual, with named levels. |
| 33 | [Consensus: Paxos, Raft & Leader Election](parts/07-distributed-theory/ch33-consensus-paxos-raft.md) | 5 | How machines agree; the replicated log; why Raft won mindshare. |
| 34 | [Time, Clocks & Ordering](parts/07-distributed-theory/ch34-time-clocks-ordering.md) | 4 | Lamport & vector clocks, hybrid logical clocks, Spanner's TrueTime. |
| 35 | [Distributed Transactions: 2PC, Sagas, TCC](parts/07-distributed-theory/ch35-distributed-transactions.md) | 4 | Atomicity across services; why 2PC blocks; sagas and compensation. |
| 36 | [Quorums, Anti-Entropy & CRDTs](parts/07-distributed-theory/ch36-quorums-and-crdts.md) | 5 | R+W>N, read repair, Merkle trees, conflict-free replicated data types. |

### Part VIII — Asynchronous & Event-Driven Systems
*Decoupling in time so things don't fall over together.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 37 | [Message Queues & Brokers](parts/08-async-event-driven/ch37-message-queues-and-brokers.md) | 2 | Queues vs logs, delivery guarantees, DLQs, ordering, RabbitMQ/SQS. |
| 38 | [The Log: Apache Kafka Deep Dive](parts/08-async-event-driven/ch38-the-log-kafka.md) | 3 | Partitions, offsets, consumer groups, the log as a source of truth. |
| 39 | [Event-Driven Architecture, Event Sourcing & CQRS](parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md) | 4 | Events as facts; rebuilding state; splitting reads from writes. |
| 40 | [Stream Processing](parts/08-async-event-driven/ch40-stream-processing.md) | 4 | Windows, watermarks, exactly-once, Flink/Kafka Streams. |
| 41 | [Batch Processing & Data Pipelines](parts/08-async-event-driven/ch41-batch-and-pipelines.md) | 3 | MapReduce→Spark, the lakehouse, lambda/kappa architectures. |

### Part IX — Resilience & Traffic Management
*Staying up when things go wrong — because they will.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 42 | [Rate Limiting & Throttling](parts/09-resilience/ch42-rate-limiting.md) | 2 | Token/leaky bucket, sliding windows, distributed rate limiting. |
| 43 | [Idempotency, Retries, Timeouts & Circuit Breakers](parts/09-resilience/ch43-idempotency-retries-breakers.md) | 3 | Safe retries, jittered backoff, idempotency keys, breaking the cascade. |
| 44 | [Backpressure, Load Shedding, Bulkheads & Graceful Degradation](parts/09-resilience/ch44-backpressure-and-degradation.md) | 3 | Saying no on purpose; isolating failure; degrading instead of dying. |

### Part X — Architecture & Delivery
*How to slice a system and ship changes safely.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 45 | [Monolith, Microservices & the Modular Monolith](parts/10-architecture-delivery/ch45-monolith-vs-microservices.md) | 2 | The real trade-offs; when microservices help and when they wreck you. |
| 46 | [Inter-Service Communication & Service Mesh](parts/10-architecture-delivery/ch46-service-comms-and-mesh.md) | 3 | Sync vs async, sidecars, retries/mTLS/observability at the platform layer. |
| 47 | [API Design & Versioning](parts/10-architecture-delivery/ch47-api-design-and-versioning.md) | 2 | REST vs GraphQL vs gRPC, pagination, idempotency, evolving APIs. |

### Part XI — Operate, Secure & Optimize
*The unglamorous work that keeps systems alive and affordable.*

| # | Chapter | Difficulty | What it covers |
|---|---------|:---------:|----------------|
| 48 | [Observability: Metrics, Logs & Traces](parts/11-operate-secure-optimize/ch48-observability.md) | 2 | The three pillars, RED/USE methods, cardinality, distributed tracing. |
| 49 | [Reliability Engineering: SRE, Chaos & Disaster Recovery](parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md) | 3 | Error budgets, chaos engineering, RPO/RTO, multi-region failover. |
| 50 | [Security at Scale](parts/11-operate-secure-optimize/ch50-security-at-scale.md) | 3 | AuthN/Z, secrets, DDoS defense, zero trust, defense in depth. |

---

## Appendices

| | Appendix | What it covers |
|-|----------|----------------|
| A | [Numbers Every Backend Engineer Should Know](appendices/a-numbers-to-know.md) | Latency tables, capacity cheat sheets, the powers-of-two & "nines". |
| B | [The System Design Interview Playbook](appendices/b-interview-playbook.md) | A 45-minute script, common prompts, scoring rubric, traps. |
| C | [Performance & Cost Engineering](appendices/c-performance-and-cost.md) | Profiling, p99 vs mean, the cost of a request, FinOps basics. |
| D | [Glossary](appendices/d-glossary.md) | Every term used in the book, defined once and precisely. |
| E | [Canonical Papers, Books & Talks](appendices/e-further-reading.md) | Dynamo, Spanner, Kafka, DDIA, and the rest of the canon. |

---

## Part XII — Architecture Deep Dives (Case Studies)

The grand finale: the whole book applied to four systems you use every day. Each one is built
around its **signature challenge**.

| System | Signature challenge | Read |
|--------|--------------------|------|
| 🟠 **Reddit** | Nested comment trees, vote ranking, and hot/communities at scale | [case-studies/reddit.md](case-studies/reddit.md) |
| 🐦 **Twitter / X** | The timeline / fan-out problem and the "celebrity" hot key | [case-studies/twitter-x.md](case-studies/twitter-x.md) |
| 📸 **Instagram** | Photo/video storage, feed generation, and a famously lean stack | [case-studies/instagram.md](case-studies/instagram.md) |
| ▶️ **YouTube** | Video ingestion, transcoding, global delivery, and recommendations | [case-studies/youtube.md](case-studies/youtube.md) |

See the [case studies index](case-studies/README.md) for the common analysis template.

---

## Repository layout

```
50-Shades-of-System-Design/
├── README.md            ← you are here (the master plan & index)
├── AGENT.md             ← metadata, conventions & maintenance guide
├── parts/               ← the 50 chapters, grouped into 11 parts
│   ├── 01-foundations/
│   ├── 02-scaling-compute/
│   └── ...
├── case-studies/        ← the 4 architecture deep-dives
├── appendices/          ← reference material (A–E)
└── tools/
    └── scaffold.ps1     ← regenerates the skeleton (idempotent)
```

## Progress

All 50 chapters, 4 case studies, and 5 appendices currently exist as **stubs** (`status: planned`).
The live status of each file is tracked in its YAML front-matter and summarized in
[AGENT.md](AGENT.md#progress-tracker). Contributions follow the conventions documented there.

---

*"Make it work, make it right, make it fast — in that order, and only climb the ladder when the
pain is real."*
