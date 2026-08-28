---
type: chapter
chapter: 31
part: "VI - Scaling the Data Tier"
title: "Search at Scale & Inverted Indexes"
slug: search-at-scale
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [indexing-deep-dive, cdc-and-outbox, polyglot-and-federation]
---

# Chapter 31 - Search at Scale & Inverted Indexes

> **The one-line promise:** After this chapter you'll understand the **inverted index** that powers
> every search engine, why `LIKE '%term%'` collapses at scale, how relevance ranking (TF-IDF/BM25)
> works, and how to run a search system (Elasticsearch) as a derived store kept in sync with your
> database — without it becoming a second, drifting source of truth.

---

## 1. Why this matters

"Add a search box" sounds trivial and is one of the most underestimated features in backend
engineering. The naïve implementation — `SELECT * FROM products WHERE name LIKE '%term%'` — works for a
demo and dies in production. A leading-wildcard `LIKE` **can't use a B-tree index**
([Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md)), so it **scans the entire table** for every
search; at a million rows it's seconds per query, and it gets linearly worse. Worse, it's *bad search*:
no relevance ranking (which result matters most?), no typo tolerance, no stemming ("running" should
match "run"), no multi-field scoring, no handling of synonyms or language. Users expect Google-quality
search and you've given them a slow substring match.

Real search is a different data structure and a different system. The **inverted index** — the same idea
as the index at the back of a book, mapping each *word* to the list of *documents* containing it — turns
"find documents containing these terms" from an O(n) scan into an O(1)-ish lookup, and it's the
foundation of every search engine from Lucene/Elasticsearch to Google. On top of it sits **relevance
ranking** (TF-IDF, BM25) that orders results by how well they match. And operationally, search is a
**derived store**: it's a copy of your data optimized for querying text, which means it inherits all of
Part VI's consistency challenges — you must keep it in sync with the source of truth (hello, CDC,
[Ch 30](ch30-cdc-and-outbox.md)) without letting it become a second, drifting database. This chapter
covers all three: the index, the ranking, and the operations.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain why **`LIKE '%term%'`** doesn't scale and what a real search system does instead.
- [ ] Describe the **inverted index** and the **analysis pipeline** (tokenization, normalization, stemming).
- [ ] Explain **relevance ranking** (TF-IDF and BM25) at a conceptual level.
- [ ] Describe how a search system scales: **sharding + replication** of the index.
- [ ] Run search as a **derived store** synced from the DB (CDC/indexing pipeline), not a source of truth.
- [ ] Decide between **Postgres full-text** and a **dedicated engine** (Elasticsearch/OpenSearch).

## 3. Core concepts

- **Inverted index** — a map from each **term** → a **posting list** of the documents (and positions)
  containing it. The inverse of a forward index (doc → its words).
- **Posting list** — the list of document IDs (often with term frequency/positions) for a given term.
- **Analysis / analyzer** — the pipeline that turns raw text into index terms: **tokenization** (split
  into words), **normalization** (lowercase, remove punctuation/accents), **stop-word** removal,
  **stemming/lemmatization** ("running"→"run"), synonyms.
- **Relevance ranking** — scoring how well a document matches a query; **TF-IDF** and its modern
  successor **BM25** are the classic algorithms.
- **TF-IDF** — term frequency × inverse document frequency: a term matters more if it appears often **in
  a doc** but is **rare across all docs**.
- **BM25** — the improved, saturating ranking function that is the modern default (Lucene/Elasticsearch).
- **Lucene** — the foundational Java search library; **Elasticsearch / OpenSearch / Solr** are
  distributed systems built on it.
- **Derived store** — search is a *copy* of your data optimized for querying; the database remains the
  source of truth ([Ch 29](ch29-polyglot-and-federation.md), [Ch 30](ch30-cdc-and-outbox.md)).

## 4. Deep dive

### 4.1 Why `LIKE '%term%'` collapses

A B-tree index ([Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md)) is sorted by the column's
*leading* characters, so it can serve `LIKE 'term%'` (prefix) but **not** `LIKE '%term%'` (leading
wildcard) — there's no way to seek to "contains term somewhere." So the database **scans every row**:
O(n) per query, seconds at scale, and it pins CPU. Beyond performance, `LIKE` gives you *substring
matching*, not *search*: searching "running shoes" won't match "shoe for runners," won't rank the best
result first, won't tolerate "runing," and treats "the" as significant. It's the wrong data structure
**and** the wrong semantics.

### 4.2 The inverted index

Flip the problem. Instead of "for each document, what words does it have?" (a forward index), build "for
each **word**, which documents have it?" — the **inverted index**:

```
Documents:
  doc1: "the quick brown fox"
  doc2: "the lazy brown dog"
  doc3: "quick brown foxes run"

Inverted index (term → posting list):
  brown  → [doc1, doc2, doc3]
  quick  → [doc1, doc3]
  fox    → [doc1, doc3]      (after stemming: foxes → fox)
  dog    → [doc2]
  lazy   → [doc2]
  run    → [doc3]            (running/run normalized)
  (stop word "the" usually dropped)
```

Now **"quick brown"** is answered by looking up `quick` → [doc1, doc3] and `brown` → [doc1, doc2, doc3]
and **intersecting** → [doc1, doc3] — two hash/sorted-list lookups and a merge, not a table scan. This is
exactly the back-of-the-book index: you don't read every page to find "mitochondria," you look it up.
The inverted index makes "find documents containing these terms" fast regardless of corpus size — it's
the single idea behind every search engine. (It's the same **GIN/inverted index** type from
[Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md), now the whole system.)

### 4.3 The analysis pipeline — what becomes a term

The index quality lives or dies in **analysis** — how raw text becomes terms. Both documents (at index
time) *and* queries (at search time) go through the **same analyzer** so they match:

```
"The Runners are Running!" 
  → tokenize:    ["The", "Runners", "are", "Running"]
  → lowercase:   ["the", "runners", "are", "running"]
  → stop words:  ["runners", "running"]            (drop "the", "are")
  → stem:        ["runner", "run"]                 (→ matches "run", "runs", "ran")
```

Steps:
- **Tokenization:** split text into tokens (words), handling punctuation, languages without spaces, etc.
- **Normalization:** lowercase, strip accents/punctuation, so "Café" matches "cafe".
- **Stop-word removal:** drop ultra-common words ("the", "is") that add noise (optional in modern engines).
- **Stemming / lemmatization:** reduce words to roots ("running/ran/runs"→"run") so related forms match.
- **Synonyms:** expand "tv" ↔ "television".

Getting analysis right (especially per-language) is most of what makes search *feel* good. The key rule:
**index-time and query-time analysis must match**, or your queries won't find the terms you indexed.

### 4.4 Relevance ranking: TF-IDF and BM25

A search for "brown" might match thousands of docs — **which come first?** That's **ranking**, and it's
what separates search from filtering. The classic intuition is **TF-IDF**:
- **Term Frequency (TF):** a doc mentioning "brown" 5 times is more about brown than one mentioning it
  once → higher score.
- **Inverse Document Frequency (IDF):** a term that's **rare across the whole corpus** is more
  discriminating than a common one. Matching "photosynthesis" tells you far more than matching "data" →
  rare terms score higher.
- **TF-IDF score** ≈ TF × IDF: reward terms frequent *in this doc* but rare *overall*.

**BM25** is the modern default (Lucene/Elasticsearch): same intuition, but with **saturation** (the 50th
occurrence of a word doesn't add as much as the 2nd) and **document-length normalization** (a match in a
short title counts more than the same match buried in a long document). Real ranking also blends **field
boosts** (title > body), **freshness**, **popularity**, and increasingly **vector/semantic similarity**
(embeddings for "meaning" search) — but BM25 over an inverted index is the workhorse you should
understand first.

### 4.5 Scaling a search system: sharding + replication

A search engine like Elasticsearch is itself a distributed data store and scales with the **same Part VI
techniques** ([Ch 26–27](ch26-replication.md)):
- **Sharding:** the index is split into **shards**, each a self-contained Lucene inverted index on a
  subset of documents. A query **scatter-gathers** across all shards and merges/re-ranks the top results
  (fan-out, [Ch 27](ch27-partitioning-and-sharding.md)). More shards = more documents and parallelism.
- **Replication:** each shard has **replicas** for HA and read throughput
  ([Ch 26](ch26-replication.md)) — and replicas serve queries, so they add search capacity too.
- **Near-real-time, not instant:** indexing isn't immediately searchable; documents become visible after
  a **refresh** (typically ~1s). Search is **eventually consistent** by design — fine for search, but
  know it (a just-created doc may not appear for a second).
- **Write vs query cost:** building the index is work (analysis + merging segments — Lucene uses an
  LSM-like segment-merge model, [Ch 16](../04-data-foundations/ch16-storage-engines.md)); choose shard
  count for your corpus size and query load (over-sharding wastes resources, under-sharding limits
  scale).

### 4.6 Search as a derived store — keep it in sync, don't let it drift

The critical architectural point, tying Part VI together: **your search engine is a derived store, not a
source of truth.** The database owns the data; Elasticsearch holds a *copy* optimized for text queries.
This means you must **keep it in sync** with the DB, and the naïve way is the dual-write trap from
[Ch 30](ch30-cdc-and-outbox.md):

```
❌ db.save(product); es.index(product)   # dual write → index drifts when es write fails
✅ db.save(product) → CDC/outbox → indexing pipeline → es.index(product)  # reliable, derived
```

Best practice:
- **Feed the index from the DB change log** (CDC/outbox, [Ch 30](ch30-cdc-and-outbox.md)) so every
  committed change reliably reaches the index and it **can't silently diverge** — the index is rebuilt
  from the source of truth.
- **Make the indexer idempotent** (re-index by document ID = upsert) so at-least-once delivery is safe
  ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Be able to rebuild the whole index from the DB** — since it's derived, you can blow it away and
  reindex (for mapping/analyzer changes, corruption, or bootstrapping a new cluster). This is a
  superpower of derived stores: the source of truth lets you recreate them.
- **Never treat search as the system of record** — it's eventually consistent, can be rebuilt, and isn't
  ACID. Query it for search; read/write authoritative data in the database.

This is exactly the [Ch 29](ch29-polyglot-and-federation.md)/[Ch 30](ch30-cdc-and-outbox.md) pattern made
concrete: one source of truth + a derived store synced via the change log.

### 4.7 Postgres full-text vs a dedicated engine

You don't always need Elasticsearch ([Ch 21](../04-data-foundations/ch21-choosing-a-datastore.md)'s
"Postgres until proven otherwise"):
- **Postgres full-text search** (`tsvector`/`tsquery` + a **GIN index**,
  [Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md)) gives you a real inverted index, stemming,
  and ranking **inside your existing database** — no separate system, no sync problem, transactionally
  consistent. Great for moderate corpora and "good enough" search. `pg_trgm` adds typo/fuzzy matching.
- **A dedicated engine (Elasticsearch/OpenSearch)** wins when you need: large scale, advanced relevance
  tuning, faceting/aggregations, complex multi-field queries, autocomplete/suggesters, geo, analytics on
  logs, or very high query throughput — at the cost of running and **syncing** a separate derived store.

The decision mirrors the whole book: start with the boring in-database option; adopt the specialized
system when a *measured* need (scale, relevance, features) justifies the operational and consistency
cost.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | `LIKE`/`ILIKE` or a trigram index works for tiny tables. Or **Postgres full-text (GIN)** — real search, no extra system. Don't stand up Elasticsearch yet. | `LIKE` scans as data grows; you need ranking/stemming/typo-tolerance Postgres FTS does more cheaply. |
| 🟡 **Growth** | 100s–1,000s req/s | **Postgres full-text + GIN** for most apps (stemming, ranking, in-DB consistency). Adopt a dedicated engine only if you hit its limits. | Relevance tuning, faceting, autocomplete, large corpus, or query volume exceed Postgres FTS. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Elasticsearch/OpenSearch** as a **derived store**, sharded + replicated, **fed by CDC/outbox** from the DB; idempotent reindexing; BM25 + field boosts; full reindex capability. | Index sync lag, scatter-gather tail latency, relevance/ML ranking complexity, cluster ops. |
| 🔴 **Hyperscale** | global, millions QPS | Large sharded search clusters; CDC pipelines feeding indexes globally; learned/semantic (vector) ranking; query/index separation; the index continuously rebuilt from the log. | Relevance at scale (ranking quality), index freshness vs cost, vector search infra, global distribution. |

## 6. Trade-offs & decision guide

- **`LIKE` vs a real index.** `LIKE '%x%'` is trivial but O(n) and semantically poor; an **inverted
  index** is the right structure for text search. Don't build search on `LIKE` beyond tiny tables.
- **Postgres FTS vs dedicated engine.** Postgres FTS = no extra system, transactionally consistent, good
  enough for many; a dedicated engine = scale, advanced relevance/features, at the cost of running and
  **syncing** a derived store. Start in-DB; graduate on measured need.
- **Search freshness vs indexing cost.** Real-time-ish indexing (near-real-time refresh) costs more;
  search is **eventually consistent** by design. Accept the ~1s window; don't expect read-your-writes
  from search.
- **Index sync: dual-write vs CDC.** Dual-writing to the DB and the index **drifts**; feed the index from
  the **change log (CDC/outbox)** for reliability — search is a derived store, treat it as one
  ([Ch 30](ch30-cdc-and-outbox.md)).
- **Relevance: simple BM25 vs ML ranking.** BM25 over an inverted index is the robust default; learned/
  semantic (vector) ranking improves quality but adds significant infra/complexity. Master BM25 first.

**Decision guide:**
1. Tiny table / simple needs? → `ILIKE`/trigram or **Postgres full-text (GIN)**.
2. Most apps needing real search (stemming, ranking) without huge scale? → **Postgres FTS** — no separate
   system, stays consistent.
3. Large scale / advanced relevance / faceting / autocomplete / log analytics? → **Elasticsearch/
   OpenSearch** as a **derived store**, **synced via CDC/outbox**, idempotent reindex, rebuildable from
   the DB.
4. **Never** treat search as the source of truth; **never** dual-write the index; **always** be able to
   reindex from the DB.

## 7. Failure modes & war stories

- **`LIKE '%term%'` table-scan meltdown.** A product search built on `LIKE` scanned the whole catalog per
  query; at a few hundred thousand rows it took seconds, pinned the DB CPU, and fell over under load.
  Moving to an inverted index (Postgres FTS, then Elasticsearch) made search sub-millisecond *and* better.
- **The drifting index (dual-write).** The app wrote products to Postgres and *separately* indexed them in
  Elasticsearch; whenever the ES call failed (or the process died between writes), the index diverged —
  search showed deleted items, missed new ones, and returned ghosts for days before anyone noticed.
  CDC-fed indexing from the DB log made the index a reliable, non-diverging derived view
  ([Ch 30](ch30-cdc-and-outbox.md)).
- **Analyzer mismatch.** Documents were indexed with stemming but queries weren't analyzed the same way,
  so searching "running" never matched the indexed "run" — search silently returned nothing for valid
  queries. **Index-time and query-time analysis must match.**
- **Search treated as a database.** A team stored authoritative data *only* in Elasticsearch (no DB
  backing); a mapping change required a reindex, a node failure lost recent writes (it's not ACID, and
  refresh isn't durable like a WAL commit), and they had no source to rebuild from. Search is a **derived,
  rebuildable** store — never the system of record.
- **Over-sharding a small index.** A modest corpus was split into hundreds of shards "for scale"; each
  query scatter-gathered across all of them with high overhead and worse latency than a few shards would
  give. Shard count must match corpus/query reality, not aspiration.
- **No reindex path.** A team needed to change the analyzer/mapping but had built no way to rebuild the
  index from the DB; they were stuck with a bad mapping in production. Because search is derived, **always
  keep a full-reindex-from-source capability.**

## 8. Summary & cheat sheet

- **`LIKE '%term%'` doesn't scale** (leading wildcard → full table **scan**, O(n)) and isn't real search
  (no ranking/stemming/typo tolerance). Search needs a different structure and system.
- The **inverted index** maps **term → posting list of documents** (the back-of-the-book index), turning
  "find docs containing these terms" into fast lookups + merges regardless of corpus size — the
  foundation of every search engine (Lucene/Elasticsearch).
- The **analysis pipeline** (tokenize → normalize → stop-words → **stem** → synonyms) decides what becomes
  a term; **index-time and query-time analysis must match.**
- **Relevance ranking:** **TF-IDF** (frequent in this doc × rare across corpus) → **BM25** (saturating +
  length-normalized, the modern default), plus field boosts/freshness/popularity/vectors.
- Search engines **scale via sharding (scatter-gather) + replication**, and are **near-real-time**
  (eventually consistent, ~1s refresh).
- **Search is a DERIVED store, not a source of truth:** keep it in sync by feeding it from the DB **change
  log (CDC/outbox)** ([Ch 30](ch30-cdc-and-outbox.md)) — **never dual-write** — make indexing
  **idempotent**, and **always be able to fully reindex from the DB**.
- **Start with Postgres full-text (GIN)** — real search, no extra system, transactionally consistent; move
  to **Elasticsearch/OpenSearch** on measured need for scale/relevance/features.

### Quick card

```
LIKE '%x%' = full table SCAN (leading wildcard can't use B-tree) + bad search. don't.
INVERTED INDEX: term → posting list of docs (back-of-book index). lookups+merge, not scan. powers all search engines.
analysis: tokenize → lowercase/normalize → stop-words → STEM → synonyms. index-time == query-time analyzer (or nothing matches).
ranking: TF-IDF (frequent in doc × rare in corpus) → BM25 (saturating + length-norm, modern default) + field boosts/freshness/vectors.
scale: SHARD (scatter-gather) + REPLICATE. near-real-time (~1s refresh, eventually consistent).
SEARCH = DERIVED store, NOT source of truth: feed via CDC/outbox (Ch30), NEVER dual-write, idempotent index, ALWAYS reindexable from DB.
start: Postgres full-text (GIN) → Elasticsearch/OpenSearch on measured need.
```

## 9. Further reading

- *Introduction to Information Retrieval*, Manning, Raghavan & Schütze (free online) — the definitive
  textbook on inverted indexes, analysis, and ranking (TF-IDF/BM25).
- Elasticsearch / OpenSearch "definitive guide" docs — analyzers, mappings, sharding, and relevance
  tuning in practice; the Lucene docs for the engine underneath.
- PostgreSQL full-text search and `pg_trgm` documentation — real in-database search.
- Robertson & Zaragoza, *"The Probabilistic Relevance Framework: BM25 and Beyond"* — the ranking function
  explained by its authors.
- Next: Part VII ([Ch 32 — CAP, PACELC & the Consistency Spectrum](../07-distributed-theory/ch32-cap-pacelc-consistency.md)) —
  the distributed-systems theory under everything in Part VI.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 30 — Change Data Capture, the Outbox & the Dual-Write Problem](ch30-cdc-and-outbox.md) | Next: [Ch 32 — CAP, PACELC & the Consistency Spectrum](../07-distributed-theory/ch32-cap-pacelc-consistency.md) | [Index](../../README.md)_
