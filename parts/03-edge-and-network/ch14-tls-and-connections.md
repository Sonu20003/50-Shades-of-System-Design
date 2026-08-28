---
type: chapter
chapter: 14
part: "III - The Edge & The Network"
title: "TLS, mTLS & the Economics of Connections"
slug: tls-and-connections
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [life-of-a-request, web-protocols]
---

# Chapter 14 - TLS, mTLS & the Economics of Connections

> **The one-line promise:** After this chapter you'll understand how TLS secures a connection and
> what its handshake costs in round-trips, why **connection reuse** (keep-alive, pooling) is one of
> the highest-leverage optimizations in the stack, and how mTLS underpins zero-trust service-to-
> service security.

---

## 1. Why this matters

Every chapter in Part III has been circling one number: **the round-trip**. DNS, anycast, CDNs, and
HTTP versions all exist largely to reduce how many round-trips a request pays and how far each one
travels. TLS is where that battle gets concrete and where the most common, most fixable performance
mistake lives.

Here's the mistake, and it's everywhere: a service (or a client library) opens a **fresh TCP+TLS
connection for every request**. Each fresh HTTPS connection to a distant peer costs ~2–3 round-trips
of pure setup *before any data moves* ([Ch 13](ch13-web-protocols.md)) — at 50–100 ms/RTT that's
100–300 ms of latency added to *every single call*, plus real CPU spent on the cryptographic
handshake. Reuse the connection instead, and that cost is paid *once* and amortized across thousands
of requests. Teams have cut p99 latency in half and slashed CPU by changing one thing: stop creating
connections, start pooling them. This is the "economics of connections," and it's free money.

The flip side is security. TLS is non-negotiable (encrypt everything, in transit *and* increasingly
inside your own network). And as systems decompose into many services over untrusted networks,
**mutual TLS (mTLS)** — where both sides prove their identity — becomes the foundation of
**zero-trust**: never trust the network, always verify. This chapter ties the performance and
security stories together, because they're the same story: connections are precious, so set them up
securely and then *keep them*.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Explain what **TLS** provides (confidentiality, integrity, authentication) and walk the **handshake**.
- [ ] Quantify the **round-trip cost** of TLS 1.2 vs 1.3 and the role of **session resumption** and **0-RTT**.
- [ ] Explain **certificates, CAs, the chain of trust**, and why expiry/rotation is an operational hazard.
- [ ] Describe **keep-alive** and **connection pooling**, and size pools sensibly.
- [ ] Define **mTLS** and how it enables **zero-trust** service-to-service auth.
- [ ] Decide **where to terminate TLS** (edge, re-encrypt, end-to-end) per trust model.

## 3. Core concepts

- **TLS (Transport Layer Security)** — the protocol (successor to SSL) that encrypts and
  authenticates connections. "HTTPS" = HTTP over TLS.
- **TLS provides three things:** **confidentiality** (encryption), **integrity** (tamper detection),
  **authentication** (you're really talking to who you think — via certificates).
- **Handshake** — the negotiation that authenticates the server and establishes session keys. Costs
  round-trips.
- **Certificate** — a signed document binding a public key to a domain identity; issued by a
  **Certificate Authority (CA)**.
- **Chain of trust** — your cert is signed by an intermediate CA, signed by a root CA your client
  already trusts; the client verifies the chain up to a trusted root.
- **Session resumption** — reusing previously negotiated key material to skip most of a later
  handshake (session IDs/tickets; PSK in TLS 1.3).
- **0-RTT** — TLS 1.3 feature: send application data in the *first* packet of a resumed connection
  (with caveats).
- **Keep-alive** — keeping a TCP/TLS connection open to serve multiple requests instead of
  reconnecting.
- **Connection pool** — a managed set of reusable, already-established connections to a peer.
- **mTLS (mutual TLS)** — both client *and* server present and verify certificates; each proves its
  identity to the other.
- **TLS termination** — the point where encryption is decrypted (edge LB, proxy, or the app).

## 4. Deep dive

### 4.1 The TLS handshake (and its cost)

After TCP connects (1 RTT), TLS negotiates: agree on cipher suite, the server proves its identity
with a certificate, and both derive shared session keys.

```
TLS 1.2 (older):                          TLS 1.3 (modern):
  ClientHello        ─────►                 ClientHello + key share ─────►
            ◄───── ServerHello, cert                  ◄───── ServerHello, cert, Finished
  key exchange       ─────►                 Finished + DATA          ─────►
            ◄───── Finished                 = 1 RTT to first byte
  = 2 RTT to first byte                     (0-RTT possible on resume)
```

| | RTT before app data (on top of TCP's 1 RTT) |
|---|---|
| TLS 1.2 fresh | **2 RTT** |
| TLS 1.3 fresh | **1 RTT** |
| TLS 1.3 resumed | **0 RTT** (data in first flight) |
| QUIC/HTTP3 ([Ch 13](ch13-web-protocols.md)) | folds TCP+TLS → **1 RTT**, **0-RTT** resumed |

**Always use TLS 1.3.** It halves the fresh-handshake round-trips vs 1.2, drops obsolete/insecure
ciphers, and enables 0-RTT resumption. Beyond round-trips, the handshake also burns **CPU** (the
asymmetric crypto / key exchange) — which at high connection-churn rates becomes a real cost, and is
why hardware/edge TLS offload and *reusing* connections matter.

### 4.2 Session resumption & 0-RTT

A full handshake every time is wasteful when you keep talking to the same peer. **Resumption** lets a
client and server skip re-authenticating and re-deriving from scratch:
- **Session tickets / IDs (TLS 1.2/1.3):** the server hands the client an encrypted blob representing
  the session; on reconnect the client presents it to resume quickly.
- **TLS 1.3 PSK + 0-RTT:** resume *and* send application data in the very first packet — zero
  round-trips. **Caveat:** 0-RTT data is **replayable** by an attacker, so it must only carry
  **idempotent** requests ([Ch 43](../09-resilience/ch43-idempotency-retries-breakers.md)) — never a
  "transfer money" POST. Use it for safe GETs.

### 4.3 Certificates, CAs, and the expiry hazard

A certificate binds a public key to a domain, signed by a CA your client trusts via the **chain of
trust** (leaf → intermediate → root). The client validates: signature chain, domain match, validity
dates, revocation status.

Operational realities that bite:
- **Expiry = outage.** A certificate that lapses makes every client refuse the connection — instant,
  total, and embarrassingly common (it has taken down major services repeatedly). **Automate
  renewal** (ACME / Let's Encrypt, cloud-managed certs) and **alert on upcoming expiry** like the
  production dependency it is.
- **Rotation:** short-lived certs (now the norm, e.g. 90 days or less) mean rotation must be
  automatic; manual cert management does not scale.
- **Revocation** (CRL/OCSP) is famously fragile; **OCSP stapling** (server attaches a fresh
  revocation proof) avoids an extra client round-trip to the CA.
- **Misissuance/trust:** the whole system rests on CAs behaving; certificate transparency logs and
  pinning (carefully!) mitigate.

> The cert is part of your **critical path and your availability budget**
> ([Ch 2](../01-foundations/ch02-requirements-and-slos.md)). Treat expiry/rotation as SRE work, not
> a once-a-year chore.

### 4.4 The economics of connections: reuse is (almost) everything

Now the performance payoff. Setting up a connection costs round-trips (TCP + TLS) **and** CPU. So the
golden rule: **establish once, reuse many times.**

**Keep-alive** keeps a connection open after a response so the next request skips the entire setup:

```
Without keep-alive:  [TCP+TLS setup][req/resp][close] [TCP+TLS setup][req/resp][close] ...
                      ^ pay ~2-3 RTT + CPU EVERY request

With keep-alive:     [TCP+TLS setup][req/resp][req/resp][req/resp]...
                      ^ pay setup ONCE, amortized across many requests
```

**Connection pooling** is keep-alive for clients/services: maintain a pool of already-open
connections to each peer (DB, cache, downstream service) and hand them out per request. This is the
single most impactful fix for "why is our service-to-service latency so high?" — without pooling, an
internal call that should take 2 ms pays 100+ ms of handshake.

**Sizing the pool** (Little's Law again, [Ch 3](../01-foundations/ch03-estimation-and-capacity.md);
[Ch 10](../02-scaling-compute/ch10-concurrency-models.md)): `connections ≈ arrival_rate × time_per_call`.
Too few → requests queue waiting for a free connection; too many → you exhaust the *peer's* limits
(the DB connection cliff, [Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)) and
waste memory. Also tune **keep-alive timeouts** (how long idle connections stay open — too short
churns, too long holds resources) and respect peer/proxy idle limits so you don't reuse a connection
the other side already closed.

**Where HTTP versions help:** HTTP/2 and HTTP/3 multiplex many requests over *one* connection
([Ch 13](ch13-web-protocols.md)), so you need far fewer connections and pay setup far less often —
the protocol and the pooling story reinforce each other.

### 4.5 mTLS and zero-trust

Normal "one-way" TLS authenticates the *server* to the client (you verify you're talking to the real
`bank.com`). **mTLS** adds the reverse: the *client* also presents a certificate, so **both sides
prove their identity.**

```mermaid
flowchart LR
    A["Service A<br/>(presents cert A)"] <-->|both verify each other's certs| B["Service B<br/>(presents cert B)"]
```

This is the cryptographic backbone of **zero-trust networking**: *never trust the network, always
verify identity.* Instead of assuming "traffic inside our VPC is safe," every service-to-service call
mutually authenticates, so a foothold on the internal network can't freely impersonate services.

Doing mTLS by hand across hundreds of services (issuing, distributing, rotating certs; verifying on
every call) is painful — which is exactly why the **service mesh**
([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)) exists: sidecar proxies
transparently establish mTLS for all east-west traffic and automate cert rotation, so application
code stays oblivious. mTLS is also common for high-security APIs and partner integrations.

### 4.6 Where to terminate TLS

Three models, chosen by trust and need (revisits [Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)):

| Model | TLS ends at… | Internal hop | Use when |
|-------|--------------|--------------|----------|
| **Edge termination** | LB/CDN/gateway | plaintext HTTP | trusted/isolated internal network; simplest, lets edge read/route/cache |
| **Re-encryption (TLS bridging)** | edge, then new TLS to backend | TLS/mTLS | you don't trust the internal network either (zero-trust) |
| **End-to-end / passthrough** | the app itself | encrypted throughout | strict compliance; edge must not see plaintext (loses L7 features) |

Terminating at the edge centralizes cert management and unlocks L7 features (routing, caching, WAF);
re-encrypting or mTLS-internally is the zero-trust default at scale; full passthrough is for the
strictest requirements at the cost of edge intelligence.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | TLS via a free automated cert (Let's Encrypt / managed). TLS 1.3. Use a client library that pools connections by default. Don't think harder. | A library that opens a connection per request quietly adds latency; a forgotten cert expires. |
| 🟡 **Growth** | 100s–1,000s req/s | Terminate TLS at the LB/reverse proxy (central cert management); **connection pooling** for all DB/cache/downstream calls; automate renewal + expiry alerts; enable HTTP/2. | Per-request connection churn between services; cert rotation across more endpoints; internal traffic still plaintext-trusting. |
| 🟠 **Scale** | 10k+ req/s, multi-AZ/region | **mTLS for east-west** (often via a service mesh) → zero-trust; tuned pools/keep-alive per dependency; TLS offload at the edge; OCSP stapling; HTTP/3 at the edge. | Cert/identity management at fleet scale; pool sizing vs downstream limits; handshake CPU at high churn. |
| 🔴 **Hyperscale** | global, millions QPS | Automated, short-lived certs and rotation everywhere; mesh-managed mTLS for millions of internal connections; aggressive resumption/0-RTT; connection reuse engineered end-to-end. | Identity/PKI at planetary scale, crypto CPU budgets, and global cert/rotation orchestration. |

## 6. Trade-offs & decision guide

- **Security vs latency/CPU.** TLS costs round-trips and CPU, but the answer is **not** "less TLS" —
  it's **TLS 1.3 + resumption + connection reuse**, which makes encryption nearly free per request.
  Encrypt everything; just don't re-handshake constantly.
- **Connection reuse vs resource holding.** Pooling/keep-alive slashes latency but holds open
  connections (memory on both ends, and you can exhaust a downstream's connection limit). Size pools
  with Little's Law to the *downstream's* capacity; tune idle timeouts. Bigger is not safer.
- **0-RTT speed vs replay risk.** 0-RTT resumption is the fastest, but early data is replayable →
  restrict it to **idempotent** requests. Don't 0-RTT a state-changing POST.
- **Where to terminate TLS.** Edge termination = simplest + L7 features but plaintext internally;
  re-encrypt/mTLS = zero-trust at extra latency/management; passthrough = strictest but blinds the
  edge. Match to your trust model and compliance.
- **mTLS yourself vs service mesh.** Hand-rolled mTLS across many services is a cert-management
  nightmare; a mesh automates it but adds a platform layer and sidecar overhead
  ([Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)). At scale, the mesh wins.

**Decision guide:**
1. **Always** TLS 1.3, automated certs, expiry alerting. No exceptions for "internal" services at
   scale.
2. **Always** pool/keep-alive connections to DBs, caches, and downstream services; size pools to the
   downstream.
3. Untrusted internal network / zero-trust requirement? → **mTLS east-west** (via a mesh).
4. Need edge L7 features (routing/caching/WAF)? → **terminate at the edge** (re-encrypt if internal
   trust is low).

## 7. Failure modes & war stories

- **The expired certificate outage.** A cert lapsed (renewal automation broken, or a manual cert
  nobody owned); every client refused the TLS connection and the service went fully dark — a
  recurring, high-profile outage class across the industry. Automate renewal and **alert well before
  expiry**; certs are a production dependency.
- **Connection-per-request latency tax.** An internal client created a new HTTPS connection for every
  call; p99 was dominated by handshakes, and CPU was burning on crypto setup. Enabling connection
  pooling cut latency dramatically and freed CPU — a one-line config change worth a hardware upgrade.
- **Pool exhaustion vs downstream cliff.** One team set client pools tiny and requests queued behind
  a handful of connections; another set them huge and exhausted the database's connection limit
  ([Ch 19](../04-data-foundations/ch19-query-optimization-pooling.md)). Both are sizing failures;
  Little's Law sized to the *downstream* is the fix.
- **0-RTT replay.** A service accepted a non-idempotent request over TLS 1.3 early data; an attacker
  replayed the captured 0-RTT packet and the action executed twice. 0-RTT must be limited to
  idempotent operations.
- **Reused-but-dead connection.** A pooled connection had been closed by the peer/proxy (idle
  timeout) but the client tried to reuse it, causing intermittent errors. Tune idle timeouts below
  the peer's and validate/retry on stale connections.
- **"Internal traffic is safe."** A breach of one internal host let the attacker freely impersonate
  services because the network was implicitly trusted (no mTLS). Zero-trust + mTLS would have
  required cryptographic identity for each call, containing the blast radius
  ([Ch 50](../11-operate-secure-optimize/ch50-security-at-scale.md)).

## 8. Summary & cheat sheet

- **TLS** gives confidentiality, integrity, and authentication. **Use TLS 1.3** — it's **1 RTT** to
  first byte (vs 2 for 1.2), **0-RTT** on resume, and drops weak ciphers.
- The handshake costs **round-trips and CPU**, so the golden rule is **establish once, reuse many**:
  **keep-alive + connection pooling** is one of the highest-leverage, lowest-effort optimizations in
  the stack (often halves internal latency).
- **Size pools with Little's Law to the downstream's capacity**; tune keep-alive/idle timeouts; HTTP/2
  & HTTP/3 multiplexing means fewer connections.
- **Certificates expire → outages.** Automate renewal (ACME/managed), alert on expiry, use OCSP
  stapling; treat certs as a critical-path dependency.
- **0-RTT only for idempotent requests** (replay risk).
- **mTLS** = both sides prove identity → the foundation of **zero-trust** east-west security, best
  automated by a **service mesh**.
- **Where to terminate TLS** is a trust decision: edge (simple + L7 features), re-encrypt/mTLS
  (zero-trust), or end-to-end passthrough (strictest).

### Quick card

```
TLS 1.3: 1-RTT fresh, 0-RTT resumed (idempotent only!). Always 1.3. HTTPS everywhere.
handshake = round-trips + CPU → REUSE: keep-alive + connection pooling = huge win
pool size = λ·W sized to DOWNSTREAM; tune idle timeouts; H2/H3 multiplex → fewer conns
certs expire = outage → automate renewal (ACME) + alert; OCSP stapling
mTLS = both sides authenticate → zero-trust east-west → automate via service mesh
terminate TLS: edge (simple+L7) | re-encrypt/mTLS (zero-trust) | passthrough (strict)
```

## 9. Further reading

- *High Performance Browser Networking*, Grigorik — TLS, handshakes, resumption, and connection
  management, all in depth.
- RFC 8446 (TLS 1.3) and Cloudflare's TLS 1.3 / 0-RTT blog posts.
- *Bulletproof TLS and PKI*, Ivan Ristić — the definitive practical TLS/PKI reference.
- Let's Encrypt / ACME docs — automated certificate issuance and renewal.
- BeyondCorp papers (Google) and Istio/Linkerd mTLS docs — zero-trust and mesh-managed mTLS.
- Next: Part IV ([Ch 15 — Relational Databases & ACID](../04-data-foundations/ch15-relational-and-acid.md)) —
  we leave the network and descend into the data tier, the heart of the book.

---
_Part: III - The Edge & The Network | Prev: [Ch 13 — Web Protocols: HTTP/1→2→3, QUIC, gRPC, WebSockets](ch13-web-protocols.md) | Next: [Ch 15 — Relational Databases & ACID](../04-data-foundations/ch15-relational-and-acid.md) | [Index](../../README.md)_
