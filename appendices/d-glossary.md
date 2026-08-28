---
type: appendix
appendix: "D"
title: "Glossary"
slug: d-glossary
status: done
last_updated: 2026-06-21
---

# Appendix D - Glossary

> A precise, one-line definition of every key term used in the book, with a pointer to the chapter that
> covers it in depth. Use it to look up a term; use the chapter to understand it.

---

## A

- **ACID** — the transaction guarantees: **A**tomicity (all-or-nothing), **C**onsistency (invariants
  preserved), **I**solation (safe concurrency), **D**urability (committed survives crashes). [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)
- **Anti-entropy** — background processes (read repair, Merkle-tree sync) that reconcile divergent replicas. [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)
- **Anycast** — advertising one IP from many locations; the network routes each user to the nearest. [Ch 11](../parts/03-edge-and-network/ch11-dns-anycast-discovery.md)
- **API gateway** — an edge service adding API-aware policy (authn, rate limiting, routing, composition). [Ch 9](../parts/02-scaling-compute/ch09-reverse-proxies-and-gateways.md)
- **At-least-once** — delivery that may duplicate but never lose; the practical default (needs idempotency). [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)
- **Authentication (AuthN)** — verifying *who* a client is. [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)
- **Authorization (AuthZ)** — deciding *what* an authenticated client may do. [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)
- **Availability** — fraction of time a system is up/working; measured in "nines." [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)

## B

- **Backpressure** — an overwhelmed consumer signaling upstream to slow down (bounded queues). [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)
- **BASE** — Basically Available, Soft state, Eventually consistent — the NoSQL counterpoint to ACID. [Ch 20](../parts/04-data-foundations/ch20-nosql-landscape.md)
- **Batch processing** — computing over a bounded dataset on a schedule. [Ch 41](../parts/08-async-event-driven/ch41-batch-and-pipelines.md)
- **BFF (Backend-for-Frontend)** — a gateway tailored per client type (web/mobile/partner). [Ch 9](../parts/02-scaling-compute/ch09-reverse-proxies-and-gateways.md)
- **Bloom filter** — a compact structure answering "definitely not present?" — used in LSM reads & cache penetration defense. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **Bounded context** (DDD) — a domain boundary; the natural seam for a service/module. [Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)
- **B-tree** — a sorted, in-place, page-oriented storage engine; read-optimized. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **Buffer pool** — the database's in-memory cache of data pages. [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)
- **Bulkhead** — isolating resources (pools per dependency/tenant) so one failure can't starve the rest. [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)

## C

- **Cache-aside (lazy loading)** — app checks cache, loads from DB on miss, populates. [Ch 24](../parts/05-caching/ch24-cache-strategies.md)
- **Cache stampede (dogpile)** — many concurrent misses on one hot key flooding the source. [Ch 25](../parts/05-caching/ch25-distributed-caching.md)
- **CAP theorem** — during a network partition, choose Consistency *or* Availability. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Cardinality** — the number of unique label combinations on a metric (the cost limit of metrics). [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **CDC (Change Data Capture)** — emitting a stream of DB changes by tailing its replication log. [Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md)
- **CDN** — geographically distributed edge caches serving content near users. [Ch 12](../parts/03-edge-and-network/ch12-cdn-and-edge.md)
- **Chaos engineering** — deliberately injecting failures to verify resilience. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **Circuit breaker** — stops calling a persistently failing dependency (closed/open/half-open). [Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)
- **Compaction** — the LSM background merge of SSTables, reclaiming space. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **Connection pool** — a reusable set of open connections; size it small to the downstream. [Ch 19](../parts/04-data-foundations/ch19-query-optimization-pooling.md)
- **Consensus** — getting unreliable nodes to agree on a value/log despite failures (Paxos/Raft). [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **Consistency (CAP)** — linearizability: every read sees the latest write. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Consistent hashing** — mapping keys+nodes onto a ring so membership changes move only ~1/N of keys. [Ch 28](../parts/06-scaling-data/ch28-consistent-hashing.md)
- **Covering index** — an index containing all columns a query needs (index-only scan). [Ch 17](../parts/04-data-foundations/ch17-indexing-deep-dive.md)
- **CQRS** — Command Query Responsibility Segregation: separate write model from read models. [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)
- **CRDT** — Conflict-free Replicated Data Type: data that always merges without coordination. [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)

## D

- **Dead-letter queue (DLQ)** — where repeatedly-failing messages go (must be monitored). [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)
- **Defense in depth** — layering independent security controls, each assuming the others fail. [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)
- **Denormalization** — storing redundant copies to avoid joins; trades write/consistency for read speed. [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)
- **Disaster recovery (DR)** — restoring service after a major (region) failure. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **Distributed transaction** — atomicity across multiple systems (2PC, saga, TCC). [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)
- **Dual-write problem** — two separate writes to two systems with no atomicity → silent inconsistency. [Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md)
- **Durability** — once committed, data survives crashes (delivered by the WAL). [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)

## E

- **Error budget** — `1 − SLO`; the allowed unreliability, spent on velocity. [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md), [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **Event-driven architecture (EDA)** — services emit and react to events instead of direct calls. [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)
- **Event sourcing** — storing the sequence of events as the source of truth; state = replay. [Ch 39](../parts/08-async-event-driven/ch39-eda-event-sourcing-cqrs.md)
- **Event time vs processing time** — when an event *happened* vs when it was *processed*. [Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)
- **Eventual consistency** — replicas converge eventually if writes stop; reads may be stale meanwhile. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Exactly-once** — each event affects the result once; achievable as *effect* (at-least-once + idempotency). [Ch 37](../parts/08-async-event-driven/ch37-message-queues-and-brokers.md)

## F

- **Fan-out** — one write propagating to many places (e.g. a post into followers' feeds). [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Twitter](../case-studies/twitter-x.md)
- **Failover** — promoting a redundant component/region when the primary fails. [Ch 26](../parts/06-scaling-data/ch26-replication.md)
- **FLP impossibility** — no deterministic consensus can guarantee termination in a fully async network. [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **fsync** — forcing data to physical disk; the durability boundary. [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)

## G–H

- **Graceful degradation** — serving a reduced-but-functional experience instead of failing. [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)
- **GraphQL** — a query language where clients request exactly the fields they need. [Ch 47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md)
- **gRPC** — an HTTP/2 + Protobuf RPC framework for internal service calls. [Ch 13](../parts/03-edge-and-network/ch13-web-protocols.md)
- **Happens-before (→)** — Lamport's causal-order relation between events. [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **HLC (Hybrid Logical Clock)** — timestamps close to wall-time that also respect causality. [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **Hot key / hot shard** — one key/partition receiving disproportionate traffic (the celebrity problem). [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../parts/05-caching/ch25-distributed-caching.md)
- **HTTP/2 / HTTP/3 (QUIC)** — multiplexed protocols; HTTP/3 removes TCP head-of-line blocking. [Ch 13](../parts/03-edge-and-network/ch13-web-protocols.md)

## I–L

- **Idempotency** — an operation with the same effect whether applied once or many times. [Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)
- **IDOR** — Insecure Direct Object Reference (broken access control); #1 OWASP risk. [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)
- **Index** — an auxiliary structure mapping values → row locations for fast lookup. [Ch 17](../parts/04-data-foundations/ch17-indexing-deep-dive.md)
- **Inverted index** — maps each term → list of documents containing it (the search engine core). [Ch 31](../parts/06-scaling-data/ch31-search-at-scale.md)
- **Isolation level** — how much concurrent transactions are shielded (Read Committed → Serializable). [Ch 18](../parts/04-data-foundations/ch18-transactions-and-isolation.md)
- **JWT** — a signed, self-contained token carrying identity claims (stateless, hard to revoke). [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)
- **Kafka** — a distributed, append-only, partitioned **log**. [Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md)
- **Keyset / cursor pagination** — paginating by a cursor (`WHERE id > last`); fast at any depth. [Ch 19](../parts/04-data-foundations/ch19-query-optimization-pooling.md), [Ch 47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md)
- **Lamport clock** — a counter giving a total order consistent with causality (can't detect concurrency). [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **Leaderless replication** — any replica accepts reads/writes; consistency via quorums (Dynamo-style). [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)
- **Linearizability** — the strongest consistency: the system behaves as a single, always-current copy. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Little's Law** — `L = λ × W`: in-flight items = arrival rate × time-in-system (sizes pools). [Ch 3](../parts/01-foundations/ch03-estimation-and-capacity.md)
- **Load shedding** — deliberately dropping low-priority work under overload to protect the rest. [Ch 44](../parts/09-resilience/ch44-backpressure-and-degradation.md)
- **Log (commit log)** — an append-only, ordered, retained sequence read by offset. [Ch 38](../parts/08-async-event-driven/ch38-the-log-kafka.md)
- **LSM-tree** — a write-optimized, append-only storage engine (memtable → SSTables → compaction). [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)

## M–O

- **Materialized view** — a precomputed, stored query result kept fresh by writes/events. [Ch 22](../parts/04-data-foundations/ch22-data-modeling-for-scale.md)
- **Merkle tree** — a tree of hashes for efficiently finding which data differs between replicas. [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)
- **Microservices** — independently-deployable services per business capability (organizational scaling). [Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)
- **Modular monolith** — one deployable, internally split into enforced bounded modules. [Ch 45](../parts/10-architecture-delivery/ch45-monolith-vs-microservices.md)
- **mTLS** — mutual TLS: both client and server authenticate (zero-trust foundation). [Ch 14](../parts/03-edge-and-network/ch14-tls-and-connections.md)
- **MVCC** — Multi-Version Concurrency Control: keep row versions so readers don't block writers. [Ch 18](../parts/04-data-foundations/ch18-transactions-and-isolation.md)
- **N+1 query** — 1 query + N per-row follow-up queries (a latency killer). [Ch 19](../parts/04-data-foundations/ch19-query-optimization-pooling.md)
- **Observability** — the ability to answer *novel* questions about a system from its outputs. [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **Outbox pattern** — writing data + an event in one DB transaction, then relaying the event. [Ch 30](../parts/06-scaling-data/ch30-cdc-and-outbox.md)

## P–Q

- **PACELC** — if Partition → A or C; Else → Latency or Consistency. [Ch 32](../parts/07-distributed-theory/ch32-cap-pacelc-consistency.md)
- **Partitioning / sharding** — splitting one dataset's rows across nodes (scales writes/storage). [Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)
- **Percentile (pN)** — the value below which N% of observations fall (e.g. p99 latency). [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)
- **Polyglot persistence** — using different datastores for different data domains. [Ch 29](../parts/06-scaling-data/ch29-polyglot-and-federation.md)
- **Postmortem (blameless)** — an incident analysis focused on systemic learning, not blame. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **Quorum** — a subset (majority) large enough that any two overlap; `R + W > N` for consistency. [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md), [Ch 36](../parts/07-distributed-theory/ch36-quorums-and-crdts.md)

## R

- **Raft** — an understandable consensus algorithm (leader election + log replication). [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **Rate limiting** — capping a client's request rate (token/leaky bucket, sliding window). [Ch 42](../parts/09-resilience/ch42-rate-limiting.md)
- **RED method** — Rate, Errors, Duration — per-service instrumentation. [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **Replication** — copying data to multiple nodes (scales reads, gives HA/DR). [Ch 26](../parts/06-scaling-data/ch26-replication.md)
- **Replica lag** — the delay before a write appears on a follower (causes stale reads). [Ch 26](../parts/06-scaling-data/ch26-replication.md)
- **REST** — a resource-oriented API style over HTTP. [Ch 47](../parts/10-architecture-delivery/ch47-api-design-and-versioning.md)
- **Reverse proxy** — an edge server fronting backends (TLS, routing, caching). [Ch 9](../parts/02-scaling-compute/ch09-reverse-proxies-and-gateways.md)
- **RPO / RTO** — max acceptable data loss (RPO) / downtime (RTO) in a disaster. [Ch 49](../parts/11-operate-secure-optimize/ch49-reliability-chaos-dr.md)
- **RUM conjecture** — Read, Update, Memory: a storage engine optimizes two, sacrifices the third. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)

## S

- **Saga** — a sequence of local transactions with compensations (distributed txn without 2PC). [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)
- **Sargable** — a predicate that can use an index (`col = ?`, not `f(col) = ?`). [Ch 19](../parts/04-data-foundations/ch19-query-optimization-pooling.md)
- **Service discovery** — locating service instances' current addresses dynamically. [Ch 11](../parts/03-edge-and-network/ch11-dns-anycast-discovery.md)
- **Service mesh** — sidecar proxies + control plane handling east-west mTLS/resilience/observability. [Ch 46](../parts/10-architecture-delivery/ch46-service-comms-and-mesh.md)
- **Shard key (partition key)** — the field deciding which shard a row lives on (near-irreversible). [Ch 27](../parts/06-scaling-data/ch27-partitioning-and-sharding.md)
- **SLI / SLO / SLA** — Indicator (measure) / Objective (target) / Agreement (contract). [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)
- **Snapshot isolation** — MVCC-based isolation (Postgres "Repeatable Read"; allows write skew). [Ch 18](../parts/04-data-foundations/ch18-transactions-and-isolation.md)
- **Split-brain** — two nodes both believing they're leader, accepting conflicting writes. [Ch 26](../parts/06-scaling-data/ch26-replication.md), [Ch 33](../parts/07-distributed-theory/ch33-consensus-paxos-raft.md)
- **SSTable** — an immutable, sorted file an LSM-tree flushes to disk. [Ch 16](../parts/04-data-foundations/ch16-storage-engines.md)
- **Stateless service** — keeps no per-client state locally; any instance serves any request. [Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)
- **Stream processing** — computing continuously over an unbounded event stream. [Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)

## T–Z

- **Tail amplification** — with many backend calls per request, the p99 path becomes the common case. [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)
- **TCC (Try-Confirm-Cancel)** — a reservation-based distributed-transaction pattern. [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)
- **Throughput** — work done per unit time (vs latency = time per request). [Ch 2](../parts/01-foundations/ch02-requirements-and-slos.md)
- **Timeout** — a max wait before giving up on a call (no timeout = a latent outage). [Ch 43](../parts/09-resilience/ch43-idempotency-retries-breakers.md)
- **Token bucket** — a rate-limit algorithm allowing bounded bursts. [Ch 42](../parts/09-resilience/ch42-rate-limiting.md)
- **Trace / span** — the end-to-end record of one request across services, made of spans. [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **TrueTime** — Google's bounded clock-uncertainty API + commit-wait (Spanner's global ordering). [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **TTL (time to live)** — how long a cached/DNS entry is valid; the simplest invalidation. [Ch 23](../parts/05-caching/ch23-caching-fundamentals.md), [Ch 11](../parts/03-edge-and-network/ch11-dns-anycast-discovery.md)
- **Two-Phase Commit (2PC)** — prepare/commit atomic-commit protocol; correct but **blocking**. [Ch 35](../parts/07-distributed-theory/ch35-distributed-transactions.md)
- **USE method** — Utilization, Saturation, Errors — per-resource instrumentation. [Ch 48](../parts/11-operate-secure-optimize/ch48-observability.md)
- **Vector clock** — per-node counters that detect causality *and* concurrency/conflicts. [Ch 34](../parts/07-distributed-theory/ch34-time-clocks-ordering.md)
- **Vertical / horizontal scaling** — bigger box (up) vs more boxes (out). [Ch 7](../parts/02-scaling-compute/ch07-vertical-vs-horizontal.md)
- **Virtual node (vnode)** — multiple ring positions per physical node (even consistent-hashing load). [Ch 28](../parts/06-scaling-data/ch28-consistent-hashing.md)
- **WAL (Write-Ahead Log)** — log the change before applying it; the engine of durability + recovery. [Ch 15](../parts/04-data-foundations/ch15-relational-and-acid.md)
- **Watermark** — a stream-processing marker asserting "all events ≤ T have arrived." [Ch 40](../parts/08-async-event-driven/ch40-stream-processing.md)
- **Write skew** — a concurrency anomaly where two transactions are each valid alone but together violate an invariant. [Ch 18](../parts/04-data-foundations/ch18-transactions-and-isolation.md)
- **WebSocket** — a persistent, bidirectional connection for real-time. [Ch 13](../parts/03-edge-and-network/ch13-web-protocols.md)
- **Zero trust** — "never trust, always verify"; no implicit network trust (mTLS everywhere). [Ch 50](../parts/11-operate-secure-optimize/ch50-security-at-scale.md)

---
_[Appendices index](./README.md) | [Book Index](../README.md)_
