# Proposal: Deploy video conferencing to GCP for real-network testing

**Status:** Proposal — awaiting approval
**Date:** 2026-09-13
**Audience:** Management (sections 1–6) and the engineering team (sections 7–12)

---

## 1. Executive summary

**The ask:** approval to stand up a small, temporary GCP environment — roughly **$15/month**,
about **3–4 engineer-days** of setup — so the video-conferencing feature can be tested across
real networks and real devices before it goes in front of clients.

**Why now:** video conferencing is the one feature in the platform whose success depends entirely
on conditions we cannot reproduce in the office. It already behaves differently at the office than
it does on home WiFi, and today we have no way to measure *how often* it fails, *for whom*, or
*why*. We have built the instrumentation to answer those questions; it has never been pointed at a
real network.

**What we get:** hard numbers. What percentage of calls connect, on which kinds of networks, on
which devices, and a categorised breakdown of every failure. That converts an open-ended worry
("does video work?") into a measured result we can act on.

**Why it is cheap:** video traffic travels directly between participants' devices, never through
our server. The server only passes small connection-setup messages, so bandwidth cost is
effectively zero. We are paying for one small virtual machine, nothing more.

**Recommendation:** approve **Option A — a single Compute Engine virtual machine** (section 4).
It is the cheapest option, the fastest to stand up, and the only one that works without first
re-engineering parts of the application.

---

## 2. Why this is needed

Video calls in this platform connect **directly between two participants' devices**. Our server
introduces them to each other and then steps out of the way. Whether that direct connection
succeeds depends on the two networks involved — their firewalls, their routers, and how those
routers handle outside connections.

This creates a testing problem that no amount of local work solves:

- **On one office network, everyone looks identical.** Two laptops on the same WiFi connect the
  easy way every time. That tells us nothing about a client dialling in from home, from a phone on
  mobile data, or from another firm's guest WiFi.
- **We have already seen it break unevenly.** Video worked on home WiFi but failed at the office
  *for some pairs of people only* — the same build, the same room, different results depending on
  who was talking to whom. That is the signature of a network-dependent problem, and it is
  precisely what local testing cannot characterise.
- **We built the measuring instrument but never used it in the field.** The application now
  records, for every call, exactly which connection route was attempted, what each side offered,
  and a plain-language diagnosis when it fails. That diagnostic work is finished and tested in
  isolation — but it has only ever run against our own office network.

There is also a hard technical gate. Browsers refuse camera and microphone access unless a site is
served over a **valid HTTPS certificate**, and our login system requires one too. The certificates
we use locally must be manually installed on every test device, which is impractical for testers
on their own phones. A proper deployment removes that friction entirely.

---

## 3. What gets deployed

We deploy **the whole application** and exercise **only the video path**. Carving video out into a
standalone app would cost more engineering time than the deployment itself and would no longer be
testing the real product.

| Component | Role in a video call | Port |
|---|---|---|
| **Web frontend** | The application the user loads in a browser | 443 (via proxy) |
| **Rust backend** | Login, room membership, the waiting-room/admit flow | 6969 |
| **PeerJS signaling** | Introduces two participants so they can connect directly | 9000 |
| **PostgreSQL** | User accounts and room records | 5432 (internal) |
| **Yjs document server** | Shared document editing — *not required for video* | 1234 |
| **Caddy (reverse proxy)** | Terminates HTTPS, obtains certificates automatically | 80/443 |

Only the first four are strictly required for a video call. The document server is included
because the session screen is shared with the document feature, but video works without it.

---

## 4. Options considered — comparison

| | **Option A — Single VM** *(recommended)* | **Option B — Cloud Run** | **Option C — Status quo** |
|---|---|---|---|
| **Est. monthly cost** | ~$15 | ~$25–35 | $0 |
| **Setup effort** | 1–2 days | 3–4 days | — |
| **App changes required** | Minor (build config only) | **Yes — significant** | — |
| **HTTPS certificates** | Automatic, free | Automatic, free | Not possible |
| **Works with current design** | Yes | **No — see below** | Yes |
| **Answers the test question** | **Yes** | Yes, eventually | **No** |
| **Teardown** | Delete one VM | Delete several services | — |

### Option A — a single Compute Engine virtual machine *(recommended)*

One small Linux VM runs every component together, with Caddy in front handling HTTPS and
automatically obtaining a free, browser-trusted certificate. This mirrors how the stack already
runs on a developer machine, so there is very little new to learn or get wrong.

### Option B — Cloud Run (investigated and rejected)

Cloud Run is Google's managed container platform and would normally be an attractive default. We
examined it and found **three independent blockers**, each of which requires changing application
code before it could work at all:

1. **The backend's network port is fixed in the source code.** Cloud Run assigns each service a
   port at startup and expects the application to use it; ours always uses 6969 and ignores the
   assignment. The service would never start.
2. **The application keeps live call state in server memory**, not in the database — who is in
   which room, who is waiting to be let in, and who is connected to whom.
3. **Cloud Run automatically runs multiple copies** of a service under load. Combined with point 2,
   two participants could be served by different copies and would be invisible to each other. Login
   itself would fail roughly half the time for the same reason (section 8).

These are solvable, but solving them is a re-architecture project, not a deployment task. Rejected
for now.

### Option C — keep testing on the office network

Free, and genuinely useful for catching obvious breakage. But it cannot answer the actual
question, because every tester sits behind the same router. It is the situation we are already in.

---

## 5. Recommendation

**Proceed with Option A.** It is the lowest cost, the lowest risk, and the only option that
delivers results without a preceding engineering project. It is also trivially reversible: the
entire environment is one virtual machine that can be deleted in a single action once testing is
complete.

Suggested shape: **one `e2-small` VM** (2 GB memory) in a region close to the team, with a fixed
public address and a free `sslip.io` hostname so no domain purchase or DNS work is required.

---

## 6. Cost breakdown

All figures are **estimates to be confirmed against Google's pricing calculator before sign-off.**

| Item | Specification | Est. monthly |
|---|---|---|
| Compute Engine VM | `e2-small` — 2 vCPU (shared), 2 GB memory | ~$13 |
| Persistent disk | 30 GB standard | ~$1.50 |
| Static public IP address | Free while attached to a running VM | $0 |
| Network egress | Connection-setup messages only, well under 1 GB | <$1 |
| HTTPS certificates | Let's Encrypt via Caddy | $0 |
| **Total** | | **~$15 / month** |

**Two notes on cost:**

- **Bandwidth is not a factor.** Because calls are peer-to-peer, video and audio never touch our
  server — the largest cost driver in most conferencing systems simply does not apply here.
- **A cheaper tier exists.** An `e2-micro` instance qualifies for Google's always-free tier in
  certain US regions, which would reduce this to a few dollars. Its 1 GB of memory is tight for
  running everything at once, so `e2-small` is the safer starting point; we can downgrade after
  measuring actual usage.
- **This is a temporary environment.** Expected lifetime is the test window plus a short buffer.
  Once the results are gathered, deleting the VM stops all charges.

---

## 7. Prerequisites — engineering work required before deploying

These are real code issues that will block a deployment build. They are small individually but
must be handled first, and they are the main reason the estimate is days rather than hours.

1. **The build fails without local development certificates present.**
   `vite.config.ts` reads `localhost+2-key.pem` and `localhost+2.pem` at the top of the file,
   unconditionally — so even a production build, which never serves HTTPS itself, crashes if those
   files are absent. Needs a guard so the certificate read only happens for local development.

2. **The build requires a Rust/WebAssembly toolchain.**
   `npm run build` always runs the `build:mls` step, which compiles a Rust component to
   WebAssembly. The output directory is excluded from source control but is *statically imported*
   by the session screen, so a fresh checkout cannot build without it — even though the feature it
   supports is switched off by default. The build image must include `wasm-pack` and a Rust
   toolchain.

3. **All WebSocket addresses must be configured as secure (`wss://`).**
   The configuration module deliberately throws an error on load if an insecure WebSocket address
   is used on an HTTPS page. This produces a blank screen rather than a degraded feature, so it is
   worth stating explicitly in the deployment checklist.

4. **The document server has no plain-HTTP mode.**
   It always starts as an HTTPS server and calls back into the backend for authorisation, failing
   closed if that call fails. Its certificate handling needs a decision even though video does not
   depend on it.

5. **Allowed origins are matched exactly.**
   The backend's cross-origin configuration does exact string matching with no wildcard support,
   so the deployment's address must be listed verbatim. It is a runtime setting — no rebuild
   needed to change it.

**Minimum configuration for the backend to start:** database connection string, two signing
secrets, a chat encryption key, and HTTPS disabled (the proxy handles it). The AI document-screening
models are genuinely optional — the service logs a warning and runs without them.

---

## 8. Important constraint: this cannot run as multiple copies

**Everything about a live call is held in the memory of a single server process** — the list of who
is in each room, who is waiting in the lobby, who is connected to whom, and even the short-lived
challenge used during login. There is no shared cache, message bus, or database coordination
behind it.

The practical consequences:

- **Run exactly one copy of each service.** Minimum and maximum instance counts both set to 1.
- **Avoid rolling deployments** that briefly run the old and new versions simultaneously — during
  that overlap, live calls would break and logins would fail intermittently.
- **Login is the most sensitive part.** The login challenge is issued by one process and verified
  moments later; if those land on different copies, the login simply fails. This happens before any
  call starts, so it would look like a broken product, not a video problem.

This is a known and acceptable limitation for a test environment serving a handful of concurrent
testers. It would need to be addressed before any high-availability production rollout, and this
deployment is a good opportunity to document it properly.

---

## 9. Test plan and success benchmark

### Coverage matrix

Each tester joins from a different combination, and every participant exports their diagnostic
record at the end of each call.

| Network type | Desktop Chrome | Desktop Firefox | iOS Safari | Android Chrome |
|---|---|---|---|---|
| Home WiFi | ✓ | ✓ | ✓ | ✓ |
| Office WiFi | ✓ | ✓ | ✓ | ✓ |
| Mobile data (same carrier) | — | — | ✓ | ✓ |
| Mobile data (different carriers) | — | — | ✓ | ✓ |
| Phone tethering | ✓ | — | — | — |
| VPN active | ✓ | ✓ | — | — |

### Metrics to collect

The application already classifies every connection into one of ten named outcomes. The benchmark
is the distribution across them:

| Metric | What it tells us |
|---|---|
| % of pairs connecting **directly on the local network** | Best case — same-office calls |
| % connecting **across networks** | The normal remote-client case |
| % connecting but **routed inefficiently** | Works, but adds delay — worth understanding |
| % **failing entirely**, by diagnosed cause | The number that decides whether this ships |
| **Median time to connect** | User-perceived responsiveness |

### Proposed pass thresholds

These are starting points for discussion, not settled targets:

- **≥ 95%** of same-network pairs connect directly.
- **≥ 90%** of cross-network pairs connect by any route.
- **Median time to connect < 5 seconds.**
- **Every failure is correctly diagnosed** by the built-in diagnostics — no unexplained failures.

### How data is collected

Every participant has an on-screen diagnostics panel and a one-command export. **Exports must be
collected from every participant in a call, not just one** — a single side cannot distinguish "the
other person sent nothing" from "we rejected what they sent," and those have opposite causes.

### Operating notes for testers

- **Maximum 5 people per room.**
- The lawyer/host joins via a host link; everyone else joins normally and must be **admitted by
  someone already in the room** — there is no automatic entry.
- Simplest setup: register **one fresh lawyer account** through the application, which creates its
  room automatically; all other testers join that room as clients. The accounts in the sample
  database cannot be used, as their private keys are not stored in the repository.

---

## 10. Known ceiling and risks

**The honest limitation:** the platform connects calls directly between devices, using public
"discovery" servers to help each side find a reachable address. There is a category of restrictive
network — most commonly **two mobile devices on different carriers**, or corporate networks with
strict firewalls — where no direct path exists to discover, and the call will fail rather than
degrade. There is no fallback route in the current design.

This is a known and deliberate architectural boundary, not a defect, and this proposal does not
seek to change it.

**What this deployment contributes is the missing number: how often it actually happens.** Today
that is unknown, so we cannot tell whether it affects one call in a hundred or one in five. The
test produces that figure directly, along with a breakdown of which network combinations are
responsible.

That evidence is valuable either way. If failures are rare and confined to unusual setups, it
confirms the current design is sufficient and we can ship with confidence. If they are common in
combinations our clients actually use, we will know precisely where and how often — and the
decision about what to do next becomes an informed business decision rather than a guess.

**Other risks:**

| Risk | Mitigation |
|---|---|
| Test environment mistaken for production | Clear naming, test accounts only, scheduled teardown |
| Cost overrun | Single small VM; set a billing alert; delete after the test window |
| Results inconclusive from too few samples | Plan for a minimum number of calls per matrix cell |
| Deployment work bleeds into a larger project | Timebox section 7; defer anything beyond it |

---

## 11. Security considerations for a public deployment

Exposing the application to the internet changes its threat model compared with office-LAN use.
Two items found during preparation are worth stating plainly:

1. **The participant's role is supplied by their own browser** and is not verified against room
   ownership. Any account with lawyer-level access can enter any room as a host and bypass the
   waiting room.
2. **Admitting people is not restricted to the host** — any already-admitted participant can admit
   others.

Neither is a new regression, and neither is dangerous on a closed office network. Both deserve
attention before any genuinely public release. For this test window, the recommended controls are:

- **Test accounts only — no real client data, no real matters discussed.**
- Share the environment's address only with the testing group.
- **Delete the environment when testing concludes.**
- Track both items as follow-up work independently of this proposal.

---

## 12. Effort and timeline estimate

| Phase | Work | Estimate |
|---|---|---|
| 1 | Prerequisite code fixes (section 7) | 4–6 h |
| 2 | Container images, deployment compose file, proxy config | 4–6 h |
| 3 | GCP setup — project, VM, firewall, address, certificate | 2–3 h |
| 4 | Deploy and smoke-test end to end | 2–4 h |
| 5 | Coordinated testing across the matrix (section 9) | 4–8 h |
| 6 | Collate diagnostics, analyse, write up results | 2–4 h |
| | **Total** | **~18–31 h (3–4 engineer-days)** |

Phases 1–4 are one engineer working alone. Phase 5 needs several people briefly, on varied
networks and devices — it is coordination-limited rather than effort-limited, and is the phase
most worth scheduling in advance.

---

## Related documentation

- [`video-connection-diagnostics.md`](video-connection-diagnostics.md) — how the diagnostics
  recorder works and how to read its output
- [`lan-access-mobile-pc.md`](lan-access-mobile-pc.md) — current LAN testing procedure and its
  certificate limitations
