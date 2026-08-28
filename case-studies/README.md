# Part XII — Architecture Deep Dives

The capstone of *50 Shades of System Design*: the whole book applied to four real systems.
Reading the chapters teaches you the **moves**; these case studies teach you the **game** — how
the moves combine, conflict, and get traded off under real constraints.

## The four systems

| System | Signature challenge | Headline techniques |
|--------|--------------------|---------------------|
| [Reddit](reddit.md) | Deeply nested comment trees + vote-based ranking + bursty "hot" communities | Adjacency/materialized trees, precomputed rankings, heavy caching, Cassandra + Postgres |
| [Twitter / X](twitter-x.md) | Home-timeline **fan-out** and the **celebrity hot-key** problem | Fan-out-on-write vs on-read (hybrid), Redis timelines, the social graph |
| [Instagram](instagram.md) | Storing billions of photos/videos + feed generation on a famously lean team | Object storage + CDN, Postgres sharding, Cassandra feeds, simple stack |
| [YouTube](youtube.md) | Video **ingestion → transcoding → global delivery** + recommendations | Chunked upload, transcode pipelines, ABR streaming, CDN, Vitess, ML ranking |

## The common analysis template

Every case study follows the same 10-part structure so they're easy to compare:

1. **The problem domain** — what the product actually does.
2. **Scale & constraints** — the numbers: DAU/MAU, QPS, read:write ratio, storage, p99 targets.
3. **High-level architecture** — the box diagram.
4. **Data model & storage choices** — what lives where, and why.
5. **The defining problem & its solution** — the one signature challenge.
6. **Read & write paths** — a representative request traced end-to-end.
7. **Caching, feeds & fan-out** — serving hot data cheaply.
8. **Async & data pipelines** — queues, streams, analytics, ML, media.
9. **Failure handling, consistency & trade-offs** — what they gave up, on purpose.
10. **Lessons & chapter cross-references** — which chapters each system illustrates.

> ⚠️ **A note on sources.** These deep dives are based on public engineering blogs, conference
> talks, and papers. Big systems change constantly and details vary by era — we cite the *shape*
> of the architecture and the reasoning, not insider specifics. Where a system has evolved
> significantly (e.g. Twitter → X), we note the version we're describing.

---
*[← Book Index](../README.md)*
