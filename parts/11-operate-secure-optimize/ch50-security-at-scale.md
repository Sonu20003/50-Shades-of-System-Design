---
type: chapter
chapter: 50
part: "XI - Operate, Secure & Optimize"
title: "Security at Scale: AuthN/Z, Secrets, DDoS & Zero Trust"
slug: security-at-scale
status: done
difficulty: 3   # 1 (intro) .. 5 (deep theory)
last_updated: 2026-06-21
prerequisites: [tls-and-connections, service-comms-and-mesh, rate-limiting]
---

# Chapter 50 - Security at Scale: AuthN/Z, Secrets, DDoS & Zero Trust

> **The one-line promise:** After this chapter — the last of the 50 — you'll understand security as a
> system-design concern woven through every layer: **authentication vs authorization**, managing
> **secrets**, defending against **DDoS** and the OWASP classics, and the **zero-trust** model that
> replaces "trust the network" with "verify everything" — because at scale, security isn't a feature you
> add, it's a property you design in (or painfully bolt on after a breach).

---

## 1. Why this matters

We end where every responsible design must: **security**. It's last not because it's least, but because it
**cuts across everything** in this book — every component (gateway, database, cache, queue, service mesh),
every layer (edge, network, data), every chapter is also a *security* surface. And it's the one area where a
single mistake can be catastrophic and irreversible: a data breach exposes millions of users' data
permanently, destroys trust, triggers legal/regulatory consequences (GDPR fines), and can end a company. You
can recover from downtime; you cannot un-leak a database.

The defining mindset is **defense in depth**: no single control is sufficient, so you layer many, assuming
each *will* eventually fail. And the modern evolution is **zero trust**: the old model — a hard perimeter
(firewall) with a soft, trusted interior ("once you're inside the network, you're trusted") — fails
catastrophically at scale, because one compromised internal host ([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md))
then has free rein. Zero trust flips it: **never trust, always verify** — every request, internal or
external, is authenticated and authorized, and the network grants no implicit trust (this is *why* the
mTLS-everywhere of [Ch 14](../03-edge-and-network/ch14-tls-and-connections.md) and the service mesh
[Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md) exist). This chapter is a system
designer's tour of security — not a comprehensive security course, but the concerns you *must* design for:
identity (authn/z), secrets, the OWASP classics, DDoS defense, and the zero-trust architecture that ties them
together. Security designed in from the start is robust; security bolted on after a breach is a permanent
liability. This is the capstone of the 50.

## 2. Learning objectives

After this chapter you should be able to:

- [ ] Distinguish **authentication (who are you?)** from **authorization (what may you do?)** and implement both at scale.
- [ ] Compare **session-based vs token-based (JWT/OAuth2/OIDC)** auth and their trade-offs.
- [ ] Manage **secrets** properly (never in code/config; vaults, rotation, least privilege).
- [ ] Recognize and defend the **OWASP Top 10** classics (injection, broken access control, etc.).
- [ ] Defend against **DDoS** with layered mitigations (edge, rate limiting, scaling).
- [ ] Explain **zero trust** and **defense in depth**, and apply **least privilege** and **encryption everywhere**.

## 3. Core concepts

- **Authentication (AuthN)** — verifying **who** a client is (login, token, certificate). "Are you who you
  claim?"
- **Authorization (AuthZ)** — deciding **what** an authenticated client may do (permissions, roles). "Are you
  allowed to do this?"
- **Session-based auth** — server stores session state; client holds a session ID (cookie).
- **Token-based auth (JWT)** — a signed, self-contained token the client presents; stateless to verify.
- **OAuth2 / OIDC** — delegated authorization (OAuth2) and authentication (OpenID Connect) standards ("log in
  with Google," third-party access via scopes/tokens).
- **Secret** — a credential (DB password, API key, private key, token) that must be protected.
- **Secrets manager / vault** — a system for storing, accessing, rotating secrets (HashiCorp Vault, AWS
  Secrets Manager).
- **Zero trust** — a security model where **no implicit trust** is granted by network location; every request
  is authenticated and authorized.
- **Defense in depth** — layering multiple independent controls so the failure of one doesn't breach the
  system.
- **Least privilege** — granting each component/user the **minimum** permissions needed.
- **DDoS (Distributed Denial of Service)** — overwhelming a system with traffic from many sources to deny
  service.

## 4. Deep dive

### 4.1 Authentication vs authorization (don't conflate them)

Two distinct questions, often confused, both required:
- **Authentication (AuthN):** *who are you?* Verified by something you know (password), have (a token/device),
  or are (biometric) — ideally **multi-factor (MFA)**. Output: a verified **identity**.
- **Authorization (AuthZ):** *what are you allowed to do?* Given an authenticated identity, check permissions —
  via **RBAC** (role-based: "admins can delete"), **ABAC** (attribute-based: "owner can edit their own
  resource"), or policies. Output: allow/deny for *this* action on *this* resource.

```
request → AUTHENTICATE (who?) → AUTHORIZE (allowed to do THIS?) → handle
```

The classic, devastating bug is **broken authorization**: a system authenticates you (you're logged in) but
fails to *authorize* properly — so user A can access user B's data by changing an ID in the URL
(`/orders/123` → `/orders/124`). This is **IDOR (Insecure Direct Object Reference)** / broken access control,
the **#1 item on the OWASP Top 10**. **Authentication is not authorization** — every request must check that
*this identity* may perform *this action on this specific resource*, not merely that they're logged in.

### 4.2 Session vs token auth (and where state lives)

How do you carry identity across stateless requests ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md))?

| | **Session-based** | **Token-based (JWT)** |
|---|-------------------|----------------------|
| State | server stores session (Redis/DB); client holds session ID | self-contained signed token; server stores nothing |
| Verify | look up session (a round-trip) | verify signature (no lookup) — stateless |
| Scaling | needs shared session store ([Ch 25](../05-caching/ch25-distributed-caching.md)) | scales freely (no shared state) |
| Revocation | **easy** (delete the session) | **hard** (token valid until expiry) |
| Best for | traditional web apps, when revocation matters | APIs, microservices, SPAs, mobile |

- **Session-based:** the server is the source of truth; revoking access is instant (delete the session). The
  cost is a shared session store and a lookup per request ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)
  externalized state).
- **Token-based (JWT):** a signed token contains the identity/claims; any service can verify it by checking
  the **signature** without a central lookup — great for stateless microservices
  ([Ch 45–46](../10-architecture-delivery/ch45-monolith-vs-microservices.md)). The catch: **revocation is
  hard** — a stolen/issued token is valid until it expires, so you use **short-lived access tokens** (minutes)
  + **refresh tokens**, and a revocation list for emergencies. **Never put secrets in a JWT** (it's signed,
  not encrypted — anyone can read the payload), and always **verify the signature** (the classic JWT bug:
  accepting `alg: none` or an unverified token).
- **OAuth2/OIDC** standardize delegated auth ("log in with Google," third-party API access via scoped tokens)
  — don't roll your own auth protocol; use these battle-tested standards. The gateway
  ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)) typically authenticates once at the
  edge and passes a verified identity inward.

### 4.3 Secrets management

Your system is full of **secrets** — database passwords, API keys, private keys, tokens — and how you handle
them is a top breach vector. The rules:
- **NEVER hardcode secrets in source code.** Committing a secret to git (even briefly, even in a private repo)
  leaks it — bots scan public GitHub for committed AWS keys within *minutes*, and git history keeps it forever.
  This is one of the most common real-world breaches.
- **NEVER put secrets in config files or images** checked into version control or baked into container images.
- **Use a secrets manager / vault** (HashiCorp Vault, AWS/GCP Secrets Manager, Kubernetes Secrets with
  encryption) — secrets are stored encrypted, accessed at runtime via authenticated requests, audited, and
  **rotated** automatically.
- **Inject secrets at runtime** (environment variables from the vault, mounted secrets) — the Twelve-Factor
  "config in the environment" ([Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)).
- **Rotate secrets** regularly and **immediately on suspected compromise**; short-lived/dynamic credentials
  (a vault issuing per-use DB credentials) beat long-lived ones.
- **Least privilege for secrets:** each service gets only the secrets it needs, nothing more.

### 4.4 The OWASP classics (the bugs that actually breach you)

Most real breaches aren't exotic — they're the **OWASP Top 10**, the same handful of mistakes, repeated. The
system-design-relevant ones:
- **Broken access control (IDOR) — #1.** Failing to authorize per-resource (§4.1). *Defense:* check ownership/
  permission on **every** access; never trust client-supplied IDs/roles.
- **Injection (SQL, command, etc.).** Untrusted input interpreted as code — `'; DROP TABLE users; --`.
  *Defense:* **parameterized queries / prepared statements** ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md))
  — *never* concatenate user input into queries; validate/sanitize input; use safe APIs.
- **Cryptographic failures.** Sensitive data unencrypted or weakly encrypted. *Defense:* **encrypt in transit
  (TLS, [Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)) and at rest**; hash passwords with
  **bcrypt/scrypt/argon2** (never plain/MD5/SHA-without-salt); use vetted crypto libraries, never roll your
  own.
- **Cross-Site Scripting (XSS)** and **CSRF** (web). *Defense:* escape output, Content-Security-Policy,
  anti-CSRF tokens, `SameSite` cookies.
- **Security misconfiguration / SSRF / vulnerable dependencies.** *Defense:* harden defaults, patch
  dependencies ([supply-chain] scanning), restrict outbound requests, principle of least privilege everywhere.

The meta-defenses: **validate all input** (treat all external input as hostile), **parameterize** anything
interpreted, **encrypt everywhere**, **patch dependencies**, and **least privilege** so a breach of one
component is contained.

### 4.5 DDoS defense

A **Distributed Denial of Service** attack floods you with traffic from many sources to exhaust capacity. It's
the security side of the overload problem ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md)),
and defense is **layered**:
- **Absorb at the edge (the biggest lever).** A **CDN / DDoS-protection service** (Cloudflare, AWS Shield,
  Akamai) with massive distributed capacity absorbs volumetric attacks **before they reach your origin**
  ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)). **Anycast** ([Ch 11](../03-edge-and-network/ch11-dns-anycast-discovery.md))
  spreads attack traffic across many sites so no single one is overwhelmed. This is the primary defense — you
  cannot out-provision a large botnet at your origin.
- **Rate limiting** ([Ch 42](../09-resilience/ch42-rate-limiting.md)) caps per-client request rates,
  blunting application-layer (L7) attacks.
- **A Web Application Firewall (WAF)** filters malicious patterns (bad bots, known exploits, suspicious
  requests).
- **Load shedding + autoscaling** ([Ch 44](../09-resilience/ch44-backpressure-and-degradation.md),
  [Ch 7](../02-scaling-compute/ch07-vertical-vs-horizontal.md)) keep the system serving legitimate traffic
  under load.
- **Distinguish attack layers:** volumetric/network (L3/L4 — absorbed by edge/anycast) vs application (L7 —
  needs rate limiting/WAF/behavioral detection, harder because requests look legitimate).

The key realization: **DDoS defense is mostly about the edge** — you offload it to providers with global
scrubbing capacity, because absorbing a terabit-scale flood is a job for specialized infrastructure, not your
origin servers.

### 4.6 Zero trust and defense in depth (the unifying model)

The old perimeter model — "firewall at the edge, trusted network inside" — is broken at scale: it assumes the
internal network is safe, so one compromised host (a phished laptop, a vulnerable service) gets **lateral
freedom** to reach everything. **Zero trust** discards implicit network trust:

> **Never trust, always verify.** Every request — internal or external — is **authenticated** and
> **authorized**; trust is based on **verified identity**, not network location. The network is assumed
> hostile.

In practice (and this is *why* earlier chapters built toward it):
- **mTLS for all service-to-service traffic** ([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md),
  [Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)) — every service cryptographically proves
  its identity; a compromised host can't freely impersonate services.
- **Authenticate + authorize every request**, even internal ones; don't assume "it came from inside, so it's
  trusted" ([Ch 9](../02-scaling-compute/ch09-reverse-proxies-and-gateways.md)'s "services should still verify,
  not blindly trust the network").
- **Least privilege + micro-segmentation** — minimize what any identity/component can reach, so a breach is
  contained.

**Defense in depth** is the companion principle: layer **many** independent controls (edge WAF + auth + authz
+ encryption + network segmentation + least privilege + monitoring), each assuming the others *might* fail, so
no single failure is a breach. And bake security into the lifecycle: **encrypt everywhere** (transit + rest),
**least privilege everywhere**, **patch dependencies**, **audit/log security events** ([Ch 48](ch48-observability.md)),
and **shift left** (security in design and CI, not an afterthought). Security is not a component you add — it's
a **property woven through every layer** of the system, which is the fitting note to end the book on.

## 5. The Scale Ladder 🪜

| Stage | Traffic / Scale | What you do here | What breaks next |
|-------|-----------------|------------------|------------------|
| 🟢 **Hobby** | < 100 req/s, 1 box | The non-negotiable basics: **HTTPS everywhere**, **hashed passwords (bcrypt/argon2)**, **parameterized queries**, **secrets in env/vault not code**, a managed auth provider (don't roll your own). | First real users = a real target; an IDOR or injection bug; a leaked secret in git. |
| 🟡 **Growth** | 100s–1,000s req/s | Proper **authn (OAuth2/OIDC, MFA) + per-resource authz**; a **secrets manager** with rotation; **input validation** everywhere; a **CDN/WAF + rate limiting** for basic DDoS/abuse; dependency scanning; least privilege. | Lateral movement risk (trusted internal network); sophisticated DDoS; secrets sprawl; compliance (GDPR). |
| 🟠 **Scale** | 10k+ req/s, multi-AZ | **Zero trust** east-west (**mTLS via the mesh**, [Ch 46](../10-architecture-delivery/ch46-service-comms-and-mesh.md)); authorize every request; **defense in depth** (edge DDoS protection, WAF, segmentation, least privilege); **encryption at rest**; security monitoring/audit; secret rotation automated. | Insider/lateral threats; supply-chain attacks; large-scale DDoS; compliance/governance at scale. |
| 🔴 **Hyperscale** | global, millions QPS | Security as a platform: zero-trust everywhere, automated cert/secret rotation, dedicated security/DDoS teams, continuous scanning + red-teaming + bug bounties, fine-grained least privilege, compliance frameworks. Security woven into every layer and the SDLC. | Nation-state/advanced threats, supply-chain, the cost of a breach (existential), evolving compliance. |

## 6. Trade-offs & decision guide

- **Security vs convenience/velocity.** Stronger controls (MFA, least privilege, mTLS everywhere, short-lived
  tokens) add friction and engineering cost; weaker ones ship faster but risk catastrophic, irreversible
  breaches. **Security is a property to design in** — bolting it on after a breach is far costlier. Invest
  proportional to the value/sensitivity of the data and the threat.
- **Session vs token auth.** Sessions = easy **revocation**, but a shared session store + lookup; tokens (JWT)
  = **stateless/scalable** (great for microservices) but **hard revocation** (use short-lived + refresh). Pick
  by whether instant revocation or stateless scaling matters more.
- **Perimeter vs zero trust.** Perimeter (trusted interior) is simpler but **fails catastrophically** on one
  internal compromise (lateral movement); zero trust (verify everything, mTLS) is more work/overhead but
  **contains breaches** — the right model at scale.
- **DDoS: self-host vs edge provider.** You **cannot out-provision a large botnet** at your origin; offload
  volumetric defense to a **CDN/DDoS provider** with global scrubbing capacity (the dominant strategy), and
  handle L7 with rate limiting/WAF.
- **Build vs use vetted security.** **Never roll your own** crypto or auth protocol — use TLS, bcrypt/argon2,
  OAuth2/OIDC, and audited libraries. Custom security is almost always weaker and is a classic catastrophic
  mistake.

**Decision guide (security checklist for any system):**
1. **AuthN:** managed provider / OAuth2/OIDC + **MFA**; **AuthZ:** check permission **per resource** on every
   request (defend IDOR). **Authentication ≠ authorization.**
2. **Secrets:** never in code/config/images → **vault**, injected at runtime, **rotated**, least privilege.
3. **Input:** validate everything; **parameterized queries** (no injection); escape output (XSS).
4. **Encrypt everywhere:** TLS in transit, encryption at rest, **hash passwords (argon2/bcrypt)**. Never roll
   your own crypto.
5. **DDoS:** **CDN/WAF + anycast** at the edge + **rate limiting** + load shedding.
6. **Zero trust + defense in depth:** **mTLS** east-west, verify every request, **least privilege**,
   segmentation, **patch dependencies**, audit/monitor. Design security **in**, shift left.

## 7. Failure modes & war stories

- **The IDOR breach (#1 OWASP).** An API authenticated users but didn't authorize per-resource; a user changed
  `/api/orders/123` to `124` and read **other customers' orders** — a mass data exposure from a missing
  ownership check. Authorizing *this identity for this specific resource* on every access is mandatory.
  **Authentication is not authorization.**
- **The committed secret.** A developer hardcoded an AWS key and pushed it to a (briefly public) repo; bots
  scanning GitHub found it within minutes and racked up a huge bill / accessed data — and the key lived in git
  history forever. Secrets belong in a **vault**, never in code. One of the most common real breaches.
- **SQL injection.** A login form concatenated user input into a query (`WHERE user = '$input'`); an attacker
  entered `' OR '1'='1` and bypassed auth / dumped the database. **Parameterized queries** make injection
  impossible ([Ch 15](../04-data-foundations/ch15-relational-and-acid.md)). A decades-old bug still in the
  OWASP Top 10 because people keep concatenating.
- **Plaintext / weakly-hashed passwords.** A breached database stored passwords in plaintext (or unsalted MD5);
  attackers instantly had every user's password (and, via reuse, their other accounts). **bcrypt/scrypt/argon2
  with salt** would have made the hashes impractical to crack.
- **Trusted internal network → lateral movement.** An attacker phished one employee laptop / compromised one
  internal service; because the internal network was **implicitly trusted** (no mTLS, no per-request authz),
  they moved laterally to reach databases and other services freely
  ([Ch 14](../03-edge-and-network/ch14-tls-and-connections.md)). **Zero trust** (mTLS + verify every request +
  least privilege) would have contained the blast radius.
- **JWT signature not verified / `alg:none`.** A service accepted JWTs without properly verifying the signature
  (or accepted `alg: none`), so an attacker forged a token claiming `admin` and gained full access. **Always
  verify the signature**; never trust an unverified token.
- **DDoS at the origin.** A site with no edge protection was hit by a volumetric DDoS that saturated its origin
  bandwidth; it was simply down for the attack's duration. A **CDN/DDoS provider** absorbing the flood at the
  edge ([Ch 12](../03-edge-and-network/ch12-cdn-and-edge.md)) is the only practical defense against
  botnet-scale floods.

## 8. Summary & cheat sheet

- Security **cuts across every layer** of the system and is the one area where a single mistake is
  **catastrophic and irreversible** (you can't un-leak a breach). It's a **property you design in**, not a
  feature you bolt on.
- **AuthN (who are you?) ≠ AuthZ (what may you do?).** Authenticate (OAuth2/OIDC + **MFA**), then **authorize
  per resource on every request** — failing this is **broken access control / IDOR**, the **#1 OWASP** breach.
- **Session vs token:** sessions = easy **revocation** (shared store + lookup); **JWT** = **stateless/scalable**
  (microservices) but **hard revocation** (short-lived + refresh; never put secrets in a JWT; **always verify
  the signature**). Use **OAuth2/OIDC**; never roll your own auth.
- **Secrets:** **NEVER in code/config/images** (git leaks them forever, bots scan in minutes) → **vault**,
  injected at runtime, **rotated**, least privilege.
- **OWASP classics:** broken access control (IDOR), **injection** (→ **parameterized queries**), crypto
  failures (→ **TLS + encrypt at rest + hash passwords with argon2/bcrypt**), XSS/CSRF. **Validate all input;
  never roll your own crypto.**
- **DDoS:** layered — **CDN/WAF + anycast at the edge** (absorb volumetric floods; you can't out-provision a
  botnet at origin) + **rate limiting** + **load shedding**.
- **Zero trust** ("**never trust, always verify**" — no implicit network trust; **mTLS** everywhere, authorize
  every request, least privilege, segmentation) + **defense in depth** (layer independent controls, each
  assuming others fail) + **encrypt everywhere** + **patch dependencies** + **audit/monitor**. **Design
  security in; shift left.**

### Quick card

```
security cuts across EVERY layer; a breach is CATASTROPHIC + irreversible. design it IN, don't bolt on.
AUTHN (who?) ≠ AUTHZ (allowed to do THIS?). authenticate (OAuth2/OIDC + MFA) then AUTHORIZE PER RESOURCE every request. broken access control / IDOR = #1 OWASP.
session (easy revoke, shared store+lookup) vs JWT (stateless/scalable, HARD revoke → short-lived+refresh; never secrets in JWT; ALWAYS verify signature). use OAuth2/OIDC, don't roll your own auth.
SECRETS: never in code/config/image (git = forever, bots scan in minutes) → VAULT, runtime-injected, ROTATED, least privilege.
OWASP: broken access control (IDOR) · INJECTION → PARAMETERIZED QUERIES · crypto failures → TLS + encrypt-at-rest + hash pw (argon2/bcrypt) · XSS/CSRF. validate ALL input. NEVER roll own crypto.
DDoS: CDN/WAF + ANYCAST at edge (absorb floods, can't out-provision botnet) + rate limit (Ch42) + load shed (Ch44).
ZERO TRUST: never trust, always verify — no network trust, mTLS everywhere (Ch14/46), authorize every request, least privilege, segmentation. + DEFENSE IN DEPTH (layer controls). encrypt everywhere. patch deps. audit. shift left.
```

## 9. Further reading

- **OWASP Top 10** and the OWASP Cheat Sheet Series — the canonical, practical web-security reference. Start
  here.
- *Security Engineering* (Ross Anderson, free online) — the definitive deep text on building secure systems.
- Google **BeyondCorp** papers and NIST SP 800-207 (*Zero Trust Architecture*) — the zero-trust model.
- OAuth 2.0 / OpenID Connect specs and "OAuth 2.0 Simplified" (Aaron Parecki); HashiCorp Vault / AWS Secrets
  Manager docs.
- Cloudflare / AWS Shield DDoS docs; *The Tangled Web* (Michal Zalewski) for browser/web security depth.
- **The end of the 50 chapters** — next, apply all of it in the four [case studies](../../case-studies/README.md):
  [Reddit](../../case-studies/reddit.md), [Twitter/X](../../case-studies/twitter-x.md),
  [Instagram](../../case-studies/instagram.md), [YouTube](../../case-studies/youtube.md).

---
_Part: XI - Operate, Secure & Optimize | Prev: [Ch 49 — Reliability Engineering: SRE, Chaos & Disaster Recovery](ch49-reliability-chaos-dr.md) | Next: [Case Studies — the grand finale](../../case-studies/README.md) | [Index](../../README.md)_
