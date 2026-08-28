---
type: chapter
chapter: 47
part: "X - Architecture & Delivery"
title: "API Design & Versioning: REST, GraphQL, gRPC"
slug: api-design-and-versioning
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [web-protocols, reverse-proxies-and-gateways, idempotency-retries-breakers]
---

# Chapter 47 - API Design & Versioning: REST, GraphQL, gRPC

> **The one-line promise:** After this chapter you'll be able to design clean, evolvable APIs — choose
> REST vs GraphQL vs gRPC for the job, design good resources/pagination/errors/idempotency, and **version
> without breaking clients** — treating your API as the long-lived contract it is, because once published,
> you can almost never take it back.

---

## 1. Why this matters

An API is a **contract**, and contracts are forever. The moment external clients (mobile apps you can't
force-update, partner integrations, third-party developers) depend on your API, you have made a promise you
can't easily revoke — change it and you break every client overnight. This makes API design uniquely
unforgiving: a database schema you can migrate, internal code you can refactor, but a **public API you
shipped a mistake in, you may live with for years.** A poorly-designed API leaks your internal model, forces
clients into chatty round-trips, returns inconsistent errors, and becomes impossible to evolve — a permanent
tax on every integration.

The good news is that API design is a learnable craft with well-established patterns, and getting it right
pays compounding dividends: clients integrate easily, the API evolves without breaking anyone, and your
internal services stay decoupled from external consumers. This chapter covers the three decisions that
matter most: **which style** (REST, GraphQL, gRPC — building on the protocol mechanics of
[Ch 13](../03-edge-and-network/ch13-web-protocols.md)), **how to design it well** (resources, pagination,
errors, idempotency — pulling in [Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)), and — the
hardest — **how to version and evolve it without breaking clients.** Whether it's a public API, a partner
API, or the contract between your microservices ([Ch 45–46](ch45-monolith-vs-microservices.md)), these are
the skills that make an API a durable asset instead of a liability.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Choose between **REST, GraphQL, and gRPC** based on the consumer and use case.
- [ ] Design clean **REST**: resources, HTTP verbs/status codes, idempotency, and HATEOAS (and when to ignore it).
- [ ] Handle **pagination** (offset vs cursor/keyset), **filtering**, and **error responses** consistently.
- [ ] Apply **idempotency keys** and safe-by-design methods to APIs.
- [ ] **Version** an API (URL, header, media-type) and evolve it via **backward-compatible** changes.
- [ ] Avoid the cardinal sins: leaking the internal model, breaking changes, and chatty/over-fetching designs.

## 3. Core concepts

- **API (Application Programming Interface)** — the contract through which clients interact with your service:
  endpoints, inputs/outputs, semantics.
- **REST** — an architectural style over HTTP using **resources** (nouns), HTTP **verbs**, and status codes;
  usually JSON. The web's default API style.
- **GraphQL** — a query language where the **client specifies exactly the fields it needs** from a single
  endpoint; solves over/under-fetching.
- **gRPC** — a high-performance **RPC** framework (HTTP/2 + Protocol Buffers); schema-first, binary, supports
  streaming ([Ch 13](../03-edge-and-network/ch13-web-protocols.md)).
- **Idempotent method** — one that can be repeated without additional effect (`GET`, `PUT`, `DELETE`); vs
  non-idempotent (`POST`) ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **Pagination** — returning large result sets in pages: **offset-based** (page/limit) vs **cursor/keyset**
  ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
- **Backward-compatible change** — a change that doesn't break existing clients (adding optional fields);
  vs a **breaking change** (removing/renaming/retyping a field, changing semantics).
- **Versioning** — managing API evolution so old and new clients coexist (URL `/v2`, header, media type).
- **Contract** — the promised shape and behavior clients depend on; the thing you must not break.

## 4. Deep dive

### 4.1 REST vs GraphQL vs gRPC — choosing the style

These map to the protocols of [Ch 13](../03-edge-and-network/ch13-web-protocols.md); here's the API-design
lens:

| | **REST** | **GraphQL** | **gRPC** |
|---|----------|-------------|----------|
| Model | resources + HTTP verbs, JSON | one endpoint, client-specified queries | RPC methods, Protobuf (binary) |
| Fetching | fixed responses (over/under-fetch) | **exact fields** (no over/under-fetch) | fixed, compact |
| Best consumer | public APIs, broad clients, browser | mobile/web with diverse data needs | **internal service-to-service**, low latency |
| Caching | **easy** (HTTP caching, Ch 12) | hard (one POST endpoint) | n/a (internal) |
| Streaming | limited (SSE/WS) | subscriptions | **native** (bi-di) |
| Discoverability | OpenAPI/Swagger | self-documenting schema | `.proto` schema |
| Cost | ubiquitous, simple | server complexity, query-cost risk | not browser-native (needs grpc-web) |

- **REST:** the **default for public/external APIs** — simple, ubiquitous, HTTP-cacheable
  ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)), browser-native, great tooling. Its weakness is
  over/under-fetching (fixed responses force clients to fetch too much or make multiple calls).
- **GraphQL:** shines when **clients have diverse data needs** (a mobile app and a web app from one backend) —
  each client requests **exactly** the fields it wants in one round-trip, eliminating over/under-fetching and
  the N-endpoint problem. Costs: server complexity, hard caching (one POST endpoint), and **query-cost/abuse
  risk** (a malicious deep/nested query can be expensive — you need depth/complexity limits and
  [Ch 42](../09-resilience/ch42-rate-limiting.md)).
- **gRPC:** the **default for internal service-to-service** — compact binary, fast, schema-enforced,
  streaming, low latency ([Ch 46](ch46-service-comms-and-mesh.md)). Not browser-native (needs grpc-web/a
  proxy), less human-debuggable.

> **The common architecture:** **REST or GraphQL at the public edge** (browser-friendly, cacheable,
> ergonomic) + **gRPC internally** between services, bridged at the API gateway/BFF
> ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)). Pick per consumer, not by fashion.

### 4.2 Designing good REST

REST is most teams' bread and butter; the craft is in the details:
- **Resources are nouns, not verbs.** `/users/42/orders` (a resource hierarchy), not `/getUserOrders`. Use
  HTTP **verbs** for actions: `GET` (read), `POST` (create), `PUT`/`PATCH` (update — replace/partial),
  `DELETE` (remove).
- **Use HTTP status codes correctly:** `2xx` success (`200` OK, `201` Created, `204` No Content), `4xx` client
  error (`400` bad request, `401`/`403` auth, `404` not found, `409` conflict, `429` rate-limited
  [Ch 42](../09-resilience/ch42-rate-limiting.md)), `5xx` server error. Don't return `200` with an error body
  — clients (and caches/proxies) rely on the status.
- **Respect method semantics:** `GET` must be **safe** (no side-effects — so it's cacheable and retryable);
  `PUT`/`DELETE` **idempotent** (repeatable safely); `POST` is neither (creates each time) — which is exactly
  why `POST` needs **idempotency keys** (§4.4).
- **HATEOAS** (hypermedia links in responses) is "true REST" but rarely fully adopted in practice — most
  successful APIs are "pragmatic REST" (resources + verbs + status codes) without strict hypermedia. Don't
  over-engineer it.
- **Consistency is king:** consistent naming (plural nouns, snake_case or camelCase — pick one), consistent
  date formats (ISO 8601), consistent error shapes. An API that's *predictable* is easy to use.

### 4.3 Pagination, filtering, and errors

Three things every real API needs and many get wrong:

- **Pagination — cursor over offset for large/deep data.** **Offset pagination** (`?page=5&limit=20` /
  `LIMIT 20 OFFSET 100`) is simple but **degrades the deeper you page** (the DB scans and discards the skipped
  rows) and is **unstable** under inserts (rows shift between pages). **Cursor/keyset pagination**
  (`?after=<cursor>` → `WHERE id > last_seen ORDER BY id LIMIT 20`) is **fast at any depth and stable**
  ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)) — the right choice for infinite scroll
  and large datasets. Offset is fine for small, shallow, page-numbered lists.
- **Filtering/sorting:** support query params (`?status=active&sort=-created_at`); document them; and be
  careful that filters/sorts are **indexed** ([Ch 17](../04-data-foundations/ch17-indexing-deep-dive.md)) or
  you've exposed a way to run expensive queries.
- **Errors — consistent and actionable.** Return a **consistent error shape** (e.g. `{ "error": { "code":
  "INSUFFICIENT_FUNDS", "message": "...", "details": [...] } }`) with the right HTTP status, a **machine-
  readable code** (so clients can branch on it), a human message, and enough detail to act — without leaking
  internals (stack traces, SQL). Inconsistent or vague errors are one of the biggest API usability failures.

### 4.4 Idempotency in APIs

This ties [Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md) directly to API design. Because
networks fail, clients **will retry** — and a retried `POST /charges` could **double-charge**. Design for it:
- **Use idempotent methods where you can:** `PUT` (set to this state) is naturally idempotent; prefer it over
  `POST` for "create-or-replace at a known ID."
- **Idempotency keys for non-idempotent operations:** accept an `Idempotency-Key` header on `POST`s with
  side-effects; the server dedups by key and returns the original result on retry (the Stripe pattern,
  [Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)). **Any API that moves money or creates
  important resources should support idempotency keys** — it's what makes client retries safe.
- **Document which operations are safe/idempotent** so clients know what they can retry.

### 4.5 Versioning and evolution — the hard part

Your API **will** need to change, and the entire challenge is changing it **without breaking existing
clients** (who you often can't force to update — mobile apps, partners). Two ideas:

**1. Prefer backward-compatible (non-breaking) changes — then you rarely need a new version.** The
distinction:
- **Non-breaking (safe):** *adding* optional fields to responses, *adding* new endpoints, *adding* optional
  request params. Existing clients ignore what they don't know about. **Design clients to tolerate unknown
  fields** (don't break on extra fields — "be liberal in what you accept").
- **Breaking (needs a version):** *removing* or *renaming* a field, *changing a type*, *making an optional
  field required*, *changing semantics/behavior*. These break clients that depend on the old shape.

The discipline of **only making additive changes** lets an API evolve for years without a version bump. Most
"we need v2" situations are actually avoidable with additive design.

**2. When you must break, version explicitly.** Strategies:
- **URL versioning** (`/v1/users`, `/v2/users`): the most common, explicit, and visible — easy to route and
  understand. Downside: it's coarse (versions the whole API) and arguably "un-RESTful."
- **Header / media-type versioning** (`Accept: application/vnd.api.v2+json`): cleaner URLs, finer control, but
  less visible/discoverable.
- Pick one and be consistent. **URL versioning is the pragmatic default** for public APIs.

And critically — **deprecation, not deletion.** When you ship v2, **keep v1 running** for a documented
deprecation window (often months to years for public APIs), communicate the timeline, provide migration docs,
and monitor v1 usage so you know when it's safe to retire. **Never** silently change or remove a published API
— it breaks clients in production with no warning. Supporting multiple versions is a cost, which is *another*
reason to prefer additive changes that avoid new versions entirely.

### 4.6 Cardinal sins to avoid

- **Leaking the internal model.** Don't expose your database schema or internal service structure as your API
  — couple clients to your *contract*, not your *implementation*, so you can refactor internally without
  breaking them. (The API is a deliberate boundary, like the modular-monolith module interface,
  [Ch 45](ch45-monolith-vs-microservices.md).)
- **Breaking changes without versioning.** Renaming a field "to clean it up" breaks every client. Additive
  only; version explicitly when you must break.
- **Chatty / over-fetching designs.** Forcing clients into many round-trips (chatty) or returning huge unused
  payloads (over-fetching) — especially painful for mobile ([Ch 4](../01-foundations/ch04-life-of-a-request.md)).
  Design coarse-enough resources, support field selection / GraphQL / a BFF
  ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)).
- **Inconsistency.** Different naming/error/pagination conventions across endpoints make an API miserable.
  Pick conventions and enforce them (a style guide / linting).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | A simple, consistent **REST/JSON** API. Sensible resources, status codes, offset pagination. Don't over-design (no GraphQL/gRPC needed). | First external client makes the contract permanent; a "small cleanup" breaks someone; deep pagination slows. |
| 🟡 **Growth** | 100s–1,000s req/s | Solid REST conventions (resources, status codes, **cursor pagination**, consistent errors, **idempotency keys** for money); OpenAPI docs; **additive-only** changes to avoid versioning; gRPC internally if you have services. | Diverse client data needs (mobile vs web); the first genuinely breaking change; chatty mobile round-trips. |
| 🟠 **Scale** | 10k+ req/s, many clients | **Versioning** (URL `/v2`) with deprecation policy; GraphQL/BFF where client needs diverge ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)); gRPC for internal east-west ([Ch 46](ch46-service-comms-and-mesh.md)); query-cost limits; API gateway enforcing auth/rate-limits ([Ch 42](../09-resilience/ch42-rate-limiting.md)). | Supporting many versions; partner/public API governance; contract testing across services; breaking-change discipline at scale. |
| 🔴 **Hyperscale** | global, millions QPS | Mature API platform: versioning + deprecation lifecycle, schema/contract governance, GraphQL federation or gRPC schema registry, public developer portal, strict backward-compat discipline; the API is a first-class product. | Long-tail version support, ecosystem/governance, evolving contracts depended on by millions. |

## 6. Trade-offs & decision guide

- **REST vs GraphQL vs gRPC.** REST = simple, ubiquitous, cacheable, browser-native (public default) but
  over/under-fetches; GraphQL = exact fetching for diverse clients but server complexity + hard caching +
  query-cost risk; gRPC = fast/compact/streaming for **internal** calls but not browser-native. **Choose per
  consumer**; common pattern = REST/GraphQL edge + gRPC internal.
- **Offset vs cursor pagination.** Offset = simple, page-numbers, but slow/unstable at depth; cursor = fast +
  stable at any depth but no arbitrary page jumps. Cursor for large/infinite lists; offset for small shallow
  ones.
- **Additive evolution vs versioning.** Additive (optional fields/new endpoints) lets the API evolve **without**
  breaking clients or bumping versions — the goal. Explicit versions (URL `/v2`) are for genuine breaks but
  cost you supporting multiple versions. **Prefer additive; version only when forced; never break silently.**
- **POST vs idempotency keys.** `POST` is non-idempotent (retries duplicate); idempotency keys make retries
  safe at the cost of server-side dedup state. **Mandatory for money/important-resource creation.**
- **Contract vs implementation.** Exposing your internal model is easy but couples clients to your internals
  (can't refactor); designing a deliberate contract costs up-front thought but keeps you free to change
  internally. Always design the **contract**, not a window into your DB.

**Decision guide:**
1. Public/external/browser API? → **REST** (default) — or **GraphQL** if clients have **diverse field needs**.
   Internal service-to-service? → **gRPC**. Bridge at the gateway.
2. Large/infinite result sets? → **cursor/keyset pagination**. Small page-numbered lists? → offset is fine.
3. Money or important-resource creation? → support **idempotency keys**; use idempotent methods (`PUT`) where
   possible.
4. Evolving the API? → **additive (non-breaking) changes only**; design clients to **tolerate unknown
   fields**. Must break? → **version explicitly (URL `/v2`)** + **keep old version + deprecation window** +
   migration docs.
5. **Always:** consistent resources/status-codes/errors/conventions; design the **contract, not the internal
   model**; document (OpenAPI/schema).

## 7. Failure modes & war stories

- **The breaking change that broke production.** A team renamed a JSON field "to clean it up" and shipped it;
  every mobile client (which they couldn't force-update) broke instantly, and old app versions stayed broken
  for months. Additive-only changes (add the new field, keep the old) + explicit versioning would have avoided
  it. **A published API is forever.**
- **Deep offset pagination timed out.** An infinite-scroll feed used `OFFSET`; by page 50,000 each request
  scanned and discarded a million rows and timed out ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)).
  Cursor/keyset pagination made every page equally fast and stable under inserts.
- **POST retry double-charged.** A payment `POST` had no idempotency support; a client timed out and retried,
  charging the customer **twice** ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)). Adding an
  `Idempotency-Key` (server dedups, returns original result) made retries safe.
- **Leaked the internal model.** An API exposed the database schema directly as its JSON; when the team needed
  to refactor the schema, they **couldn't** without breaking every client, so the bad schema was frozen
  forever. Designing a deliberate contract decoupled from internals would have preserved freedom to change.
- **GraphQL query-cost abuse.** A public GraphQL endpoint allowed arbitrarily deep/nested queries; a client (or
  attacker) sent an expensive nested query that hammered the database. Query depth/complexity limits + rate
  limiting ([Ch 42](../09-resilience/ch42-rate-limiting.md)) were needed — GraphQL's flexibility is also an
  attack surface.
- **Inconsistent errors.** Different endpoints returned errors in different shapes (some `200` with an error
  body, some `500` with a stack trace, some plain strings); clients couldn't handle errors uniformly and one
  leaked internal stack traces. A consistent, documented error contract (right status + machine code + safe
  message) fixed usability and security.
- **`200 OK` with an error body.** An API returned `200` for failures with `{"success": false}`; HTTP caches
  and proxies cached the "successful" error, and clients/monitoring treated failures as successes. Use the
  **correct status codes** — they're part of the contract that the whole HTTP ecosystem relies on.

## 8. Summary & cheat sheet

- An **API is a forever contract** — once external clients depend on it, you can't easily take it back. Design
  for evolution from day one.
- **Style by consumer:** **REST** (public default — simple, ubiquitous, HTTP-cacheable, browser-native, but
  over/under-fetches) · **GraphQL** (diverse client data needs — exact fields, but server complexity + hard
  caching + query-cost risk) · **gRPC** (internal service-to-service — fast/compact/streaming, not
  browser-native). Common: **REST/GraphQL edge + gRPC internal**, bridged at the gateway.
- **Good REST:** resources (nouns) + correct HTTP **verbs/status codes**; respect method semantics (`GET`
  safe, `PUT`/`DELETE` idempotent, `POST` not); be **consistent**; don't `200` an error.
- **Pagination:** **cursor/keyset** for large/infinite/stable lists (fast at any depth), offset only for small
  shallow ones. **Errors:** consistent shape + right status + machine code + safe message (no internals).
- **Idempotency:** support **idempotency keys** for `POST`s that move money/create important resources (makes
  client retries safe, [Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)); prefer idempotent
  methods (`PUT`).
- **Versioning = evolve without breaking clients:** make **additive (non-breaking) changes only** (add optional
  fields/endpoints; clients tolerate unknown fields) → rarely need a version. When you must break → **version
  explicitly (URL `/v2`)**, **keep the old version + deprecation window + migration docs**, never break
  silently.
- **Cardinal sins:** leaking the **internal model** (couple clients to the **contract**, not your DB), breaking
  changes without versioning, **chatty/over-fetching** designs, and inconsistency.

### Quick card

```
API = FOREVER contract (external clients can't be force-updated). design for evolution.
style: REST (public default, cacheable, browser; over/under-fetch) · GraphQL (diverse client fields; server complexity + query-cost risk) · gRPC (internal, fast/streaming, not browser). edge=REST/GraphQL + internal=gRPC, bridge at gateway.
REST: resources(nouns) + verbs (GET safe, PUT/DELETE idempotent, POST not) + correct status codes. NEVER 200-an-error. be consistent.
pagination: CURSOR/keyset (fast+stable at any depth) > offset (slow/unstable deep). errors: consistent shape + status + machine code + safe message (no internals).
idempotency: KEY for money/important POSTs (safe retries, Ch43); prefer PUT.
VERSIONING = evolve w/o breaking: ADDITIVE-only (optional fields/new endpoints; clients tolerate unknown fields) → rarely version. must break → URL /v2 + KEEP old + deprecation window + docs. never break silently.
sins: leak internal model (design CONTRACT not DB) · breaking changes · chatty/over-fetch · inconsistency.
```

## 9. Further reading

- *REST API Design Rulebook* (Mark Massé) and the *Microsoft / Google API Design Guides* — the canonical
  conventions (resources, status codes, pagination, errors, versioning).
- Stripe API documentation — the gold standard for REST design, idempotency keys, pagination, and versioning
  done right.
- GraphQL.org and "Principled GraphQL" (Apollo) — schema design, evolution, and query-cost protection; plus
  gRPC / Protocol Buffers docs for internal APIs.
- "API versioning" essays (e.g. Stripe's date-based versioning, "APIs as contracts") and Postel's Law ("be
  conservative in what you send, liberal in what you accept").
- [Ch 13 — Web Protocols](../03-edge-and-network/ch13-web-protocols.md) for the protocol mechanics beneath
  these styles.
- Next: Part XI ([Ch 48 — Observability](../11-operate-secure-optimize/ch48-observability.md)) — operating,
  securing, and optimizing the systems you've now designed.

---
_Part: X - Architecture & Delivery | Prev: [Ch 46 — Inter-Service Communication & Service Mesh](ch46-service-comms-and-mesh.md) | Next: [Ch 48 — Observability: Metrics, Logs & Traces](../11-operate-secure-optimize/ch48-observability.md) | [Index](../../README.md)_
