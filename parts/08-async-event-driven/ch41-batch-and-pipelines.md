---
type: chapter
chapter: 41
part: "VIII - Asynchronous & Event-Driven Systems"
title: "Batch Processing & Data Pipelines"
slug: batch-and-pipelines
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [stream-processing, polyglot-and-federation]
---

# Chapter 41 - Batch Processing & Data Pipelines

> **The one-line promise:** After this chapter you'll understand how to process huge **bounded** datasets
> reliably — from MapReduce's "bring compute to the data" insight through Spark — how modern **data
> pipelines** (ETL vs ELT, the warehouse/lakehouse, the medallion architecture) move data from your
> operational systems to analytics, and why **idempotent, replayable** pipelines beat clever ones.

---

## 1. Why this matters

Not everything is real-time. A massive amount of the world's data work is **batch**: recompute the daily
sales report, retrain the recommendation model on the last 90 days, run the billing job over the month's
usage, ETL last night's transactions into the warehouse, reprocess a year of logs after a bug fix. This is
**batch processing** — operating on **bounded** datasets (a known, finite chunk of data) on a schedule — and
it's the other half of the data-processing world from stream processing
([Ch 40](ch40-stream-processing.md)). It's less glamorous than "real-time," but it's where analytics, ML
training, reporting, and large-scale data transformation actually happen, and it has its own deep ideas.

The foundational one, from Google's **MapReduce**, reshaped large-scale computing: when your data is too big
for one machine, **bring the computation to the data** (run the code on the machines where the data already
lives) rather than shipping terabytes across the network — because moving compute is cheap and moving data is
expensive ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md): bandwidth and the cost of a byte). And
the operational lesson, learned the hard way across thousands of broken nightly jobs, is that **batch
pipelines must be idempotent and replayable** — because they *will* fail partway through, and you need to
rerun them safely without double-counting or corrupting downstream data. This chapter covers the compute
(MapReduce → Spark), the architecture (warehouses, lakehouses, ETL vs ELT), and the discipline (idempotent,
orchestrated pipelines) — completing Part VIII's picture of moving and processing data asynchronously.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **batch (bounded) vs stream (unbounded)** and when batch is the right tool.
- [ ] Describe **MapReduce** and the "**bring compute to the data**" + "shuffle" ideas, and why **Spark** improved on it.
- [ ] Distinguish **ETL vs ELT** and explain the modern shift to ELT + the cloud warehouse/lakehouse.
- [ ] Describe a **data pipeline / DAG**, orchestration (Airflow), and the **medallion (bronze/silver/gold)** layering.
- [ ] Explain why pipelines must be **idempotent, replayable, and partitioned by time**, and how backfills work.
- [ ] Separate **OLTP from OLAP** and place batch processing in the overall data architecture.

## 3. Core concepts

- **Batch processing** — running a computation over a **bounded** (finite, known) dataset, typically on a
  schedule, producing an output then finishing.
- **MapReduce** — Google's programming model for distributed batch: a **map** step (transform/filter records
  in parallel) + a **shuffle** (group by key across machines) + a **reduce** step (aggregate per key).
- **Data locality** — running computation **on the machine that holds the data** to avoid moving large data
  over the network ("bring compute to the data").
- **Spark** — a distributed compute engine that generalized MapReduce with **in-memory** processing and a
  richer DAG model; far faster for iterative/multi-stage jobs.
- **ETL / ELT** — **E**xtract, **T**ransform, **L**oad (transform *before* loading) vs **E**xtract, **L**oad,
  **T**ransform (load raw, transform *inside* the warehouse). ELT is the modern default.
- **Data warehouse** — a system optimized for **OLAP** (analytical queries over large datasets):
  Snowflake, BigQuery, Redshift.
- **Data lake / lakehouse** — cheap storage of raw data (lake: object storage; lakehouse: lake + table
  formats like Delta/Iceberg giving warehouse-like features).
- **Pipeline / DAG** — a **D**irected **A**cyclic **G**raph of data-processing steps with dependencies;
  orchestrated by tools like **Airflow**, Dagster, Prefect.
- **Idempotent / replayable pipeline** — one that can be safely **rerun** (e.g. after failure or a logic fix)
  producing the same correct result, not duplicates.
- **Backfill** — rerunning a pipeline over **historical** data (e.g. after a bug fix or a new metric).

## 4. Deep dive

### 4.1 Batch vs stream (the complement to Ch 40)

| | **Batch** (this chapter) | **Stream** ([Ch 40](ch40-stream-processing.md)) |
|---|------|--------|
| Input | **bounded** (a file, a day's data, a table) | **unbounded** (events forever) |
| When | scheduled / on demand (hourly, nightly) | continuous, real-time |
| Latency | minutes–hours | sub-second–seconds |
| Correctness | easy — all data present, just recompute | harder — windows, late data, watermarks |
| Reprocessing | natural — **just rerun** | replay the log (kappa) |
| Sweet spot | reports, ETL/ELT, ML training, big historical aggregates | dashboards, alerting, fraud, live features |

The key advantage of batch is **simplicity through completeness**: you have *all* the data for the period, so
you don't worry about late/out-of-order events — you just compute over the full, finite set, and if something
breaks, you **rerun the whole thing**. Reach for batch whenever the latency requirement is loose (hours is
fine) and the data is bounded; reach for stream only when real-time genuinely matters. **Don't stream what a
nightly batch job can compute** ([Ch 40](ch40-stream-processing.md)).

### 4.2 MapReduce: bring compute to the data

The problem MapReduce solved: how do you process a dataset too big for any one machine (petabytes), spread
across thousands of disks? The naive answer — copy the data to a powerful compute cluster — fails on physics:
moving petabytes over the network is impossibly slow and expensive ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)).
The insight: **move the computation to the data**, not the data to the computation. Run the code *on the
machines where the data already lives*; only the small intermediate results move.

```
MAP (parallel, local to data):        SHUFFLE (group by key, moves data):     REDUCE (per key):
  each node processes its data         records with the same key sent to        aggregate per key
  → emits (key, value) pairs           the same reducer                         → (key, result)

word count: map "the cat sat" → (the,1)(cat,1)(sat,1) ; shuffle groups all (the,*) ; reduce sums → (the,N)
```

- **Map:** each machine runs the map function on *its local* data in parallel, emitting `(key, value)` pairs.
  Massively parallel, no data movement.
- **Shuffle:** the system groups all values by key across machines (this *is* the expensive network step) —
  often the bottleneck.
- **Reduce:** each reducer aggregates all values for its keys.

Plus **fault tolerance for free**: if a machine dies mid-job, its tasks are **rerun** on another machine
(because map/reduce tasks are deterministic and re-runnable — idempotency, §4.5). At thousands-of-machines
scale, failures are constant ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md)'s "failure is
the steady state"), so a model that just reruns failed tasks is what makes petabyte-scale processing possible.
MapReduce (and its open-source form, **Hadoop**) launched the big-data era. Its limitation: every step writes
intermediate results **to disk**, so multi-stage and iterative jobs (like ML) are slow.

### 4.3 Spark: MapReduce, but in memory and general

**Apache Spark** kept MapReduce's ideas (data locality, shuffle, fault tolerance via re-execution) but fixed
its big weakness: it processes **in memory** and models jobs as a richer **DAG** of operations rather than
rigid map→reduce steps. For iterative algorithms (ML training, graph processing) and multi-stage pipelines,
this is **often 10–100× faster** because it doesn't write to disk between every step. Spark's abstractions
(RDDs → DataFrames/Datasets) and its SQL interface made distributed batch far more usable, and it became the
default large-scale batch (and micro-batch streaming, [Ch 40](ch40-stream-processing.md)) engine. It recovers
from failures by **recomputing** lost partitions from their lineage (the recorded sequence of operations) —
the same "deterministic re-execution" idea.

### 4.4 Data pipelines: ETL vs ELT and the warehouse/lakehouse

Batch processing in practice is mostly about **moving and shaping data** from operational systems (OLTP DBs,
[Ch 15](../04-data-foundations/ch15-relational-and-acid.md)) into analytics systems (OLAP warehouses) — and
the architecture has shifted:

```
ETL (old):  Extract → TRANSFORM (in a separate compute layer) → Load into warehouse (clean, shaped)
ELT (new):  Extract → Load RAW into warehouse/lake → TRANSFORM inside the warehouse (SQL/dbt)
```

- **ETL (Extract-Transform-Load):** transform data *before* loading it (in a separate processing layer). The
  traditional approach, from when warehouse storage/compute were expensive and you only loaded clean data.
- **ELT (Extract-Load-Transform):** load **raw** data into the warehouse/lake first, then transform it
  *inside* the warehouse using its (now cheap, elastic) compute (SQL, dbt). **The modern default**, because
  cloud warehouses (Snowflake/BigQuery) make storage cheap and compute elastic, so you keep raw data (replay/
  reprocess anytime) and transform on demand. ELT is more flexible (raw data preserved, transformations
  versioned and rerunnable) and is why **dbt** + a cloud warehouse is the dominant modern stack.

Where the data lands:
- **Data warehouse** (Snowflake, BigQuery, Redshift): structured, **columnar** storage optimized for OLAP
  analytical queries (scan/aggregate huge tables — [Ch 16–17](../04-data-foundations/ch16-storage-engines.md)
  columnar engines). **Separate from your OLTP database** — never run heavy analytics on the operational DB
  ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)'s OLTP/OLAP split).
- **Data lake** (object storage, [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)): cheap storage of raw/
  semi-structured data at any scale. **Lakehouse** (Databricks Delta Lake, Apache Iceberg/Hudi): adds table
  formats over the lake giving ACID-ish transactions, schema, and time travel — "warehouse features on
  cheap lake storage," converging the two.

A common organizing pattern is the **medallion architecture**: **bronze** (raw ingested data, immutable) →
**silver** (cleaned, conformed, deduplicated) → **gold** (business-level aggregates/marts for consumption).
Each layer is a batch transformation of the previous, giving clear lineage and reprocessability.

### 4.5 The discipline: idempotent, replayable, time-partitioned pipelines

This is the operational heart of the chapter, and where most real pipelines go wrong. Batch jobs **will fail**
partway (a bad input, an OOM, a downstream outage) and you **will need to rerun** them (after a fix, a
backfill, or a transient failure). So the cardinal rules:

- **Idempotent:** rerunning a job (or a step) must produce the **same correct result**, not duplicates.
  Achieve this by **overwriting a partition** rather than appending: a job that computes "2026-06-21's
  summary" should *replace* that day's output, so rerunning it is safe — vs appending, where a rerun
  double-counts. (The same idempotency lesson as [Ch 37](ch37-message-queues-and-brokers.md)/[Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md),
  applied to data.)
- **Partitioned by time:** structure data and jobs by time partition (per day/hour), so you can reprocess a
  *specific* partition independently — essential for **backfills** (rerun just the affected dates after a bug
  fix) without recomputing everything.
- **Replayable from raw:** keep the raw input (bronze layer / the log) so you can **recompute any derived
  output** from scratch (the "log is the source of truth" idea, [Ch 38](ch38-the-log-kafka.md), and the
  "derived data is rebuildable" idea, [Ch 30–31](../06-scaling-data/ch30-cdc-and-outbox.md)).
- **Deterministic where possible:** so reruns and the engine's failed-task re-execution produce consistent
  results.

> **The mantra:** *a batch pipeline you can't safely rerun is a liability.* Design every job so that running
> it twice is harmless — overwrite, don't append; partition by time; keep the raw source. This single
> discipline prevents the majority of data-pipeline disasters.

### 4.6 Orchestration: DAGs and Airflow

Real pipelines are **graphs of dependent steps**: extract from 5 sources → load → clean → join → aggregate →
publish, where each step depends on prior ones. An **orchestrator** models this as a **DAG** (Directed Acyclic
Graph), schedules runs, handles dependencies, retries failed tasks, and provides observability:

```mermaid
flowchart LR
    E1[extract orders] --> L[load to bronze]
    E2[extract users] --> L
    L --> C[clean → silver]
    C --> A[aggregate → gold]
    A --> P[publish report / refresh dashboard]
```

**Apache Airflow** (and Dagster, Prefect, dbt for the transform layer, cloud schedulers) is the dominant tool:
you define the DAG, dependencies, schedule, and retry policy; it runs tasks in order, reruns failures, and
surfaces failures/lineage. Good orchestration gives you **retries, backfills, alerting on failure, and
visibility** into a pipeline's health — turning a fragile pile of cron jobs into a managed, observable system
([Ch 48](../11-operate-secure-optimize/ch48-observability.md)). The combination — orchestrated DAGs +
idempotent time-partitioned jobs + ELT into a warehouse/lakehouse — is the modern data-engineering stack.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | A **cron job + a SQL query** (or a script) computes your reports/aggregates from the DB or a read replica. No Spark, no warehouse. Keep it simple. | Analytics queries contend with the operational DB; data outgrows a single-machine job; pipelines become fragile cron sprawl. |
| 🟡 **Growth** | 100s–1,000s req/s | Move analytics **off the OLTP DB** → a **cloud warehouse** (BigQuery/Snowflake) via **ELT** (load raw, transform with SQL/dbt); orchestrate with **Airflow**; make jobs **idempotent + time-partitioned**. | Data volume needing distributed compute (Spark); many interdependent pipelines; backfills; pipeline reliability/observability. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Distributed batch (**Spark**) for large transforms/ML; a **lakehouse** (Delta/Iceberg) over object storage; **medallion (bronze/silver/gold)** layering; robust orchestration with retries/backfills/alerting; CDC ([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)) feeding the lake. | Pipeline complexity/lineage, cost of compute/storage, data quality, latency vs the real-time needs that pull toward streaming. |
| 🔴 **Hyperscale** | global, millions QPS | Petabyte-scale batch (Spark/Hadoop-class) + streaming together; lakehouse as the central analytics store fed by CDC + events; data platform team owns pipelines, lineage, quality, and cost; kappa/lambda choices ([Ch 40](ch40-stream-processing.md)). | Data governance/lineage/quality at scale, compute/storage cost, balancing batch vs stream, organizational data ownership. |

## 6. Trade-offs & decision guide

- **Batch vs stream.** Batch = simple (complete data, just rerun), cheaper per unit, but high latency; stream
  = real-time but harder (windows/late data) and always-on. **Use batch unless you genuinely need real-time**
  ([Ch 40](ch40-stream-processing.md)). Many "real-time" requirements are actually fine as frequent batch.
- **ETL vs ELT.** ETL transforms before load (less raw storage, but you lose the raw data and transformations
  are rigid); ELT loads raw then transforms in-warehouse (keeps raw for replay, flexible, leverages cheap
  elastic compute). **ELT is the modern default** with cloud warehouses.
- **Warehouse vs lake vs lakehouse.** Warehouse = structured, fast OLAP, pricier; lake = cheap raw storage,
  needs processing; lakehouse = warehouse features on lake storage (the converging default). Choose by
  structure, cost, and query needs.
- **Idempotent/overwrite vs append.** Overwrite-a-partition pipelines are **safely rerunnable** (the right
  default); append pipelines are simpler until a rerun double-counts. **Always design for safe reruns.**
- **MapReduce/Hadoop vs Spark.** Hadoop MapReduce is disk-based and mostly legacy; **Spark** (in-memory, DAG,
  faster, friendlier) is the default for new distributed batch. Use managed Spark (Databricks/EMR/Dataproc)
  to avoid operating it.
- **Cron sprawl vs orchestration.** A pile of cron jobs is simple but fragile (no dependencies, retries,
  visibility); an orchestrator (Airflow) gives dependencies, retries, backfills, and observability — adopt it
  once pipelines have dependencies or matter.

**Decision guide:**
1. Loose latency (hours ok) + bounded data? → **batch** (a scheduled job). Real-time? → **stream**
   ([Ch 40](ch40-stream-processing.md)).
2. Analytics on operational data? → **don't query the OLTP DB** → **ELT into a warehouse/lakehouse**
   ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)).
3. Data too big for one machine / iterative ML? → **Spark** (managed). Small? → SQL/dbt in the warehouse.
4. Multiple dependent steps / backfills / reliability matters? → **orchestrate (Airflow/Dagster)**.
5. **Always:** make jobs **idempotent (overwrite-by-partition), time-partitioned, replayable from raw**.

## 7. Failure modes & war stories

- **Analytics melted the operational database.** A heavy nightly report ran directly against the production
  OLTP Postgres; its full-table scans locked rows and starved user traffic, causing latency spikes every
  night ([Ch 29](../06-scaling-data/ch29-polyglot-and-federation.md)). Moving analytics to a warehouse (ELT)
  isolated the two — the most common and valuable batch architecture move.
- **The non-idempotent append job double-counted.** A daily aggregation **appended** results; when it failed
  midway and was rerun, it appended the (partial-then-full) results **again**, double-counting revenue. Making
  it **overwrite the day's partition** made reruns safe. The defining batch-pipeline bug.
- **No backfill path.** A team fixed a bug in a metric's logic but had no way to reprocess historical data
  (no time-partitioning, raw data discarded) — so the past stayed wrong forever. Time-partitioned,
  replay-from-raw pipelines make **backfills** a routine rerun.
- **Cron-job spaghetti.** A web of interdependent cron jobs (job B assumed job A finished by 2am) silently
  broke when A ran long; B processed incomplete data and produced wrong reports, with no alerting. An
  orchestrator (explicit dependencies + retries + failure alerts) replaced the fragile cron timing
  assumptions.
- **Moved the data instead of the compute.** A naive pipeline pulled terabytes from storage to a single
  compute box to process — saturating the network and taking hours. Running the computation **where the data
  lived** (Spark on the cluster) cut it to minutes. Bring compute to the data.
- **ETL discarded raw data, then requirements changed.** An ETL pipeline transformed and loaded only the
  fields they thought they needed, discarding the raw source; when a new metric needed a discarded field,
  they couldn't recompute history. **ELT (keep raw)** preserves the ability to derive new views later.
- **Streamed what should've been batched (reprise).** A daily report was built as an always-on streaming job;
  it cost more and was more complex than a nightly Spark/SQL job, for a result nobody needed in real time
  ([Ch 40](ch40-stream-processing.md)). Match the paradigm to the latency need.

## 8. Summary & cheat sheet

- **Batch processing** operates on **bounded** data on a schedule — simpler than streaming because you have
  *all* the data (no windows/late-data worries) and can **just rerun**. It's where reports, ETL/ELT, ML
  training, and big historical aggregates live. **Use batch unless you truly need real-time.**
- **MapReduce** (→ Hadoop) launched big data with two ideas: **bring compute to the data** (don't move
  petabytes — map locally, shuffle by key, reduce) and **fault tolerance via re-running** failed tasks.
  **Spark** improved it with **in-memory**, DAG-based processing (10–100× faster for iterative/multi-stage),
  the modern default.
- **Pipelines** move data from OLTP → analytics. **ELT (load raw, transform in-warehouse)** has replaced
  **ETL** because cloud warehouses make storage cheap + compute elastic, preserving raw data for replay.
  Land it in a **warehouse** (OLAP, columnar — Snowflake/BigQuery) or **lakehouse** (cheap lake + table
  formats — Delta/Iceberg). **Always separate OLAP from OLTP.** Organize with **medallion (bronze→silver→
  gold)**.
- **The discipline:** pipelines must be **idempotent (overwrite-by-partition, not append), time-partitioned
  (enables backfills), and replayable from raw**. *A pipeline you can't safely rerun is a liability.*
- **Orchestrate** dependent steps as a **DAG** (Airflow/Dagster/dbt) for dependencies, retries, backfills,
  and observability — not fragile cron sprawl.

### Quick card

```
BATCH = bounded data, scheduled, simple (all data present → just RERUN). use unless you truly need real-time (Ch40).
MAPREDUCE: bring COMPUTE to the DATA (map local → shuffle by key → reduce) + fault tolerance = rerun failed tasks. SPARK = in-memory, DAG, 10–100× faster (modern default).
pipelines: ELT (load RAW → transform in-warehouse) > ETL (transform first). cloud warehouse (OLAP, columnar) or LAKEHOUSE (cheap lake + Delta/Iceberg). SEPARATE OLAP from OLTP. medallion: bronze(raw)→silver(clean)→gold(marts).
DISCIPLINE: idempotent (OVERWRITE partition, not append) · TIME-PARTITIONED (→ backfills) · replayable from raw. "can't safely rerun = liability."
orchestrate DAG (Airflow/Dagster/dbt): dependencies + retries + backfills + observability. not cron spaghetti.
```

## 9. Further reading

- Dean & Ghemawat, *"MapReduce: Simplified Data Processing on Large Clusters"* (Google, 2004) — the
  foundational paper.
- Zaharia et al., *"Resilient Distributed Datasets (Spark)"* (2012) — the Spark/RDD paper.
- *Designing Data-Intensive Applications*, Kleppmann — Ch. 10 ("Batch Processing") — MapReduce, dataflow
  engines, and the batch/stream relationship, definitively.
- *Fundamentals of Data Engineering* (Reis & Housley) — the modern pipeline/warehouse/lakehouse/ELT stack.
- Apache Spark, Airflow, dbt, and Delta Lake / Apache Iceberg documentation — the production tools.
- Next: Part IX ([Ch 42 — Rate Limiting & Throttling](../09-resilience/ch42-rate-limiting.md)) — resilience
  and traffic management, keeping systems up under stress.

---
_Part: VIII - Asynchronous & Event-Driven Systems | Prev: [Ch 40 — Stream Processing](ch40-stream-processing.md) | Next: [Ch 42 — Rate Limiting & Throttling](../09-resilience/ch42-rate-limiting.md) | [Index](../../README.md)_
