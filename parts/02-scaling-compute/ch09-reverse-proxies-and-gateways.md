---
type: chapter
chapter: 9
part: "II - Scaling the Compute Tier"
title: "Reverse Proxies, API Gateways & the BFF Pattern"
slug: reverse-proxies-and-gateways
status: done
difficulty: 2   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [load-balancing, life-of-a-request]
---

# Chapter 9 - Reverse Proxies, API Gateways & the BFF Pattern

> **The one-line promise:** After this chapter you'll know the difference between a reverse proxy,
> an API gateway, and a Backend-for-Frontend, what cross-cutting work belongs at the edge (and what
> doesn't), and how to keep your gateway from becoming a bloated single point of failure.

---

## 1. Why this matters

Once you have a fleet of services behind a load balancer, a pile of concerns shows up that *every*
service needs but *none* should re-implement: terminating TLS, authenticating callers, rate
limiting, routing `/api/users` to one service and `/api/orders` to another, adding CORS headers,
compressing responses, logging. If each of your 20 microservices implements auth and rate limiting
slightly differently, you have 20 places for a security bug and 20 inconsistent behaviors.

The answer is to pull those cross-cutting concerns out to a shared layer at the edge: a **reverse
proxy**, and its smarter cousin the **API gateway**. This is one of the highest-leverage structural
moves in a backend — it keeps your service code focused on business logic and gives you one place
to enforce policy. But it's also a classic trap: the gateway tends to accrete logic until it's a
fragile, business-logic-stuffed monolith that every request depends on. This chapter is about
using the pattern's power without falling into its trap.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Define **reverse proxy**, **API gateway**, and **BFF**, and place them in the request path.
- [ ] List the **cross-cutting concerns** that belong at the edge (and the business logic that doesn't).
- [ ] Explain **TLS termination** and where TLS should and shouldn't end.
- [ ] Decide when to introduce an API gateway vs a plain reverse proxy.
- [ ] Apply the **Backend-for-Frontend** pattern for web/mobile/partner clients.
- [ ] Avoid the **"gateway monolith"** and gateway-as-SPOF anti-patterns.

## 3. Core concepts

- **Forward proxy vs reverse proxy** — a *forward* proxy sits in front of *clients* and represents
  them to the internet (corporate egress, VPN). A *reverse* proxy sits in front of *servers* and
  represents them to clients — the client thinks it's talking to one server; the proxy fans out to
  the real backends.
- **Reverse proxy** — an edge server (nginx, HAProxy, Envoy, Caddy) that fronts your backends and
  handles TLS, routing, buffering, compression, caching, and basic security.
- **API gateway** — a reverse proxy specialized for APIs, adding *API-aware* features:
  authentication/authorization, rate limiting/quotas, request/response transformation, API
  composition/aggregation, versioning, developer keys, and per-route policy.
- **Backend-for-Frontend (BFF)** — a *dedicated* gateway/backend per client type (web BFF, mobile
  BFF, partner BFF), each tailored to that client's needs, instead of one gateway serving all.
- **TLS termination** — decrypting HTTPS at the edge so internal traffic is plain (or re-encrypted)
  HTTP; centralizes certificate management.
- **API composition / aggregation** — the gateway/BFF calling several backend services and merging
  their responses into one, so clients make a single request ("fan-out, fan-in").
- **North-south vs east-west traffic** — *north-south* = client ↔ system (the gateway's job);
  *east-west* = service ↔ service inside the system (the service mesh's job,
  [Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)).

## 4. Deep dive

### 4.1 The layers, and how they overlap

These terms exist on a spectrum of increasing intelligence, not as rigid categories:

```
   plain LB  ⊂  reverse proxy  ⊂  API gateway  ⊂  BFF (per client)
   distribute   + TLS, routing,    + authn/z, rate     + client-specific
   traffic        compression,       limiting, API        shaping &
                  buffering,         keys, transform,     aggregation
                  basic cache        composition
```

A single product (Envoy, nginx) can act as several of these at once — your L7 load balancer
([Ch 8](ch08-load-balancing.md)) is often *also* your reverse proxy. The distinction is about
*what responsibilities you put there*, not necessarily separate boxes.

```mermaid
flowchart TB
    W[Web client] --> GW
    M[Mobile client] --> GW
    P[Partner] --> GW
    GW["API Gateway / Reverse Proxy<br/>TLS · authn · rate limit · routing · compression"]
    GW -->|/users| US[User service]
    GW -->|/orders| OS[Order service]
    GW -->|/search| SS[Search service]
```

### 4.2 What belongs at the edge (cross-cutting concerns)

The litmus test: **does *every* service need it, and is it about *transport/policy* rather than
*business meaning*?** If yes, it belongs at the edge.

| Concern | Why it belongs at the edge |
|---------|---------------------------|
| **TLS termination** | One place to manage certs; backends speak simpler HTTP (or re-encrypted mTLS). |
| **Authentication** | Validate the token/key *once* at the door; pass a trusted identity inward. |
| **Rate limiting / quotas** | Protect the whole system before traffic reaches services ([Ch 42](../09-resilience/ch42-rate-limiting.md)). |
| **Routing** | Map public paths/hosts to internal services; clients don't know your topology. |
| **Request/response transformation** | Add/strip headers, CORS, protocol bridging (REST↔gRPC). |
| **Compression** | gzip/brotli responses once, centrally. |
| **Caching** | Cache cacheable responses at the edge ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md), Part V). |
| **Observability** | Uniform access logs, metrics, trace-ID injection ([Ch 48](../11-operate-secure-optimize/ch48-observability.md)). |
| **Basic security** | WAF, IP allow/deny, request size limits, header hygiene. |

**What does NOT belong at the edge:** business logic, domain rules, data ownership. The gateway
should *route and enforce policy*, not *decide what an order means*. The moment the gateway starts
computing prices or validating domain invariants, you're building the gateway monolith (§4.6).

### 4.3 TLS termination: where does encryption end?

```mermaid
flowchart LR
    C[Client] -- HTTPS --> GW[Gateway: TLS terminates here]
    GW -- HTTP or mTLS --> S1[Service A]
    GW -- HTTP or mTLS --> S2[Service B]
```

The gateway decrypts client HTTPS so it can read/route/authenticate the request, then forwards to
backends. Two models for the internal hop:
- **Terminate and forward plain HTTP** — simplest, fine when the internal network is trusted/isolated.
- **Terminate and re-encrypt (mTLS)** — for **zero-trust** environments where you don't trust the
  internal network either ([Ch 50](../11-operate-secure-optimize/ch50-security-at-scale.md)); the
  service mesh usually handles this east-west ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)).

Centralizing TLS means one place to rotate certificates, enforce TLS versions, and adopt new
protocols (HTTP/2, HTTP/3) — backends don't each need to care
([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)).

### 4.4 API gateway: the API-aware layer

A plain reverse proxy routes and forwards. An **API gateway** adds features that only make sense
when the edge *understands APIs*:

- **AuthN/AuthZ:** validate JWTs/API keys, check scopes, inject a verified identity header
  downstream so services don't each re-validate.
- **Rate limiting & quotas:** per-key, per-route, per-tenant limits — the front-line defense
  against abuse and overload ([Ch 42](../09-resilience/ch42-rate-limiting.md)).
- **API composition/aggregation:** turn one client request into several backend calls and merge the
  results — reduces client round-trips (great for mobile on high-latency links,
  [Ch 4](../01-foundations/ch04-life-of-a-request.md)).
- **Protocol translation:** expose REST/GraphQL to clients while talking gRPC internally
  ([Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)).
- **Versioning & canary routing:** route `/v2` or a % of traffic to new service versions
  ([Ch 48 deploy strategies](../11-operate-secure-optimize/ch48-observability.md) and CI/CD).
- **Developer portal concerns:** API keys, usage metering, docs (for public/partner APIs).

Managed examples: AWS API Gateway, Kong, Apigee, Azure API Management, and Envoy-based gateways.

### 4.5 Backend-for-Frontend (BFF)

Problem: a web app, an iOS app, and a partner integration have *very different* needs. The web
client wants rich, denormalized data in few round-trips; mobile wants tiny payloads to save battery
and bandwidth; the partner wants a stable, contractual API. Forcing one general-purpose gateway to
serve all three leads to either bloated responses or a gateway full of `if client == mobile`
branches.

**BFF** gives each client type its *own* edge backend, tailored to it:

```mermaid
flowchart TB
    WEB[Web app] --> WBFF[Web BFF<br/>rich, aggregated]
    IOS[Mobile app] --> MBFF[Mobile BFF<br/>tiny payloads]
    PART[Partner] --> PBFF[Partner BFF<br/>stable contract]
    WBFF & MBFF & PBFF --> SVCS["Shared backend services<br/>(users, orders, catalog...)"]
```

Each BFF aggregates and shapes data for its client, owns that client's API contract, and can evolve
independently. The cost is more moving parts and some duplicated aggregation logic — worth it when
client needs genuinely diverge (and a common pattern at companies with heavy mobile + web + partner
surfaces). For a single web client, a plain gateway is enough; don't BFF prematurely.

### 4.6 The two big anti-patterns

**1. The gateway monolith.** The gateway starts as routing + auth, then someone adds "just a little"
business logic, then more, until it's a giant shared component that every team must change and every
request depends on. It becomes a deployment bottleneck and a fragile SPOF stuffed with domain rules.
**Keep the gateway thin:** policy and routing, not business logic. If you're writing domain code in
the gateway, it belongs in a service.

**2. Gateway as SPOF.** Every request flows through the gateway, so if it's down, *everything* is
down — and if it's slow, everything is slow. Mitigate exactly like the LB
([Ch 8](ch08-load-balancing.md)): run it **redundantly** (multiple instances, multi-AZ, managed),
keep it **stateless** ([Ch 7](ch07-vertical-vs-horizontal.md)) so it scales horizontally, and apply
**timeouts, retries, and circuit breakers** ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md))
so a slow backend can't exhaust the gateway. Because it's in *every* critical path, its own
availability and latency budget must be excellent ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Maybe a reverse proxy (nginx/Caddy) just for TLS + serving static files in front of one app. No gateway needed. | As you add services, each re-implements auth/rate-limiting/routing inconsistently. |
| 🟡 **Growth** | 100s–1,000s req/s | A reverse proxy / lightweight API gateway centralizes TLS, routing, auth, rate limiting, compression for a handful of services. | The gateway becomes a SPOF; teams start pushing business logic into it; one client type's needs diverge. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | Redundant, stateless, autoscaled gateway fleet; per-route policy; maybe split into **BFFs** per client; strict thin-gateway discipline; observability + circuit breakers at the edge. | Gateway capacity and policy sprawl; east-west (service-to-service) concerns need their own layer (mesh). |
| 🔴 **Hyperscale** | global, millions QPS | Edge gateways per region (often Envoy-based), integrated with global LB and CDN; gateway logic is config-driven and centrally governed; BFFs per surface; mesh handles east-west. | Governance and config complexity across many edges; keeping the edge thin under pressure from many teams. |

## 6. Trade-offs & decision guide

- **Reverse proxy vs API gateway:** a plain proxy is simpler and lower-latency; a gateway adds
  auth/rate-limiting/composition but more config, cost, and a fatter SPOF. Start with a proxy; add
  gateway features when multiple services need shared API policy.
- **One gateway vs BFFs:** one gateway is fewer moving parts; BFFs tailor each client and let teams
  move independently, at the cost of duplication. BFF only when client needs genuinely diverge.
- **TLS terminate-and-forward vs re-encrypt:** plain internal HTTP is simpler and faster;
  re-encryption/mTLS is mandatory for zero-trust but adds latency and cert management. Match to your
  trust model.
- **Thin vs feature-rich edge:** more at the edge means less duplication but a fatter, more critical
  component. The line to hold: **cross-cutting policy yes, business logic no.**
- **Centralization risk:** everything-through-one-place gives consistency *and* a blast radius. Pay
  for redundancy and keep latency budgets tight, because the edge is in every request.

**Decision guide:**
1. Just need TLS + routing + compression for one/few services? → **reverse proxy.**
2. Multiple services needing shared auth/rate-limit/transform/composition? → **API gateway.**
3. Web + mobile + partner clients with divergent needs? → **BFF per client.**
4. **Always:** keep it thin, stateless, redundant, and wrapped in timeouts/circuit breakers.

## 7. Failure modes & war stories

- **The gateway monolith.** A gateway accreted auth → transformation → "just one" pricing rule →
  dozens of domain rules, until every team had to coordinate changes through it and a single bad
  deploy of the gateway broke all products at once. The cure is organizational discipline: the edge
  routes and enforces policy; domain logic lives in services.
- **Gateway timeout amplification.** A single slow downstream service caused gateway worker threads
  to pile up waiting on it; the gateway ran out of capacity and started failing requests to
  *healthy* services too — one slow backend took down the whole edge. Fix: per-route timeouts,
  bulkheads, and circuit breakers at the gateway
  ([Ch 43–44](../09-resilience/ch43-idempotency-retries-breakers.md)).
- **TLS terminated, then plaintext across the internet.** A misconfiguration terminated TLS at a
  proxy and forwarded plaintext over a link that wasn't actually private, exposing traffic. Know
  *exactly* where encryption ends and whether the next hop is trusted.
- **Auth at the edge *and* not at the services.** The team validated auth only at the gateway and
  left services open, assuming all traffic came through the gateway — until an internal misroute
  (or a pod reachable directly) let unauthenticated requests hit a service. Defense in depth:
  services should still verify the injected identity, not blindly trust the network
  ([Ch 50](../11-operate-secure-optimize/ch50-security-at-scale.md)).
- **One mega-payload for mobile.** A single shared gateway returned the web-sized response to mobile
  clients; users on cellular burned data and battery and saw slow loads. A mobile BFF returning
  trimmed payloads fixed it — the right shape per client.

## 8. Summary & cheat sheet

- A **reverse proxy** fronts your servers and handles TLS, routing, compression, buffering, caching.
  An **API gateway** adds API-aware policy: authn/authz, rate limiting, transformation, composition,
  versioning. A **BFF** is a per-client gateway shaped to that client.
- Push **cross-cutting concerns** (transport + policy) to the edge so services stay focused on
  business logic — but **keep business logic OUT of the gateway.**
- **TLS terminates at the edge**; forward plain HTTP on a trusted network or re-encrypt (mTLS) for
  zero-trust.
- **BFF** when web/mobile/partner needs diverge; one gateway otherwise.
- The gateway is in **every critical path** → keep it **thin, stateless, redundant**, and wrapped in
  **timeouts/circuit breakers**, or it becomes a fragile SPOF.
- It handles **north-south** (client↔system) traffic; **east-west** (service↔service) is the service
  mesh's job ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)).

### Quick card

```
reverse proxy ⊂ API gateway ⊂ BFF        edge does: TLS · authn · rate-limit · route · transform · compose
edge does NOT do: business logic         TLS ends at edge → plain HTTP (trusted) or mTLS (zero-trust)
keep it thin + stateless + redundant     wrap downstreams in timeouts/circuit breakers
north-south = gateway · east-west = mesh  BFF only when client needs diverge
```

## 9. Further reading

- Sam Newman, *Building Microservices* (2nd ed.) — API gateways, BFF, and the anti-patterns.
- Phil Calçado, *"The Back-end for Front-end Pattern (BFF)"* — the pattern's clearest write-up
  (popularized at SoundCloud).
- Envoy / Kong / NGINX documentation — concrete gateway feature sets and configs.
- Chris Richardson, *microservices.io* — "API Gateway" and "Backend for Frontend" pattern pages.
- Next: [Ch 10 — Concurrency Models & Connection Handling](ch10-concurrency-models.md), how a single
  proxy or app server handles thousands of simultaneous connections.

---
_Part: II - Scaling the Compute Tier | Prev: [Ch 8 — Load Balancing](ch08-load-balancing.md) | Next: [Ch 10 — Concurrency Models & Connection Handling](ch10-concurrency-models.md) | [Index](../../README.md)_
