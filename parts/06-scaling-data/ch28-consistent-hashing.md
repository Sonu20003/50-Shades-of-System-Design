---
type: chapter
chapter: 28
part: "VI - Scaling the Data Tier"
title: "Consistent Hashing"
slug: consistent-hashing
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [partitioning-and-sharding, distributed-caching]
---

# Chapter 28 - Consistent Hashing

> **The one-line promise:** After this chapter you'll understand why `hash(key) mod N` is a trap that
> reshuffles your entire dataset whenever you add a node, how the **hash ring** fixes it by moving only
> ~1/N of keys, and how **virtual nodes** keep the load even — the algorithm under sharded caches,
> Cassandra, DynamoDB, and load balancers.

---

## 1. Why this matters

Every system that distributes keys across nodes — a sharded cache ([Ch 25](../05-caching/ch25-distributed-caching.md)),
a partitioned database ([Ch 27](ch27-partitioning-and-sharding.md)), a load balancer routing by key
([Ch 8](../02-scaling-compute/ch08-load-balancing.md)) — has to answer one question billions of times a
second: *which node owns this key?* The obvious answer, `hash(key) mod N`, works perfectly **until the
number of nodes changes** — and then it detonates. Add one node (N → N+1) and the modulo result changes
for **almost every key**, so almost all your data is suddenly assigned to a *different* node. For a
cache, that means a near-total cold-cache event (the avalanche from [Ch 25](../05-caching/ch25-distributed-caching.md))
that stampedes your database into the ground. For a sharded store, it means rebalancing essentially the
entire dataset at once — hours or days of thrash.

This is not a rare edge case; nodes are added and removed constantly (autoscaling, failures, deploys).
**Consistent hashing** is the elegant fix that the Dynamo paper made famous: a scheme where
adding/removing a node remaps only **~1/N of keys** instead of nearly all of them. It's one of those
rare ideas that's simple enough to draw on a napkin and important enough to be load-bearing in
essentially every large distributed data system. This chapter builds it from the failure of modulo
hashing up through the hash ring and virtual nodes, so you understand not just *what* it does but *why
every distributed store reached for it.*

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain precisely why **`hash(key) mod N`** remaps almost all keys when **N** changes.
- [ ] Describe the **hash ring** and how keys are assigned by walking clockwise to the next node.
- [ ] Show that adding/removing a node moves only **~1/N of keys**.
- [ ] Explain why **virtual nodes (vnodes)** are needed to keep load and rebalancing even.
- [ ] Name where consistent hashing is used (caches, Cassandra/Dynamo, load balancers) and its limits.
- [ ] Contrast it with alternatives: **rendezvous hashing** and **fixed-partition** schemes.

## 3. Core concepts

- **Hash function** — maps a key to a number in a large space (e.g. 0 to 2³²−1) uniformly.
- **`mod N` (modulo) hashing** — assign `key → hash(key) mod N` where N = node count; simple but
  unstable under N changes.
- **Consistent hashing** — map both **keys and nodes** onto the same circular hash space (the **ring**);
  a key belongs to the next node clockwise. Adding/removing a node affects only its neighbors.
- **Hash ring** — the circular keyspace (0 … max wrapping back to 0) onto which nodes and keys are
  placed.
- **Virtual node (vnode / token)** — multiple ring positions per physical node, to smooth out
  distribution and rebalancing.
- **Rebalancing** — moving the keys affected when a node joins/leaves (only the affected arc).
- **Rendezvous (HRW) hashing** — an alternative: for each key, compute `hash(key, node)` for all nodes
  and pick the highest; also moves ~1/N on change, no ring needed.

## 4. Deep dive

### 4.1 Why `mod N` detonates

Say you have 3 cache nodes and assign `node = hash(key) mod 3`:

```
key "user42"  hash=100 → 100 mod 3 = 1 → node 1
key "user99"  hash=205 → 205 mod 3 = 1 → node 1
...
Add a 4th node (N: 3 → 4). Now node = hash(key) mod 4:
key "user42"  100 mod 4 = 0 → node 0   (moved!)
key "user99"  205 mod 4 = 1 → node 1   (stayed)
```

The arithmetic guarantees disaster: changing the divisor changes the remainder for **~(N−1)/N of all
keys** — for a 3→4 change, ~75% of keys move; in general, adding one node to a large cluster relocates
**nearly 100%** of keys. For a cache that's a total cold-start (avalanche,
[Ch 25](../05-caching/ch25-distributed-caching.md)); for a sharded DB it's a full-dataset reshuffle.
Modulo hashing distributes *evenly* but is catastrophically *unstable*. We need a scheme that's both
even **and** stable under membership changes.

### 4.2 The hash ring

The insight: instead of mapping keys to **node indices** (which shift when N changes), map **both keys
and nodes onto the same circular hash space**, and let geometry decide ownership.

```
        0 / 2^32
           ●  Node A (pos 10)
        ╭──┴──╮
   key k3→  ●         ● ← Node B (pos 120)
        │  (ring)     │
   Node C ●         ● ← key k1 (pos 200) → owned by next node clockwise
   (pos 300)╰──┬──╯
              ● key k2 (pos 250)

Rule: a key is owned by the FIRST node clockwise from the key's position.
  k1 (200) → Node C (300)   k2 (250) → Node C (300)   k3 (~5) → Node A (10)
```

- Hash each **node** to a position on the ring (e.g. `hash(node_id)`).
- Hash each **key** to a position the same way.
- A key is owned by the **next node clockwise** from its position.

Now watch what happens when membership changes:

**Add a node** at position P: it takes over only the keys in the arc *between P and the previous node
clockwise* — i.e. keys that used to belong to P's clockwise successor. **Every other key stays put.**
Only the keys in that one arc — roughly **1/N of the keyspace** — move.

**Remove a node:** its keys go to the next node clockwise; again only **~1/N** of keys move, and only
to one neighbor. Everything else is unaffected.

That's the whole magic: **a node join/leave is a *local* event on the ring, touching only ~1/N of
keys**, versus modulo's global reshuffle. (Lookup is O(log N) with a sorted structure of node positions
+ binary search.)

### 4.3 The catch: uneven distribution → virtual nodes

Naïve consistent hashing has two problems, both from placing each physical node at **one** random ring
position:
1. **Uneven load:** random placement means the arcs between nodes are uneven, so some nodes own much
   larger arcs (more keys/traffic) than others — load skew.
2. **Uneven rebalancing on failure:** when a node dies, *all* of its keys dump onto its single clockwise
   neighbor, doubling that neighbor's load (a mini hot spot / cascading failure risk).

The fix: **virtual nodes (vnodes / tokens).** Place each physical node at **many** positions on the ring
(say 100–200 vnodes per node) by hashing `node_id#1`, `node_id#2`, …:

```
Without vnodes: A───────B──C  (A owns a huge arc → skew; if B dies, C gets all of B)
With vnodes:    A B C A C B A B A C B C ...  (interleaved; each node = many small arcs)
```

Now:
- **Even distribution:** many small arcs per node average out (law of large numbers) → balanced load
  even with few physical nodes.
- **Even rebalancing:** when a node leaves, its many small arcs are scattered, so its load is absorbed
  by **many** nodes, not one — no single neighbor gets slammed.
- **Heterogeneous capacity:** give a bigger machine *more* vnodes to take proportionally more load.

Virtual nodes are what make consistent hashing *practical*; essentially every real implementation uses
them (Cassandra calls them "vnodes/tokens," Dynamo uses tokens, Redis Cluster uses 16,384 fixed hash
slots assigned to nodes — a closely related "fixed partition" idea).

### 4.4 Replication on the ring

Consistent hashing also gives **replica placement** for free: store each key on the **next K nodes
clockwise** (the "preference list" in Dynamo). So a key's N replicas are the K distinct physical nodes
following its position — naturally spreading replicas and making it easy to find them on read/write
(quorums, [Ch 36](../07-distributed-theory/ch36-quorums-and-crdts.md)). This is how Cassandra/Dynamo
combine partitioning *and* replication ([Ch 26](ch26-replication.md), [Ch 27](ch27-partitioning-and-sharding.md))
on one elegant structure.

### 4.5 Where it's used — and its limits

**Used by:**
- **Distributed caches:** Memcached client sharding, Redis Cluster (hash slots) — avoids the cache
  avalanche on node changes ([Ch 25](../05-caching/ch25-distributed-caching.md)).
- **Wide-column / KV stores:** Cassandra, DynamoDB, Riak, ScyllaDB — partitioning + replication on the
  ring ([Ch 20](../04-data-foundations/ch20-nosql-landscape.md)).
- **Load balancers / CDNs:** consistent-hash load balancing to send a given key/session to the same
  backend (cache locality, sticky-ish routing) — nginx, Envoy ring-hash
  ([Ch 8](../02-scaling-compute/ch08-load-balancing.md), [Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)).

**Limits (it's not magic):**
- **It distributes keys, not load-within-a-key.** A **hot key** is still one key on one node
  ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md), [Ch 25](../05-caching/ch25-distributed-caching.md));
  consistent hashing doesn't help — you need caching/key-splitting.
- **Key skew** (many keys with the same/correlated value) can still imbalance even with vnodes.
- **Range queries** are lost (keys are scattered by hash) — same trade-off as hash partitioning
  ([Ch 27](ch27-partitioning-and-sharding.md)).
- **Bounded-load variants** exist (consistent hashing *with bounded loads*) when you must cap any one
  node's share.

### 4.6 An alternative: rendezvous (HRW) hashing

Worth knowing: **rendezvous hashing** achieves the same "only ~1/N moves" property *without a ring*. For
a key, compute `hash(key, node)` for **every** node and pick the node with the highest value. Add/remove
a node and only the keys whose top choice was (or becomes) that node move — again ~1/N. It's simpler to
reason about and naturally handles weights, at the cost of O(N) per lookup (fine for small N, e.g.
picking among a handful of cache servers). Many systems use HRW where N is small and the ring where N is
large.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | One node — no distribution, no hashing decision. (If you have a tiny fixed set of cache nodes, even `mod N` is survivable since N rarely changes.) | The moment you add/remove a node, `mod N` reshuffles everything (cold cache / reshard). |
| 🟡 **Growth** | 100s–1,000s req/s | Use a client/library that does **consistent hashing** for your sharded cache so scaling the cache fleet doesn't avalanche the DB. Vnodes on by default. | Uneven load with few nodes (need enough vnodes); hot keys still concentrate. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Consistent hashing (with vnodes) underpins your sharded cache and/or datastore; replica placement via the ring; node add/remove moves only ~1/N. Hot keys handled separately. | Hot-key skew; rebalancing throughput; cross-region ring topology; bounded-load needs. |
| 🔴 **Hyperscale** | global, millions QPS | Ring-based partitioning + replication across huge fleets (Cassandra/Dynamo-class); fixed-slot schemes (Redis Cluster); weighted vnodes for heterogeneous hardware; automated, incremental rebalancing. | Skew at scale, hot keys, and rebalancing storms; the ring is necessary but not sufficient — modeling still matters. |

## 6. Trade-offs & decision guide

- **Consistent hashing vs `mod N`.** `mod N` is simpler and evenly distributes, but **catastrophically
  unstable** under membership changes (≈all keys move). Consistent hashing moves only **~1/N** on change
  — use it whenever the node set can change (i.e. almost always at scale).
- **Vnodes: evenness vs metadata/overhead.** More vnodes = more even distribution and smoother
  rebalancing, but more ring metadata and bookkeeping. Hundreds per node is typical; it's a knob, not a
  binary.
- **Ring vs rendezvous (HRW).** Ring scales to large N (O(log N) lookup) and gives easy replica
  placement; HRW is simpler and weight-friendly but O(N) per lookup — prefer HRW for small N, the ring
  for large N.
- **Ring vs fixed partitions (hash slots).** Pre-creating a fixed number of partitions (e.g. Redis
  Cluster's 16,384 slots, Elasticsearch shards) and assigning them to nodes is a simpler cousin: you
  move whole partitions, not arcs. Easier to operate; less flexible than arbitrary ring positions. Both
  avoid the `mod N` trap.
- **It solves distribution, not hot keys or range scans.** Don't expect consistent hashing to fix a hot
  key (one key = one node) or enable range queries (keys are scattered) — those need other tools.

**Decision guide:**
1. Distributing keys across nodes where the node set can change? → **consistent hashing (with
   vnodes)** — never bare `mod N`.
2. Small, fixed-ish node set? → **rendezvous (HRW)** is simpler and fine.
3. Want operational simplicity? → **fixed hash-slot partitions** (Redis-Cluster style).
4. Need replica placement too? → use the **next K nodes clockwise** on the ring.
5. Hot key or range queries? → consistent hashing won't help — use **caching/key-splitting** or a
   **range** scheme respectively.

## 7. Failure modes & war stories

- **The `mod N` cache avalanche.** A team scaled their Memcached fleet by adding nodes with
  `hash % N` client sharding; the change remapped almost every key, the cache went effectively cold,
  and the stampede of misses took down the database ([Ch 25](../05-caching/ch25-distributed-caching.md)).
  Switching the client to **consistent hashing** made future node changes move only ~1/N of keys —
  no avalanche. The canonical reason consistent hashing exists.
- **Skew without vnodes.** An early consistent-hashing setup placed each node at a single ring position;
  by bad luck two nodes landed close together, leaving one node owning a huge arc (and far more
  traffic), while another barely worked. Adding **virtual nodes** evened the distribution immediately.
- **Cascading failure from single-position nodes.** Without vnodes, when one node died, *all* its keys
  dumped onto its single clockwise neighbor, which then overloaded and *also* fell over, dumping onto
  the next — a cascade. Vnodes scatter a failed node's load across many nodes, preventing the cascade.
- **Hot key blamed on the hash.** A celebrity key overwhelmed one node and the team kept re-tuning the
  hashing, assuming "bad distribution." But it was **one key on one node** — no hashing scheme splits a
  single key. Caching it locally + splitting the counter fixed it
  ([Ch 22](../04-data-foundations/ch22-data-modeling-for-scale.md)).
- **Too few vnodes for heterogeneous hardware.** A cluster mixed big and small machines but gave every
  node the same vnode count; the small machines got the same load as the big ones and saturated.
  Weighting vnodes by capacity rebalanced it.

## 8. Summary & cheat sheet

- **`hash(key) mod N` is a trap:** changing N (add/remove a node) remaps **~(N−1)/N of all keys** — a
  near-total reshuffle → cache avalanche / full reshard. Even distribution, catastrophic instability.
- **Consistent hashing** maps **keys and nodes onto one circular hash space (the ring)**; a key is owned
  by the **next node clockwise.** Adding/removing a node is a **local** event touching only **~1/N of
  keys** — the whole point.
- Naïve single-position rings have **uneven load** and **cascading rebalancing**; **virtual nodes
  (vnodes)** — many ring positions per physical node — fix both (even distribution + load scattered on
  failure + capacity weighting). Real systems always use them (or fixed hash slots).
- The ring gives **replica placement for free** (next K nodes clockwise → Dynamo "preference list"),
  combining partitioning + replication.
- **Used by** distributed caches (Redis Cluster slots, Memcached client), Cassandra/DynamoDB/Riak, and
  consistent-hash load balancers. **Alternative:** **rendezvous (HRW)** hashing — same ~1/N property, no
  ring, O(N) lookup, great for small N.
- **Limits:** it distributes *keys*, not load **within** a key (a **hot key** is still one node), and it
  **loses range queries** (keys scattered). Use other tools for those.

### Quick card

```
hash % N → changing N remaps ~(N-1)/N keys → cache AVALANCHE / full reshard. NEVER for changeable node sets.
CONSISTENT HASHING: put keys + nodes on a RING; key → next node CLOCKWISE. add/remove node moves only ~1/N keys (local!).
VIRTUAL NODES (vnodes): many ring positions per node → even load + failed node's load SCATTERED (no cascade) + capacity weighting. always use.
replica placement = next K nodes clockwise (Dynamo preference list) → partition + replicate on one ring
used by: Redis Cluster (16384 slots) · Cassandra/Dynamo/Riak · ring-hash load balancers
alt: RENDEZVOUS/HRW (hash(key,node), pick max) — same ~1/N, no ring, O(N) lookup, good for small N
LIMITS: distributes keys NOT load-in-a-key (hot key = 1 node) · no range queries (scattered)
```

## 9. Further reading

- Karger et al., *"Consistent Hashing and Random Trees"* (1997) — the original paper (built for web
  caching).
- The Dynamo paper (Amazon, 2007) — consistent hashing + vnodes + preference lists in a real system;
  the most influential application.
- Thaler & Ravishankar, *"Rendezvous (HRW) Hashing"* (1998) — the ring-free alternative.
- "Consistent Hashing with Bounded Loads" (Mirrokni et al., Google) — capping any node's share.
- Redis Cluster spec (hash slots) and Cassandra's vnode/token docs — production variants.
- Next: [Ch 29 — Polyglot Persistence & Database Federation](ch29-polyglot-and-federation.md), splitting
  data by *function* across different stores.

---
_Part: VI - Scaling the Data Tier | Prev: [Ch 27 — Partitioning & Sharding](ch27-partitioning-and-sharding.md) | Next: [Ch 29 — Polyglot Persistence & Database Federation](ch29-polyglot-and-federation.md) | [Index](../../README.md)_
