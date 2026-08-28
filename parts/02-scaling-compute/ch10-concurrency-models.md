---
type: chapter
chapter: 10
part: "II - Scaling the Compute Tier"
title: "Concurrency Models & Connection Handling"
slug: concurrency-models
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [single-server-and-its-limits, vertical-vs-horizontal]
---

# Chapter 10 - Concurrency Models & Connection Handling

> **The one-line promise:** After this chapter you'll understand how one server handles thousands
> of simultaneous connections — thread-per-request vs event loops vs async/await vs
> coroutines — why blocking I/O is the enemy, and how to size pools so your service stays fast
> under load instead of collapsing.

---

## 1. Why this matters

Your load balancer ([Ch 8](ch08-load-balancing.md)) sends a server 5,000 concurrent connections.
What happens *inside* that one process determines whether it serves them smoothly at 5 ms each or
melts into a queue of timeouts. This is the **C10k problem** — historically, "how do we handle
10,000 concurrent connections on one machine?" — and its modern descendant **C10M** (ten million).
The answer shapes everything from which language/framework you pick to how many servers you need.

Here's the crux, and it ties straight back to [Chapter 6](ch06-single-server-and-its-limits.md):
most backend work is **I/O-bound** — the handler spends ~95% of its wall-clock time *waiting* on
the database, cache, or another service, doing nothing. If your concurrency model dedicates an
expensive OS thread (with megabytes of stack) to each request and lets it sit idle during that
wait, you waste enormous resources and cap your concurrency at a few thousand. If instead you let
one thread juggle thousands of waiting requests, the same box handles 100× the load. Choosing the
wrong model — or, more commonly, **blocking inside an async runtime** — is one of the most common
causes of a service that's mysteriously slow under load despite low CPU. This chapter makes that
visible.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain the **C10k problem** and why blocking I/O limits concurrency.
- [ ] Compare **thread-per-request**, **event loop**, **async/await**, and **coroutines/green threads**.
- [ ] Distinguish **concurrency** from **parallelism**, and **I/O-bound** from **CPU-bound** work.
- [ ] Describe how an **event loop** multiplexes thousands of connections on one thread.
- [ ] Size **thread/connection pools** with Little's Law and avoid pool exhaustion.
- [ ] Recognize the cardinal sin: **blocking the event loop**, and how to avoid it.

## 3. Core concepts

- **Concurrency vs parallelism** — *concurrency* is dealing with many things at once (structure);
  *parallelism* is doing many things at the same instant (execution, needs multiple cores). A
  single-threaded event loop is highly *concurrent* but not *parallel*.
- **Blocking vs non-blocking I/O** — a *blocking* call (`read()`) parks the thread until data is
  ready; a *non-blocking* call returns immediately and you're notified later when it's ready.
- **Thread-per-request** — assign each connection/request its own OS thread; the thread blocks
  during I/O. Simple to reason about; expensive per connection.
- **Event loop** — a single thread that registers interest in many sockets and processes whichever
  is ready, never blocking. Backed by OS readiness APIs (epoll/kqueue/IOCP).
- **Async/await** — language syntax that makes non-blocking, event-loop code *look* sequential; an
  `await` yields the thread back to the loop while waiting.
- **Coroutine / green thread (virtual thread)** — a lightweight, runtime-scheduled "thread" (Go
  goroutines, Java virtual threads, Erlang processes); you write blocking-style code, the runtime
  multiplexes thousands onto a few OS threads.
- **Thread/connection pool** — a fixed set of reusable workers/connections; bounds resource use and
  is sized via Little's Law ([Ch 3](../01-foundations/ch03-estimation-and-capacity.md)).
- **Backpressure** — pushing back when work arrives faster than it can be processed, instead of
  unbounded queuing ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)).

## 4. Deep dive

### 4.1 The core problem: idle threads waiting on I/O

A typical request handler:

```
read request        ~microseconds   (CPU)
query database      ~5 ms           (WAIT — thread idle)
call another svc    ~10 ms          (WAIT — thread idle)
serialize response  ~microseconds   (CPU)
```

Of ~15 ms wall-clock, the CPU works for *microseconds* and **waits for ~15 ms**. In
thread-per-request, that whole 15 ms an OS thread is allocated, holding ~1–8 MB of stack and a
scheduler slot, doing *nothing*. With 5,000 concurrent requests you'd need 5,000 threads ≈ several
GB of stack plus heavy context-switching overhead — and you hit a wall well before C10k. The waste
isn't CPU; it's **threads blocked on I/O**.

### 4.2 The four models

```mermaid
flowchart TB
    subgraph TPR["Thread-per-request"]
      direction LR
      t1["thread 1 → req A (blocks on DB)"]
      t2["thread 2 → req B (blocks on DB)"]
      t3["thread N → req N (blocks on DB)"]
    end
    subgraph EL["Event loop (1 thread)"]
      direction LR
      loop["loop: for each READY socket, run a bit, never block"]
    end
```

**1. Thread-per-request (blocking).**
*Examples:* classic Java servlets (pre–virtual-threads), Apache prefork, Ruby/PHP per-process
models, most "synchronous" frameworks.
*Pros:* simplest mental model — code reads top-to-bottom; a CPU-bound step naturally uses a core;
great for parallelism on multi-core.
*Cons:* each idle wait wastes a whole thread; memory and context-switch costs cap concurrency at
~thousands; expensive under high-concurrency I/O-bound load.

**2. Event loop (single-threaded, non-blocking).**
*Examples:* Node.js, nginx, Redis, Netty.
*Mechanism:* one thread asks the OS (via **epoll**/kqueue/IOCP) "which of these 10,000 sockets are
ready?" and processes only those, never blocking on any single one. While request A waits on the
DB, the loop services B, C, D…
*Pros:* one thread handles *tens of thousands* of concurrent connections with tiny memory; ideal
for I/O-bound workloads.
*Cons:* a single CPU-bound task (a big JSON parse, a tight loop, sync crypto) **blocks the entire
loop** and stalls *all* connections; needs extra threads/processes to use multiple cores.

**3. Async/await (event loop, made readable).**
*Examples:* Python asyncio, C#/.NET, Rust (Tokio), modern JS.
*Idea:* the same non-blocking event loop, but `async`/`await` syntax lets you write code that
*looks* sequential. `await db.query()` yields the thread back to the loop during the wait and
resumes when the result is ready.
*Pros:* event-loop efficiency without callback-hell.
*Cons:* **function coloring** — `async` is contagious up the call stack; and the cardinal sin
(§4.4) of calling a *blocking* function inside async code silently stalls the loop.

**4. Coroutines / green threads / virtual threads.**
*Examples:* Go goroutines, Java 21+ virtual threads, Kotlin coroutines, Erlang/Elixir processes.
*Idea:* you write plain blocking-style code; the **runtime** transparently parks a coroutine on I/O
and schedules another onto the OS thread. You get event-loop efficiency *with* thread-per-request
simplicity. Go can run *millions* of goroutines; Java virtual threads brought the same to the JVM,
making the old thread-per-request model viable at massive scale again.
*Pros:* simple sequential code + huge concurrency; runtime uses all cores (Go's M:N scheduler).
*Cons:* runtime complexity hidden from you (which occasionally leaks); still must avoid blocking the
*underlying* OS threads with un-cooperative native calls.

### 4.3 How the event loop actually multiplexes (epoll)

The magic that killed C10k was the OS moving from O(n) polling (`select`) to O(1) readiness
notification (**epoll** on Linux, **kqueue** on BSD/macOS, **IOCP** on Windows):

```
1. Register N sockets with the kernel once.
2. epoll_wait()  →  kernel returns ONLY the sockets that are now ready.
3. Process those, issue more non-blocking ops, loop.
```

So a single thread scales to huge connection counts because it never iterates over idle sockets and
never blocks on any one — it's woken only for *ready* work. This is why nginx and Redis serve
enormous concurrency on very few threads.

### 4.4 The cardinal sin: blocking the event loop

In any single-threaded-loop or async runtime, **one blocking call freezes everything**:

```python
# ❌ DISASTER in async code
async def handler(req):
    data = requests.get(url)        # SYNCHRONOUS/blocking — stalls the WHOLE loop
    result = heavy_cpu_parse(data)  # CPU-bound — also stalls the whole loop
    return result

# ✅ correct
async def handler(req):
    data = await aiohttp_get(url)        # non-blocking: yields to the loop
    result = await run_in_threadpool(heavy_cpu_parse, data)  # offload CPU work
    return result
```

While that blocking `requests.get` waits 200 ms, *every other connection on the loop is frozen* —
throughput craters and latency spikes for everyone, even though CPU is near idle. The symptom is
maddening: "low CPU, low traffic, but p99 is terrible." The rules:
- **Never call blocking I/O** inside an event loop — use the async client.
- **Offload CPU-bound work** to a worker thread/process pool so the loop stays responsive.
- This is why pure event-loop runtimes (Node) run a **cluster of processes** (one per core) to use
  all cores and isolate CPU work.

### 4.5 Sizing pools (Little's Law, again)

Whatever the model, you'll have **bounded pools** — worker threads, DB connections, HTTP clients.
Size them with `L = λ × W` from [Ch 3](../01-foundations/ch03-estimation-and-capacity.md):

```
required concurrency L = arrival rate λ × time-in-system W
e.g. 2,000 req/s × 10 ms DB time = 20 concurrent DB ops → pool ≈ 20 (+ headroom)
```

Two failure shapes from getting this wrong:
- **Pool too small** → requests queue waiting for a worker/connection; latency explodes; timeouts
  and retries pile on and the system spirals ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Pool too big** → you overwhelm the *downstream* (e.g. 5,000 app connections crush a database
  that handles ~200 — the **connection-count cliff** in
  [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)). Bigger is not safer.

The key counterintuition: the DB connection pool should usually be **small** (sized to what the DB
can actually run in parallel), even though the app handles thousands of concurrent requests. The
app's high concurrency and the DB's low concurrency are reconciled by the pool + a queue, not by
opening a connection per request.

### 4.6 Choosing a model

| Workload | Good fit | Why |
|----------|----------|-----|
| I/O-bound, high concurrency (typical web/API) | event loop / async / coroutines | threads would idle on I/O; multiplexing wins |
| CPU-bound (transcoding, ML, compression) | thread/process pool, parallelism | you need cores; an event loop just blocks |
| Mixed | coroutines (Go/virtual threads) or async loop **+** offload pool | sequential simplicity + offload CPU work |
| Simplicity-first, modest concurrency | thread-per-request (esp. with virtual threads) | easiest to write/debug; modern runtimes scale it |

Often the language *chooses for you*: Go/Elixir → coroutines; Node → event loop; Python/JS → async;
modern Java → virtual threads. The point is to understand what your runtime is doing so you don't
fight it (or block it).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Any model works; pick the simplest your stack offers. Thread-per-request is totally fine. Don't think about epoll. | Concurrency climbs; thread-per-request memory/context-switch costs or accidental loop-blocking start to bite. |
| 🟡 **Growth** | 100s–1,000s req/s | Use your stack's efficient model (async/coroutines) for I/O-bound paths; **size DB/HTTP pools with Little's Law**; offload CPU work. Watch for blocking-the-loop. | A blocking call or undersized pool causes latency cliffs under bursts; downstream (DB) connection limits. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Tuned async/coroutine services; bounded pools with backpressure and load shedding; CPU work isolated to worker fleets; per-core process clustering for event-loop runtimes. | Coordinating pool sizes across a fleet vs shared downstreams; tail latency from GC/loop stalls. |
| 🔴 **Hyperscale** | global, millions QPS (C10M) | Highly optimized event-driven servers (epoll/io_uring), zero-copy, kernel-bypass where it pays; per-core sharded architectures; concurrency is co-designed with the network stack. | Limits become syscalls, memory bandwidth, and the network stack itself; specialized engineering. |

## 6. Trade-offs & decision guide

- **Simplicity vs efficiency.** Thread-per-request is the easiest to write and debug but wastes
  resources on I/O waits. Event-loop/async is efficient but adds complexity (coloring, loop-blocking
  hazards). Coroutines/virtual threads aim to give *both* — and increasingly succeed.
- **Concurrency vs parallelism.** An event loop maxes concurrency on one core but needs
  multiple processes/threads for parallelism (multi-core). Coroutine runtimes (Go) do both; pick
  based on whether your bottleneck is I/O waits or CPU.
- **Pool size: throughput vs protecting downstreams.** Bigger pools admit more concurrency but can
  crush the database or exhaust memory. Size to the *downstream's* real capacity, not the app's
  demand; add backpressure rather than an unbounded pool.
- **Async everywhere vs targeted.** Making everything async has real cognitive cost (function
  coloring); some teams keep simple thread-per-request (now cheap with virtual threads) and reserve
  async for genuinely high-concurrency I/O paths.

**Decision guide:**
1. I/O-bound and high concurrency? → **event loop / async / coroutines**; never block the loop.
2. CPU-bound? → **thread/process pool**; use the cores; isolate from any event loop.
3. Want sequential code at scale? → **coroutines / virtual threads.**
4. **Always:** bound your pools, size them with Little's Law to the *downstream*, and add
   backpressure.

## 7. Failure modes & war stories

- **Blocking the event loop (the classic).** A Node/Python async service made a *synchronous* call
  (a blocking DB driver, a sync `JSON`/crypto, a `time.sleep`); under load, p99 latency exploded
  while CPU sat at 20%. Every blocked call froze *all* concurrent requests. The fix — use the async
  client / offload CPU work — often 10×'d throughput with no extra hardware.
- **Thread pool exhaustion + retry storm.** A thread-per-request service's pool filled because
  every thread was blocked on a slow downstream; new requests queued, clients timed out and
  *retried*, multiplying load, and the service spiraled into a full outage. Bounded pools + circuit
  breakers + load shedding ([Ch 43–44](../09-resilience/ch43-idempotency-retries-breakers.md)) are
  the cure.
- **The oversized connection pool.** An app scaled its DB pool to "be safe" (thousands of
  connections across many instances); the database, which could only usefully run ~200 queries in
  parallel, spent all its time context-switching and managing connections and fell over. **Smaller
  pool, fronted by a queue, was faster** — the connection-count cliff
  ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
- **One CPU task stalls a whole node.** An event-loop server occasionally parsed a huge payload
  inline; during those hundreds of milliseconds, the node accepted no other work and health checks
  even flapped. Offloading the parse to a worker pool restored responsiveness.
- **Virtual threads, real downstream.** A team moved to virtual threads expecting infinite
  concurrency, and instantly overwhelmed a downstream that had no such scaling — concurrency moved
  the bottleneck, it didn't remove it. You still need pools/limits at the boundaries.

## 8. Summary & cheat sheet

- The challenge (**C10k → C10M**) is handling many concurrent connections per box; the enemy is
  **threads blocked idle on I/O.**
- Most backends are **I/O-bound** ([Ch 6](ch06-single-server-and-its-limits.md)) → multiplexing
  models win.
- **Models:** thread-per-request (simple, heavy on I/O waits) · event loop (one thread, huge I/O
  concurrency, no parallelism alone) · async/await (event loop made readable) · coroutines/virtual
  threads (sequential code + massive concurrency, the modern sweet spot).
- The **event loop** uses **epoll/kqueue/IOCP** to process only *ready* sockets and never block — so
  one thread serves tens of thousands of connections.
- **Cardinal sin:** a **blocking call inside an event loop/async runtime** freezes *everything* —
  symptom is "low CPU, terrible p99." Use async clients; **offload CPU work** to a pool.
- **Concurrency ≠ parallelism:** event loops need multiple processes to use multiple cores;
  coroutine runtimes do both.
- **Size pools with Little's Law (`L = λ·W`) to the downstream's real capacity** — too small
  queues/times out, too big crushes the DB. Add **backpressure**, not unbounded queues.

### Quick card

```
I/O-bound + high concurrency → event loop / async / coroutines (NEVER block the loop)
CPU-bound → thread/process pool (use the cores; isolate from the loop)
event loop = 1 thread + epoll, processes only READY sockets, scales to 10k+ conns
async/await = event loop you can read top-to-bottom (beware function coloring)
coroutines/virtual threads = sequential code + millions of "threads" (Go, Java 21+)
pool size = λ·W sized to DOWNSTREAM capacity; small DB pool + queue beats huge pool
symptom "low CPU, high p99" = you blocked the loop
```

## 9. Further reading

- Dan Kegel, *"The C10K problem"* — the historical framing that launched event-driven servers.
- *The Tail at Scale* (Dean & Barroso) — why one stalled request (e.g. a blocked loop) poisons tail
  latency at fan-out scale.
- Go scheduler design docs / "Concurrency is not parallelism" (Rob Pike talk) — the coroutine model.
- JEP 444 (Java Virtual Threads) — bringing cheap thread-per-request back to the JVM.
- "Inside NGINX" (nginx blog) and Redis architecture docs — real event loops at scale.
- Next: Part III ([Ch 11–14](../03-edge-and-network/ch11-dns-anycast-discovery.md)) — the network
  and protocols that feed these connections; and
  [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md) on connection pooling at the DB.

---
_Part: II - Scaling the Compute Tier | Prev: [Ch 9 — Reverse Proxies, API Gateways & the BFF Pattern](ch09-reverse-proxies-and-gateways.md) | Next: [Ch 11 — DNS, Anycast & Service Discovery](../03-edge-and-network/ch11-dns-anycast-discovery.md) | [Index](../../README.md)_
