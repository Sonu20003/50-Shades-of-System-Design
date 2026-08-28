---
type: chapter
chapter: 13
part: "III - The Edge & The Network"
title: "Web Protocols: HTTP/1 to 2 to 3, QUIC, gRPC, WebSockets"
slug: web-protocols
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [life-of-a-request, concurrency-models]
---

# Chapter 13 - Web Protocols: HTTP/1 to 2 to 3, QUIC, gRPC, WebSockets

> **The one-line promise:** After this chapter you'll understand how HTTP evolved from 1.1 to 2 to
> 3/QUIC (and *why* each version was needed), the head-of-line-blocking problem that drove it, and
> when to choose gRPC, WebSockets, SSE, or plain REST for a given communication need.

---

## 1. Why this matters

The protocol your clients and services speak determines how many round-trips a page costs, whether
one slow response stalls the others, how real-time you can be, and how efficient service-to-service
calls are. These aren't academic distinctions: switching a chatty mobile app from HTTP/1.1 to
HTTP/2 can visibly speed it up with *zero* code changes; moving internal microservice calls from
JSON/REST to gRPC can cut serialization cost and latency dramatically; choosing WebSockets vs
polling for a chat feature is the difference between instant messages and a hammered server.

The throughline is a single villain — **head-of-line (HOL) blocking** — and three decades of
protocol design trying to kill it. HTTP/1.1 had it at the application layer; HTTP/2 fixed that but
exposed it at the TCP layer; HTTP/3 replaced TCP with QUIC to finally eliminate it. Understanding
that arc lets you reason about performance instead of memorizing version numbers. And on top of
HTTP sit the *application* protocols — gRPC for internal RPC, WebSockets/SSE for real-time — each
solving a need plain request/response can't. This chapter connects the wire to the architecture.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain **head-of-line blocking** and trace how HTTP/1.1 → HTTP/2 → HTTP/3 each addressed it.
- [ ] Describe **HTTP/2 multiplexing, header compression (HPACK), and server push**.
- [ ] Explain why **QUIC (HTTP/3)** runs over UDP and what it gains (0-RTT, no TCP HOL blocking, connection migration).
- [ ] Compare **REST, gRPC, GraphQL** for API design at a protocol level.
- [ ] Choose between **WebSockets, Server-Sent Events (SSE), and polling** for real-time needs.
- [ ] Match a communication pattern (browser, mobile, internal RPC, streaming, real-time) to the right protocol.

## 3. Core concepts

- **Head-of-line (HOL) blocking** — when one item at the front of a queue stalls everything behind
  it, even if those could otherwise proceed.
- **Multiplexing** — carrying many independent logical streams over one connection simultaneously.
- **HTTP/1.1** — one request/response at a time per connection (with keep-alive to reuse the
  connection); browsers open ~6 parallel connections per host to compensate.
- **HTTP/2** — binary, **multiplexed** streams over one TCP connection; **HPACK** header
  compression; (largely deprecated) server push.
- **QUIC** — a transport protocol over **UDP** that bundles TLS 1.3 and multiplexed streams,
  eliminating TCP-level HOL blocking. **HTTP/3** = HTTP over QUIC.
- **gRPC** — an RPC framework over HTTP/2 using **Protocol Buffers** (compact binary, schema-first);
  supports unary and streaming calls.
- **REST** — an architectural style over HTTP using resources, verbs, and (usually) JSON.
- **GraphQL** — a query language letting clients request exactly the fields they need from one
  endpoint.
- **WebSocket** — a persistent, **bidirectional**, full-duplex connection upgraded from HTTP.
- **Server-Sent Events (SSE)** — a one-way **server→client** stream over a long-lived HTTP response.

## 4. Deep dive

### 4.1 The HOL-blocking saga (why HTTP kept changing)

**HTTP/1.0/1.1 — application-layer HOL blocking.** One connection handles one request at a time. With
keep-alive you reuse the connection, but request #2 waits for #1's response to finish ("pipelining"
existed but was broken in practice). A page with 100 assets is gated by serializing them over a few
connections. Browsers hack around it by opening **~6 connections per host** (and developers hack
further with "domain sharding") — each connection paying its own TCP+TLS handshake
([Ch 14](ch14-tls-and-connections.md)).

```
HTTP/1.1:   conn ──[req1───resp1]──[req2───resp2]──[req3───resp3]──   (serial; #2 waits for #1)
```

**HTTP/2 — multiplexing kills *application*-layer HOL blocking.** One TCP connection carries many
**streams** at once, interleaved as binary frames. Requests no longer wait in line; 100 assets flow
concurrently over a *single* connection. Plus **HPACK** compresses the repetitive headers (cookies,
user-agent) that bloat every request. Result: fewer connections, fewer handshakes, far better
parallelism — a big win, usually free (flip it on at your LB/CDN).

```
HTTP/2:   conn ══╤═ stream1 frames ═╤═ stream3 ═╤═ stream2 ═╤══   (interleaved over ONE conn)
```

**But HTTP/2 exposed *transport*-layer HOL blocking.** All those streams ride one **TCP** connection,
and TCP guarantees in-order delivery of *its* byte stream. If one packet is lost, TCP holds back
*all* subsequent bytes — including other, unrelated streams — until the lost packet is retransmitted.
So a single dropped packet stalls every multiplexed stream. On lossy networks (mobile!), HTTP/2
could be *worse* than HTTP/1.1's separate connections.

**HTTP/3 / QUIC — fix it at the transport.** QUIC abandons TCP and builds a new reliable, multiplexed
transport on **UDP**, where streams are **independent**: a lost packet only stalls *its own* stream,
not the others. QUIC also:
- **Bundles TLS 1.3** into the transport handshake → connection setup in **1 RTT**, and **0-RTT** for
  resumed connections (send data with the first packet).
- Enables **connection migration**: the connection is identified by a connection ID, not the IP/port
  4-tuple, so switching networks (Wi-Fi ↔ cellular) doesn't drop it.

```
HTTP/3/QUIC over UDP:  independent streams; a lost packet stalls only its own stream
                       TLS 1.3 built in → 1-RTT (0-RTT resumed) + connection migration
```

The arc in one line: **HTTP/2 multiplexed at the app layer but inherited TCP's HOL blocking; QUIC
moved multiplexing into the transport to finally remove it.** (Downsides of QUIC: UDP is sometimes
throttled/blocked by middleboxes, and it pushes congestion/loss handling into user space, costing
more CPU — but for lossy/mobile/global traffic it's a clear win, which is why CDNs offer it widely.)

### 4.2 Connection setup costs (why versions matter for latency)

Recall [Ch 4](../01-foundations/ch04-life-of-a-request.md): round-trips are the latency tax.

| | Fresh connection setup before first byte |
|---|---|
| HTTP/1.1 + TLS 1.2 | TCP (1 RTT) + TLS (2 RTT) = **3 RTT** |
| HTTP/2 + TLS 1.3 | TCP (1 RTT) + TLS 1.3 (1 RTT) = **2 RTT** |
| HTTP/3 (QUIC) | **1 RTT** (TLS folded in); **0 RTT** if resuming |

At 100 ms/RTT, that's 300 ms vs 200 ms vs 100 ms (or ~0) of pure setup — *per new connection*. This
is why **connection reuse** ([Ch 14](ch14-tls-and-connections.md)) and HTTP/2/3 are top-tier latency
optimizations, especially on high-latency mobile links.

### 4.3 API protocols: REST vs gRPC vs GraphQL

These are *application* protocols (covered in depth for API design in
[Ch 47](../10-architecture-delivery/ch47-api-design-and-versioning.md)); here's the protocol-level
contrast:

| | **REST** | **gRPC** | **GraphQL** |
|---|----------|----------|-------------|
| Transport | HTTP/1.1 or 2, JSON | **HTTP/2**, Protobuf (binary) | HTTP, JSON, one endpoint |
| Shape | resources + verbs | **RPC** methods, schema-first (`.proto`) | client-specified queries |
| Payload | human-readable, larger | compact binary, fast (de)serialize | exactly the fields asked |
| Streaming | limited (SSE/WS) | **native** (client/server/bi-di) | subscriptions |
| Browser-native | ✅ | ⚠️ needs grpc-web/proxy | ✅ |
| Best for | public APIs, simplicity, caching | **internal service-to-service**, low latency, streaming | flexible clients, avoiding over/under-fetching |

> **The common pattern:** **REST or GraphQL at the public edge** (browser-friendly, cacheable,
> ergonomic) and **gRPC internally** between services (compact, fast, streaming, schema-enforced).
> The API gateway/BFF ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)) bridges
> the two — REST/GraphQL outside, gRPC inside.

### 4.4 Real-time: WebSockets vs SSE vs polling

When the server needs to *push* to the client (chat, live scores, notifications, collaborative
editing), request/response isn't enough. Options, from cheap to powerful:

```mermaid
flowchart TB
    P["Short polling<br/>client asks every N s"] --> L["Long polling<br/>hold request open until data"]
    L --> SSE["SSE<br/>server→client stream (one-way)"]
    SSE --> WS["WebSocket<br/>full-duplex, bidirectional"]
```

- **Short polling:** client requests every few seconds. Dead simple, works everywhere, but wasteful
  (mostly empty responses) and laggy. Fine for low-frequency, non-critical updates.
- **Long polling:** server holds the request open until it has data, then responds; client
  immediately re-requests. Near-real-time over plain HTTP; more efficient than short polling but
  still one message per request and connection churn.
- **Server-Sent Events (SSE):** a single long-lived HTTP response streaming **server→client** events.
  Simple, auto-reconnects, works over HTTP/2, great for *one-way* feeds (notifications, live updates,
  token streaming from an LLM). Can't send client→server over the same channel (use normal requests
  for that).
- **WebSockets:** a persistent, **bidirectional**, full-duplex channel (upgraded from HTTP). The
  right tool when *both* sides push frequently — chat, multiplayer games, collaborative editing,
  live trading. Costs: it's a stateful long-lived connection, so it complicates load balancing and
  scaling (sticky/affinity or a pub/sub backplane like Redis to fan messages across server
  instances — recall statelessness, [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)),
  and you manage reconnection/heartbeats yourself.

> **Rule of thumb:** one-way server push → **SSE** (simplest that works); true two-way, high-
> frequency → **WebSockets**; occasional, low-stakes updates → **(long) polling**. Don't reach for
> WebSockets when SSE or a poll will do — they're the most operationally expensive option.

### 4.5 Scaling stateful connections

WebSockets/SSE break the comfortable statelessness of Part II: a connection lives on *one* server
for minutes/hours. To scale them:
- Hold connection state minimally; keep app state in shared stores
  ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
- Use a **pub/sub backplane** (Redis, Kafka) so a message produced anywhere reaches the server
  holding the relevant client's socket ([Ch 37](../08-async-event-driven/ch37-message-queues-and-brokers.md)).
- Load-balance with affinity or a connection-aware layer; plan for mass reconnect storms (if a server
  drops, thousands reconnect at once — a thundering herd, [Ch 8](../02-scaling-compute/ch08-load-balancing.md)).

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | Plain HTTP/1.1 + JSON/REST is totally fine. Use polling for any "real-time" need. Don't overthink protocols. | Many assets per page feel slow over HTTP/1.1; chatty polling wastes resources as users grow. |
| 🟡 **Growth** | 100s–1,000s req/s | Enable **HTTP/2** at the LB/CDN (free win); reuse connections; adopt **SSE/WebSockets** for genuine real-time; consider **gRPC** as internal calls multiply. | TCP HOL blocking on lossy/mobile networks; WebSocket scaling (state, fan-out); serialization cost between services. |
| 🟠 **Scale** | 10k+ req/s, multi-region | **HTTP/3/QUIC** at the edge (mobile/global users); **gRPC** standard for east-west; WebSocket fleets backed by a pub/sub backplane; protocol choices per surface. | Stateful connection scaling, reconnect storms, middlebox/UDP issues, protocol sprawl across teams. |
| 🔴 **Hyperscale** | global, millions QPS | QUIC/HTTP3 broadly; highly optimized binary protocols internally; massive real-time fleets with sharded pub/sub; protocols co-designed with the network stack and CDN. | Per-connection efficiency, congestion control, and global real-time consistency become the frontier. |

## 6. Trade-offs & decision guide

- **HTTP version: newer is faster, but mind the network.** HTTP/2 is an easy win over 1.1 for
  asset-heavy pages; HTTP/3/QUIC wins on lossy/mobile/global links (no TCP HOL, 0-RTT, migration) but
  costs more CPU and can be blocked by middleboxes. Enable 2 broadly; add 3 at the edge.
- **gRPC vs REST.** gRPC = compact, fast, streaming, schema-enforced — ideal *internally*; but it's
  not browser-native (needs grpc-web/a proxy) and is less human-debuggable than JSON. REST =
  ubiquitous, ergonomic, cacheable, browser-native — ideal at the *public edge*. Use both, bridged
  at the gateway.
- **GraphQL.** Solves over/under-fetching for diverse clients (great for mobile + web from one graph)
  but adds server complexity, caching difficulty, and query-cost/abuse concerns. Worth it when client
  data needs genuinely vary.
- **Real-time: SSE vs WebSocket vs polling.** Polling is simplest and statelessly scalable but
  wasteful/laggy; SSE is simple one-way streaming; WebSockets are powerful bidirectional but stateful
  and operationally heavy. **Pick the least powerful option that meets the need.**
- **Statelessness vs persistent connections.** WebSockets/SSE trade Part II's easy statelessness for
  real-time capability; budget for the backplane and reconnect handling.

**Decision guide:**
1. Browser-facing API? → **REST/GraphQL over HTTP/2 (or 3)**; enable HTTP/2+ everywhere.
2. Internal service-to-service? → **gRPC** (HTTP/2 + Protobuf), bridged at the gateway.
3. Server→client push only? → **SSE.** Two-way high-frequency? → **WebSockets.** Occasional updates?
   → **polling.**
4. Mobile/global/lossy networks? → push **HTTP/3/QUIC** at the edge.

## 7. Failure modes & war stories

- **HTTP/2 worse than HTTP/1 on bad networks.** A team rolled out HTTP/2 and saw *regressions* for
  mobile users on lossy connections — because all streams shared one TCP connection and a single
  packet loss stalled everything (TCP HOL blocking). HTTP/3/QUIC, with independent streams, fixed it.
  The lesson: multiplexing over TCP just *relocates* HOL blocking to the transport.
- **Domain sharding that backfired under HTTP/2.** A site kept its HTTP/1.1-era trick of sharding
  assets across many subdomains to get more parallel connections; under HTTP/2 (one efficient
  multiplexed connection) this *hurt* — each shard forced extra DNS lookups and TLS handshakes.
  Optimizations for one protocol can be pessimizations for the next.
- **WebSocket fan-out without a backplane.** A chat app scaled to multiple server instances, but a
  message arriving on server A couldn't reach a recipient whose socket was on server B — messages
  silently went missing for half of users. A Redis/Kafka pub/sub backplane to route messages across
  instances was the fix (the statelessness problem from [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)
  in real-time form).
- **Reconnect storm.** A WebSocket server restarted and tens of thousands of clients reconnected in
  the same second, overwhelming the fleet (thundering herd). Jittered backoff on reconnect and
  capacity headroom were required.
- **gRPC through a naive L7 proxy.** A proxy that didn't understand HTTP/2 stream multiplexing pinned
  all of a client's gRPC calls to one backend connection, defeating load balancing (gRPC keeps one
  long-lived connection). Needed an L7 LB/mesh that balances at the *request/stream* level, not the
  connection level ([Ch 8](../02-scaling-compute/ch08-load-balancing.md), [Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)).

## 8. Summary & cheat sheet

- The story is **head-of-line blocking**: **HTTP/1.1** serializes requests (app-layer HOL) →
  **HTTP/2** multiplexes streams over one TCP conn (kills app-layer HOL, adds HPACK) but inherits
  **TCP HOL blocking** → **HTTP/3/QUIC** runs independent streams over **UDP** with TLS 1.3 built in
  (1-RTT/0-RTT, connection migration) to finally remove it.
- **Enable HTTP/2 everywhere** (free win for asset-heavy pages); add **HTTP/3** at the edge for
  mobile/global/lossy networks.
- **gRPC** (HTTP/2 + Protobuf) for fast, streaming, schema-enforced **internal** calls; **REST/
  GraphQL** at the **public edge**; bridge at the gateway. GraphQL fixes over/under-fetching at the
  cost of server/caching complexity.
- **Real-time:** **SSE** for one-way server push (simplest), **WebSockets** for two-way high-frequency
  (powerful but stateful), **polling** for occasional updates. Pick the least powerful option that
  works.
- Persistent connections (WS/SSE) **break easy statelessness** → need a **pub/sub backplane** and
  reconnect/affinity handling.

### Quick card

```
HTTP/1.1 = serial (app HOL) | HTTP/2 = multiplexed/HPACK (TCP HOL) | HTTP/3=QUIC/UDP (no HOL, 0-RTT, migration)
setup RTTs: H1+TLS1.2=3 · H2+TLS1.3=2 · H3=1 (0 resumed) → reuse connections, enable H2/H3
internal RPC → gRPC (HTTP/2+Protobuf) | public API → REST/GraphQL | bridge at gateway
push one-way → SSE | two-way high-freq → WebSocket | occasional → polling
WS/SSE = stateful → pub/sub backplane (Redis/Kafka) + reconnect/affinity
```

## 9. Further reading

- *High Performance Browser Networking*, Ilya Grigorik (free online) — the definitive treatment of
  HTTP/1.1/2, TLS, WebSockets, and transport.
- RFC 9114 (HTTP/3) and the QUIC RFCs (9000–9002); Cloudflare's QUIC/HTTP3 blog series.
- gRPC documentation and the Protocol Buffers guide.
- MDN: Server-Sent Events and WebSockets API references.
- "HTTP/2 is not as fast as you think" / QUIC HOL-blocking analyses — the nuance behind the versions.
- Next: [Ch 14 — TLS, mTLS & the Economics of Connections](ch14-tls-and-connections.md), the
  encryption and connection-reuse layer underneath all of these.

---
_Part: III - The Edge & The Network | Prev: [Ch 12 — CDNs & Edge Compute](ch12-cdn-and-edge.md) | Next: [Ch 14 — TLS, mTLS & the Economics of Connections](ch14-tls-and-connections.md) | [Index](../../README.md)_
