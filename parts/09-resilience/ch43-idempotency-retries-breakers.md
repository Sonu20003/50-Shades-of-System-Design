---
type: chapter
chapter: 43
part: "IX - Resilience & Traffic Management"
title: "Idempotency, Retries, Timeouts & Circuit Breakers"
slug: idempotency-retries-breakers
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [rate-limiting, message-queues-and-brokers, cap-pacelc-consistency]
---

# Chapter 43 - Idempotency, Retries, Timeouts & Circuit Breakers

> **The one-line promise:** After this chapter you'll be able to make calls that fail safely — set
> **timeouts** so a slow dependency can't hang you forever, **retry** transient failures without causing
> a storm (backoff + jitter), make operations **idempotent** so retries don't double-charge, and use
> **circuit breakers** to stop hammering a dead dependency — the patterns that keep one failure from
> cascading into an outage.

---

## 1. Why this matters

In a distributed system, **every network call can fail**, hang, or partially succeed — and at scale,
*constantly* ([Ch 1](../01-foundations/ch01-discipline-of-system-design.md): failure is the steady state).
The naïve response to failure — "just retry it" — is one of the most dangerous instincts in engineering,
because done wrong it turns a small problem into a catastrophe. Picture a downstream service getting slow
under load. Its callers' requests start timing out, so they **retry**. The retries *add* load to the
already-struggling service, making it slower, causing *more* timeouts, causing *more* retries — a
**retry storm** that drives the service from "degraded" to "completely dead," and often takes its callers
down with it (their threads pile up waiting). This **cascading failure** — where one slow component brings
down the whole system through well-intentioned retries — is behind a huge fraction of large-scale outages.

This chapter is the toolkit for calling unreliable dependencies *safely*, and the patterns must be used
**together** because each fixes a flaw the others would otherwise create. **Timeouts** stop you waiting
forever on a hung call. **Retries** recover from transient blips — but only with **backoff + jitter** to
avoid the storm. **Idempotency** makes retries *safe* (a retried "charge the card" must not charge twice —
recall at-least-once delivery, [Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)).
**Circuit breakers** detect a persistently failing dependency and **stop calling it** entirely for a while,
giving it room to recover and **failing fast** instead of piling on. Together they're the difference
between "a dependency had a bad minute" and "we had a four-hour outage." This is the most operationally
important chapter in the resilience part.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Set **timeouts** correctly (and explain why "no timeout" is a latent outage).
- [ ] Retry **safely**: which errors to retry, **exponential backoff + jitter**, and bounded attempts.
- [ ] Explain the **retry storm / cascading failure** and how backoff/jitter/breakers prevent it.
- [ ] Make operations **idempotent** (idempotency keys, dedup, natural idempotency) so retries don't duplicate effects.
- [ ] Implement a **circuit breaker** (closed/open/half-open) and explain fail-fast.
- [ ] Combine timeouts + retries + idempotency + breakers + (preview) bulkheads into a coherent resilience strategy.

## 3. Core concepts

- **Timeout** — a maximum time to wait for an operation before giving up; prevents indefinite hangs.
- **Retry** — re-attempting a failed operation, hoping the failure was **transient**.
- **Transient vs permanent failure** — *transient* (timeout, 503, connection reset, throttle) may succeed
  on retry; *permanent* (400 bad request, 404, auth failure) won't — don't retry it.
- **Exponential backoff** — increasing the wait between retries (1s, 2s, 4s, …) to reduce load on a
  struggling dependency.
- **Jitter** — adding randomness to backoff so many clients don't retry in **synchronized** waves (the
  thundering herd, [Ch 8](../02-scaling-compute/ch08-load-balancing.md)).
- **Idempotency** — an operation that produces the **same result** whether applied once or many times; makes
  retries safe.
- **Idempotency key** — a unique client-supplied ID for a request so the server can detect and dedup
  retries.
- **Circuit breaker** — a stateful wrapper that **stops calling** a failing dependency after a failure
  threshold (states: **closed** = normal, **open** = blocked/fail-fast, **half-open** = testing recovery).
- **Cascading failure** — one component's failure propagating (often via retries/resource exhaustion) to
  take down others.

## 4. Deep dive

### 4.1 Timeouts: the absence of a timeout is a bug

Every call to a dependency (DB, cache, another service, an API) **must have a timeout.** Without one, a hung
dependency causes the caller to wait **forever** — and since each waiting request holds a thread/connection
([Ch 10](../02-scaling-compute/ch10-concurrency-models.md), [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)),
those resources pile up until the **caller** exhausts its pool and dies too. **One hung dependency takes
down its callers** purely through unbounded waiting — this is the most common way failures cascade.

Setting timeouts well:
- **Base it on the dependency's latency distribution** — e.g. a bit above p99 ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)).
  Too short → you give up on calls that would have succeeded (false failures); too long → you hold resources
  during a hang. Tune to the real latency.
- **Budget timeouts down the call chain.** If your request has a 1s SLA and calls service A which calls B,
  the timeout for B must be *less* than A's, which is less than the overall budget — or an inner slow call
  blows the outer deadline. Propagate a **deadline** (remaining time) down the chain so nobody waits past the
  point of usefulness.
- **Separate connection timeout from read timeout** — failing to connect (fast) vs a slow response (the
  read) are different; set both.

### 4.2 Retries: recover from transient failures — without the storm

Retries are powerful for **transient** failures (a momentary blip, a timeout, a 503, a dropped connection) —
and dangerous if done naively. Three rules make retries safe:

**1. Retry only transient/retryable errors.** A 500/503/timeout/connection-reset *might* succeed on retry; a
400 (bad request), 401/403 (auth), 404, or validation error **won't** — retrying them wastes resources and
amplifies load for nothing. Retry the retryable; fail fast on the rest.

**2. Exponential backoff + jitter.** Don't retry immediately or at a fixed interval — that just hammers a
struggling dependency. **Back off exponentially** (wait 1s, then 2s, 4s, 8s…) to reduce pressure, and add
**jitter** (randomize the delay) so that thousands of clients that all failed at the same instant don't all
retry at the *same* instant (a synchronized **thundering herd** that re-overloads the dependency).

```
no jitter:   all clients retry at t+1, t+2, t+4 → synchronized waves SLAM the dependency
with jitter: each waits a RANDOM time around the backoff → load spreads out, dependency recovers
```
AWS's recommended approach is **"full jitter"**: `sleep = random(0, base * 2^attempt)`. Jitter is not
optional at scale — synchronized retries are how a recovering service gets knocked back down.

**3. Bound the attempts.** Cap retries (e.g. 3 attempts) and give up gracefully — infinite retries turn a
permanent failure into a permanent load source. Beyond the cap, fail (or route to a DLQ for async work,
[Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)).

> **The retry storm, precisely:** a dependency slows → callers time out → callers retry → retries add load →
> dependency slows more → more timeouts → more retries → collapse. **Backoff + jitter + bounded attempts +
> circuit breakers (§4.4)** are the combined defense. Also beware **retry amplification** in a deep call
> chain: if each of 4 layers retries 3×, a single user request can become 3⁴ = 81 calls to the bottom
> service — so generally **retry at one layer** (often the edge/closest to the user), not every layer.

### 4.3 Idempotency: making retries safe

Here's the trap retries create: if you retry "charge the customer $50" because the first attempt **timed
out**, did the first one actually go through? You don't know — the timeout means you didn't get a response,
but the charge **may have succeeded** and just the response was lost. Retrying blindly **double-charges**.
This is the at-least-once problem ([Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)) at
the request level, and the fix is **idempotency**: design the operation so that doing it twice has the
**same effect** as doing it once.

Ways to achieve idempotency:
- **Idempotency keys (the standard for APIs).** The client generates a unique key per logical operation and
  sends it (e.g. `Idempotency-Key: <uuid>`); the server records processed keys, and if it sees a key it's
  already handled, it **returns the original result instead of re-executing**. Stripe's API is the canonical
  example — every charge takes an idempotency key, so retrying a timed-out charge is safe.
- **Natural idempotency.** Some operations are inherently idempotent: `SET balance = 100` (vs `balance +=
  50`), `DELETE user 42`, `PUT` (replace). Prefer idempotent formulations where you can.
- **Dedup on a unique business key.** Reject/ignore a second insert with the same order ID / payment ID
  (a `UNIQUE` constraint, [Ch 15](../04-data-foundations/ch15-relational-and-acid.md), or an upsert).
- **Conditional operations.** `UPDATE ... WHERE status = 'pending'` so a retry after the first success is a
  no-op ([Ch 18](../04-data-foundations/ch18-transactions-and-isolation.md)).

**Idempotency is the prerequisite that makes retries safe at all.** Before you add retries to any operation
with side-effects (payments, orders, sending), make it idempotent — otherwise retries silently duplicate
effects. This is the same lesson as message consumers ([Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)),
sagas ([Ch 35](../07-distributed-theory/ch35-distributed-transactions.md)), and CDC
([Ch 30](../06-scaling-data/ch30-cdc-and-outbox.md)): **at-least-once + idempotency = exactly-once effect.**

### 4.4 Circuit breakers: stop calling a dead dependency

Retries handle *transient* failures. But what about a dependency that's **persistently down** (crashed,
overloaded, partitioned)? Retrying every request against a dead service is pointless — it just wastes
resources, piles up waiting requests, and **prevents the dependency from recovering** (you keep hammering
it). The **circuit breaker** (Michael Nygard's pattern, like an electrical breaker) detects this and
**stops calling** the dependency for a while:

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failures exceed threshold
    Open --> HalfOpen: after a cooldown timer
    HalfOpen --> Closed: trial request succeeds
    HalfOpen --> Open: trial request fails
    note right of Closed: normal — calls pass through, count failures
    note right of Open: FAIL FAST — reject immediately, don't call the dependency
    note right of HalfOpen: let ONE trial call through to test recovery
```

- **Closed (normal):** calls pass through; the breaker counts failures. If the failure rate exceeds a
  threshold → **trip open**.
- **Open (tripped):** **fail fast** — reject calls *immediately* without even attempting the dependency (so
  no resources are wasted waiting, and the dependency gets breathing room to recover). Return a fallback or
  error instantly. After a **cooldown**, → half-open.
- **Half-open (testing):** allow a **single trial** request through. If it succeeds → **close** (recovered).
  If it fails → back to **open** (still down).

The breaker's gift is **failing fast**: instead of every request slowly timing out (holding resources during
the wait) against a dead dependency, requests are rejected *instantly*, so the caller stays healthy and can
return a fallback (cached data, a degraded response — [Ch 44](ch44-backpressure-and-degradation.md)) rather
than hanging. It also **gives the dependency room to recover** by not piling retries on it. Circuit breakers
are how you stop a failure from cascading: they isolate a sick dependency so its illness doesn't spread to
its callers. (Libraries: Resilience4j, Polly, Hystrix's successors; service meshes
[Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md) provide breakers at the platform layer.)

### 4.5 Putting it together (and a preview of bulkheads)

These patterns are a **system**, each covering a gap:
- **Timeout** bounds the wait (no hangs).
- **Retry (with backoff + jitter, bounded)** recovers transient failures without storming.
- **Idempotency** makes those retries *safe* (no duplicate effects).
- **Circuit breaker** stops retrying a *persistently* dead dependency (fail fast, let it recover).
- **Bulkheads** ([Ch 44](ch44-backpressure-and-degradation.md)) isolate resources so one failing dependency
  can't consume *all* your threads/connections and starve the others (preview).
- **Fallback / graceful degradation** ([Ch 44](ch44-backpressure-and-degradation.md)) provides a degraded
  answer when a call fails or the breaker is open.

The order to apply per call: **timeout** every call → wrap in a **circuit breaker** → **retry** transient
failures (backoff+jitter, bounded) → ensure the operation is **idempotent** → provide a **fallback**. Miss
any one and you reintroduce a failure mode the others can't cover (e.g. retries without idempotency =
double-effects; retries without backoff = storm; calls without timeouts = hangs; retries without breakers =
hammering a dead service).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | At minimum: **set timeouts** on every external call (the cheapest, highest-value resilience). Simple bounded retries on transient errors. Idempotency where you charge money. | First dependency hang takes down your handler; a naive retry amplifies a downstream blip. |
| 🟡 **Growth** | 100s–1,000s req/s | **Timeouts + bounded retries with exponential backoff + jitter** on all calls; **idempotency keys** for money/order operations; **circuit breakers** around flaky dependencies. Retry at one layer, not every layer. | Retry storms across a deeper call graph; cascading failure; resource exhaustion from one slow dependency. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Circuit breakers + bulkheads ([Ch 44](ch44-backpressure-and-degradation.md)) everywhere; deadline propagation down call chains; fallbacks/graceful degradation; resilience via the **service mesh** ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)); chaos-test failure paths ([Ch 49](../11-operate-secure-optimize/ch49-reliability-chaos-dr.md)). | Subtle cascade paths; retry amplification across many services; coordinating timeouts/budgets globally. |
| 🔴 **Hyperscale** | global, millions QPS | Resilience patterns are platform defaults (mesh-enforced timeouts/retries/breakers); deadline propagation, adaptive concurrency limits, automated failure isolation; continuous chaos engineering validates them. | Emergent cascade modes at scale; correlated failures; tuning resilience without over-rejecting. |

## 6. Trade-offs & decision guide

- **Timeout: too short vs too long.** Too short → false failures (giving up on calls that'd succeed); too
  long → resources held during hangs and blown deadlines. Tune to ~p99 of the dependency and **propagate a
  deadline** down the chain. **No timeout is never acceptable.**
- **Retry: resilience vs amplification.** Retries recover transient failures but **add load** — dangerous on
  a struggling dependency. Mitigate with **backoff + jitter + bounded attempts + circuit breakers**, and
  **retry at one layer** (avoid 3ⁿ amplification). Retry only **transient** errors.
- **Idempotency: safety vs effort.** Making operations idempotent (keys/dedup/natural form) costs design
  effort but is **mandatory** before retrying anything with side-effects — the alternative is duplicate
  charges/orders. Always idempotent-first for money/orders/sends.
- **Circuit breaker: fail-fast vs availability.** Tripping open sheds load and lets a dependency recover, but
  it also **rejects requests** (some of which might have succeeded). Tune the threshold/cooldown so you don't
  trip on a brief blip (over-eager) or hammer a dead service (too lax). Pair with fallbacks so "open" degrades
  rather than errors.
- **Where to implement: app vs mesh.** App-level (Resilience4j/Polly) gives fine control; a **service mesh**
  ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)) provides timeouts/retries/breakers
  uniformly at the platform layer (less per-service code). At scale, mesh-enforced is common.

**Decision guide (for any call to a dependency):**
1. **Set a timeout** (≈ dependency p99; propagate a deadline). Always.
2. **Wrap in a circuit breaker** (fail fast when it's persistently down).
3. **Retry** only **transient** errors, with **exponential backoff + jitter**, **bounded** attempts, at
   **one** layer.
4. **Make the operation idempotent** (idempotency key / dedup / natural) **before** retrying side-effecting
   work.
5. **Provide a fallback** ([Ch 44](ch44-backpressure-and-degradation.md)) and **isolate** with bulkheads.

## 7. Failure modes & war stories

- **The retry storm / cascading failure.** A downstream service slowed under load; callers timed out and
  retried with **no backoff**; the retries added load, the service got slower, more retries followed — and it
  collapsed entirely, taking its callers down too (their threads piled up waiting). **Exponential backoff +
  jitter + circuit breakers + bounded retries** are the combined cure. The defining distributed-systems
  outage pattern, behind many famous incidents.
- **No timeout → total hang.** A service called a dependency with **no timeout**; when the dependency hung,
  every request waited forever, threads/connections exhausted, and the **caller** died too — a healthy
  service killed by one hung dependency. Timeouts on every call would have contained it.
- **Retry double-charged customers.** A payment call **timed out** (but had actually succeeded); the client
  retried, and the customer was **charged twice**. An **idempotency key** (server dedups the retry, returns
  the original result) made retrying a timed-out charge safe — the Stripe pattern.
- **Synchronized retry herd.** Thousands of clients failed at the same instant (a brief outage) and, without
  jitter, **all retried at exactly t+1s**, slamming the recovering service back down in synchronized waves.
  Adding jitter spread the retries and let it recover.
- **Retry amplification in a deep chain.** Each of 4 service layers retried 3× on failure; one failed
  bottom-service call became **3⁴ = 81** calls, amplifying load 80×. Retrying at only one layer (the edge)
  fixed it.
- **Circuit breaker tuned too eager.** A breaker tripped open on a brief, normal latency blip and started
  failing fast unnecessarily, rejecting good requests. Tuning the threshold/window (don't trip on transient
  noise) balanced protection vs false trips.
- **No breaker → hammered a dead service.** Callers kept retrying a service that was hard-down; the constant
  retries prevented its recovery and wasted caller resources. A circuit breaker (open → stop calling → let it
  recover) was the missing piece.

## 8. Summary & cheat sheet

- Every network call can fail/hang/partially-succeed. The naïve "just retry" causes **retry storms** and
  **cascading failures** — these patterns make calling unreliable dependencies *safe*, and must be used
  **together**.
- **Timeout every call** (≈ dependency p99; **propagate a deadline** down the chain). **No timeout = a latent
  outage** (one hung dependency exhausts the caller's resources).
- **Retry only transient errors**, with **exponential backoff + jitter** (synchronized retries re-kill a
  recovering service) and **bounded attempts**, at **one layer** (avoid 3ⁿ amplification).
- **Idempotency makes retries safe** — a retried timed-out "charge" must not double-charge. Use **idempotency
  keys** (Stripe-style), natural idempotency (`SET` not `+=`), or dedup on a business key. **At-least-once +
  idempotency = exactly-once effect.** Make side-effecting ops idempotent **before** retrying them.
- **Circuit breaker** (**closed → open → half-open**) **stops calling a persistently failing dependency** —
  **fails fast** (no wasted waiting), lets the dependency recover, and stops cascade. Tune threshold/cooldown
  to avoid false trips.
- Apply per call: **timeout → circuit breaker → retry (backoff+jitter, bounded) → idempotency → fallback**,
  plus **bulkheads** to isolate resources ([Ch 44](ch44-backpressure-and-degradation.md)). Miss one and you
  reopen a failure mode.

### Quick card

```
every call fails/hangs eventually. naive retry = RETRY STORM → CASCADING FAILURE. use the patterns TOGETHER.
TIMEOUT every call (~dep p99, PROPAGATE deadline down chain). no timeout = hung dep exhausts caller = latent outage.
RETRY only TRANSIENT errors (5xx/timeout/reset, NOT 4xx) · EXPONENTIAL BACKOFF + JITTER (else synchronized herd re-kills recovering dep) · BOUNDED attempts · at ONE layer (avoid 3ⁿ amplification).
IDEMPOTENCY makes retries safe: idempotency KEY (Stripe) · natural (SET not +=) · dedup on business key. at-least-once + idempotent = exactly-once EFFECT. idempotent BEFORE retrying side-effects.
CIRCUIT BREAKER: closed(normal)→open(FAIL FAST, stop calling)→half-open(trial). stops hammering a dead dep, lets it recover, stops cascade.
order: timeout → breaker → retry(backoff+jitter,bounded) → idempotency → fallback + BULKHEADS (Ch44).
```

## 9. Further reading

- Michael Nygard, *Release It!* — the origin of the circuit breaker, bulkhead, and timeout patterns; the
  foundational text on production resilience.
- Marc Brooker (AWS), *"Timeouts, retries, and backoff with jitter"* (AWS Builders' Library) and "Exponential
  Backoff And Jitter" — the definitive practical guide; "full jitter."
- Stripe API docs — idempotency keys done right.
- Google SRE Book — "Addressing Cascading Failures" (Ch. 22) — retry storms, load shedding, and recovery.
- Resilience4j / Polly / Istio documentation — circuit breakers, retries, and timeouts in practice.
- Next: [Ch 44 — Backpressure, Load Shedding, Bulkheads & Graceful Degradation](ch44-backpressure-and-degradation.md) —
  what to do when, despite all this, you're still overloaded.

---
_Part: IX - Resilience & Traffic Management | Prev: [Ch 42 — Rate Limiting & Throttling](ch42-rate-limiting.md) | Next: [Ch 44 — Backpressure, Load Shedding, Bulkheads & Graceful Degradation](ch44-backpressure-and-degradation.md) | [Index](../../README.md)_
