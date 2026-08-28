---
type: appendix
appendix: "E"
title: "Canonical Papers, Books & Talks"
slug: e-further-reading
status: done
last_updated: 2026-06-22
---

# Appendix E - Canonical Papers, Books & Talks

> The reading list behind this book — the foundational papers, the essential books, and the talks worth your
> time. If you read **one book**, make it *Designing Data-Intensive Applications*. If you read **a handful of
> papers**, start with the ★ starred ones below.

---

## E.1 The essential books

- **★ Martin Kleppmann, *Designing Data-Intensive Applications* (DDIA, 2017).** The single best book for the
  material in this one — replication, partitioning, transactions, consistency, consensus, batch & stream
  processing. If you buy one book, buy this. Underpins Parts IV–VIII.
- **Google, *Site Reliability Engineering* and *The Site Reliability Workbook* (free online).** SLOs, error
  budgets, postmortems, handling overload and cascading failures. Parts IX & XI.
- **Michael Nygard, *Release It!* (2nd ed.).** The production-resilience patterns — circuit breaker, bulkhead,
  timeout, backpressure. Part IX.
- **Alex Petrov, *Database Internals* (2019).** Storage engines (B-trees, LSM), the WAL, replication, consensus
  — the depth behind Part IV.
- **Brendan Gregg, *Systems Performance* (2nd ed.).** Finding the bottleneck; the USE method. [Ch 6](../parts/02-scaling-compute/ch06-single-server-and-its-limits.md), [App C](c-performance-and-cost.md).
- **Sam Newman, *Building Microservices* (2nd ed.) & *Monolith to Microservices*.** Service boundaries,
  communication, when *not* to. Part X.
- **Ilya Grigorik, *High Performance Browser Networking* (free online).** DNS, TCP/TLS, HTTP/1-2-3,
  WebSockets — the whole network path. Part III.
- **Tyler Akidau et al., *Streaming Systems* (2018).** Event time, windows, watermarks, exactly-once. [Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md).
- **Ross Anderson, *Security Engineering* (3rd ed., free online).** Building secure systems. [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md).
- **Alex Xu, *System Design Interview* (Vols. 1–2).** Worked interview prompts with a similar framework. [App B](b-interview-playbook.md).

## E.2 The foundational papers

**Storage & data models**
- **★ Dean & Ghemawat, *"MapReduce"* (2004)** — distributed batch; "bring compute to the data." [Ch 41](../parts/08-async-event-driven/ch41-batch-and-pipelines.md)
- **Chang et al., *"Bigtable"* (2006)** — the wide-column store. [Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)
- **★ DeCandia et al., *"Dynamo"* (2007)** — leaderless replication, quorums, consistent hashing, vector clocks. [Ch 26](../parts/06-scaling-data/ch26-replication.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md), [Ch 28](../parts/06-scaling-data/ch28-consistent-hashing.md)
- **Athanassoulis et al., *"Designing Access Methods: The RUM Conjecture"* (2016)** — read/update/memory trade-off. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **O'Neil et al., *"The Log-Structured Merge-Tree"* (1996)** — the LSM-tree. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **Codd, *"A Relational Model of Data"* (1970)** — the founding relational paper. [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)

**Distributed systems theory**
- **★ Lamport, *"Time, Clocks, and the Ordering of Events"* (1978)** — happens-before, logical clocks. [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **Gilbert & Lynch, *"Brewer's Conjecture..."* (2002)** — the CAP proof; + Brewer's *"CAP Twelve Years Later"* (2012). [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Abadi, *"Consistency Tradeoffs in Modern Distributed Database System Design"*** — the PACELC paper. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **★ Ongaro & Ousterhout, *"In Search of an Understandable Consensus Algorithm (Raft)"* (2014)** — pair with *thesecretlivesofdata.com/raft*. [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **Lamport, *"Paxos Made Simple"* (2001)** — the classic (still hard) consensus. [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **Fischer, Lynch & Paterson, *"Impossibility of Distributed Consensus..."* (1985)** — FLP. [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **Corbett et al., *"Spanner"* (2012)** — TrueTime + commit-wait; global consistency. [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **Shapiro et al., *"Conflict-free Replicated Data Types (CRDTs)"* (2011)** — conflict-free merge. [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)
- **Berenson et al., *"A Critique of ANSI SQL Isolation Levels"* (1995)** — why isolation levels are loose. [Ch 18](../parts/04-data-foundations/ch18-transactions-and-isolation.md)
- **Garcia-Molina & Salem, *"Sagas"* (1987)** — the saga pattern. [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)

**Scale & operations**
- **Karger et al., *"Consistent Hashing and Random Trees"* (1997)** — consistent hashing. [Ch 28](../parts/06-scaling-data/ch28-consistent-hashing.md)
- **★ Dean & Barroso, *"The Tail at Scale"* (CACM 2013)** — why p99/p99.9 dominate at scale. [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)
- **Mitzenmacher, *"The Power of Two Choices in Randomized Load Balancing"*** — P2C load balancing. [Ch 8](../parts/02-scaling-compute/ch08-load-balancing.md)
- **★ Nishtala et al., *"Scaling Memcache at Facebook"* (NSDI 2013)** — leases, stampedes, cache-as-load-bearing. [Ch 24](../parts/05-caching/ch24-cache-strategies.md), [Ch 25](../parts/05-caching/ch25-distributed-caching.md)
- **Manning, Raghavan & Schütze, *Introduction to Information Retrieval* (free online)** — inverted indexes, BM25. [Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md)

## E.3 Essential essays, talks & blogs

- **★ Jay Kreps, *"The Log: What every software engineer should know..."*** — the log as the unifying
  abstraction; the spine of Parts VI & VIII. ([Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md))
- **Dan McKinley, *"Choose Boring Technology"*** — the innovation-token argument. [Ch 1](../parts/01-foundations/ch01-discipline-of-system-design.md), [Ch 21](../parts/04-data-foundations/ch21-choosing-a-datastore.md)
- **Marc Brooker / AWS Builders' Library** — "Timeouts, retries, and backoff with jitter," load shedding,
  shuffle sharding. [Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md), [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)
- **Martin Fowler — "Microservices," "Event Sourcing," "CQRS," "MonolithFirst."** [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md), [Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)
- **Chris Richardson, *microservices.io*** — saga, outbox, database-per-service, API gateway patterns.
- **Tyler Akidau, *"Streaming 101 / 102"*** — event time, watermarks, exactly-once. [Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)
- **John Allspaw, *"Blameless PostMortems and a Just Culture"*** — the human side of reliability. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **"Principles of Chaos Engineering"** (principlesofchaos.org) + Netflix Chaos Monkey posts. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **Pat Helland, *"Life Beyond Distributed Transactions"*** — avoid distributed transactions by design. [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)
- **Markus Winand, *Use The Index, Luke!*** (use-the-index-luke.com) — indexing & query plans. [Ch 17](../parts/04-data-foundations/ch17-indexing-deep-dive.md), [Ch 19](../parts/04-data-foundations/ch19-query-optimization-pooling.md)
- **Charity Majors et al., *Observability Engineering*** — the high-cardinality, traces-first view. [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **Kyle Kingsbury, *Jepsen* analyses** (jepsen.io) — real databases tested under partitions; sobering. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **OWASP Top 10 & Cheat Sheet Series**; **BeyondCorp papers** / **NIST SP 800-207** (zero trust). [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)

## E.4 Documentation worth reading like a book

The best docs are textbooks in disguise:
- **PostgreSQL documentation** — WAL, MVCC, isolation, indexes, query planning. Parts IV.
- **Apache Kafka documentation** + Confluent design docs. [Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md)
- **Redis documentation** — data structures, clustering, persistence. [Ch 25](../parts/05-caching/ch25-distributed-caching.md)
- **Envoy / Istio / Linkerd docs** — modern L7 proxying and service mesh. [Ch 8](../parts/02-scaling-compute/ch08-load-balancing.md), [Ch 46](../parts/10-architecture-delivery/ch46-service-comms-and-mesh.md)
- **AWS / GCP Well-Architected frameworks** — reliability, security, cost, performance pillars.
- **Cloudflare / Fastly engineering blogs** — CDNs, anycast, edge compute, DDoS. Part III.

## E.5 A suggested reading path

1. **Start broad:** *Designing Data-Intensive Applications* (DDIA) — read it cover to cover; it's the
   backbone of this book.
2. **Add operations:** the *Google SRE* book + *Release It!* — reliability and resilience.
3. **Go deep where you work:** *Database Internals* (data), *Streaming Systems* (events), *High Performance
   Browser Networking* (the edge), or *Building Microservices* (architecture).
4. **Read the ★ papers:** Dynamo, Raft, The Tail at Scale, Scaling Memcache, MapReduce, Lamport's clocks —
   they're shorter than you fear and shaped the field.
5. **Practice:** the four [case studies](../case-studies/README.md) in this book, then design your own with
   the [interview playbook](b-interview-playbook.md).

> Everything in *50 Shades of System Design* is a distillation of the above. This book is the map; these are
> the territory. Go deep where it matters for what *you* build.

---
_[Appendices index](./README.md) | [Book Index](../README.md)_
