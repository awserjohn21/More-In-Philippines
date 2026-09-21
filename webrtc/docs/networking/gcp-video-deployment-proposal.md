# Proposal: Deploy video conferencing to GCP for real-network testing

**Status:** Proposal — awaiting approval. **Option A is settled as the implementation path**
(engineering has moved on to executing it — see section 7); what remains open is management
sign-off on budget and schedule.
**Date:** 2026-09-13
**Audience:** Management (sections 1–6) and the engineering team (sections 7–12)

---

## 1. Executive summary

**The ask:** approval to stand up a small, temporary GCP environment — roughly **$15/month**,
about **3–4 engineer-days** of setup — so video can be tested across real networks and real
devices before it reaches clients.

**Why now:** video already behaves differently at the office than on home WiFi, and we can't yet
say how often it fails, for whom, or why. The diagnostics to answer that exist — they've just
never run outside our office network.

**What we get:** hard numbers — connection rate by network and device, with every failure
categorised. An open-ended worry ("does video work?") becomes a measured result.

**Why it's cheap:** video runs directly between participants' devices, never through our server.
We pay for one small virtual machine; bandwidth is effectively free.

**Decision:** proceed with **Option A — a single Compute Engine virtual machine** (section 4).
Cheapest, fastest to stand up, and the only option that works without first re-engineering parts
of the application. This is the path being implemented; what's still pending is management
approval of the budget and schedule below.

---

## 2. Why this is needed

Video calls connect **directly between two participants' devices**. Our server just introduces
them, then steps aside. Whether that direct connection succeeds depends on both networks involved
— their firewalls, their routers, and how those routers treat outside connections.

That creates a testing problem no amount of local work solves:

- **One office network can't represent every client's setup.** Two laptops on the same WiFi
  always connect the easy way — that says nothing about a client on home WiFi, mobile data, or
  another firm's guest network.
- **We've already seen it fail unevenly.** Same build, same room: video worked over home WiFi but
  failed at the office, for some pairs of people only. That's the signature of a
  network-dependent problem, and exactly what local testing can't characterise.
- **We built the diagnostics but never used them in the field.** The app now records which
  connection route was tried, what each side offered, and a plain-language diagnosis on failure —
  but it's only ever run against our own office network.

There's also a hard gate: browsers refuse camera/microphone access without a **valid HTTPS
certificate**, and our login requires one too. Locally we hand-install certificates on each dev
machine — impractical for testers on their own phones. A real deployment removes that friction
entirely.

---

## 3. What gets deployed

We deploy **the whole application** and exercise **only the video path**. Carving video into a
standalone app would cost more engineering time than the deployment itself — and would stop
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

**Option A has been selected.** B and C are kept below as the comparison that led to this
decision, not as open alternatives.

| | **Option A — Single VM** *(selected)* | **Option B — Cloud Run** | **Option C — Status quo** |
|---|---|---|---|
| **Est. monthly cost** | ~$15 | ~$25–35 | $0 |
| **Setup effort** | 1–2 days | 3–4 days | — |
| **App changes required** | Minor (build config only) | **Yes — significant** | — |
| **HTTPS certificates** | Automatic, free | Automatic, free | Not possible |
| **Works with current design** | Yes | **No — see below** | Yes |
| **Answers the test question** | **Yes** | Yes, eventually | **No** |
| **Teardown** | Delete one VM | Delete several services | — |

### Option A — a single Compute Engine virtual machine *(selected)*

One small Linux VM runs every component together, with Caddy in front handling HTTPS and fetching
a free, browser-trusted certificate automatically. This mirrors how the stack already runs on a
developer machine, so there's little new to learn or get wrong.

### Option B — Cloud Run (investigated and rejected)

Cloud Run is Google's managed container platform and would normally be the obvious default. We
evaluated it and found **three blockers**, each requiring application changes before it could
even run:

1. **Fixed port.** The backend hardcodes port 6969; Cloud Run assigns its own port at startup and
   expects the app to use it. The service would never start.
2. **In-memory call state.** Who's in which room, who's waiting to be admitted, who's connected to
   whom — none of it lives in the database.
3. **Multiple copies.** Cloud Run runs several copies of a service under load. Combined with the
   above, two participants could land on different copies and never see each other — and login
   would fail roughly half the time, for the same reason (section 8).

These are solvable — but solving them is a re-architecture project, not a deployment task.

### Option C — keep testing on the office network

Free, and genuinely useful for catching obvious breakage. But it can't answer the real question:
every tester sits behind the same router. It's the situation we're already in.

---

## 5. Decision

**Proceeding with Option A.** Lowest cost, lowest risk, and the only option that produces results
without an engineering project first. It's also trivial to reverse — one virtual machine, deleted
in a single action once testing wraps. Engineering is executing this now (section 7); the open
item is management approval of the budget and schedule (sections 6, 12).

Suggested shape: **one `e2-small` VM** (2 GB memory) in a region close to the team, with a fixed
public address and a free `sslip.io` hostname — no domain purchase or DNS work required.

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

- **Bandwidth isn't a cost driver here.** Calls are peer-to-peer, so video and audio never touch
  our server — the biggest cost in most conferencing systems simply doesn't apply.
- **A cheaper tier exists.** An `e2-micro` instance qualifies for Google's always-free tier in
  some US regions, cutting this to a few dollars. Its 1 GB of memory is tight for running
  everything at once, so `e2-small` is the safer start; we can downgrade once we've measured real
  usage.
- **This is temporary.** Expected lifetime is the test window plus a short buffer. Deleting the VM
  stops all charges.

### Memory sizing — verified locally, not just estimated

Ran every service locally (the database and backend in Docker via `docker stats`; the Yjs server
and PeerJS signaling as regular local processes via `ps`) and measured real usage, instead of
trusting an estimate:

| Process | Measured memory |
|---|---|
| PostgreSQL | ~43 MB |
| Rust backend | ~19 MB |
| Yjs server | ~59 MB |
| PeerJS signaling | ~80 MB |
| **Combined** | **~201 MB** |

Only Caddy is still an estimate (~20-30 MB, typical for a small Go reverse proxy — no local Caddy
setup exists in this repo to measure directly). Even padding generously for it and OS overhead,
the full stack lands around a quarter of the 2 GB budget, leaving comfortable headroom. This
confirms `e2-small` over `e2-micro` (1 GB, too tight) or `e2-medium` (4 GB, unnecessary given the
measured numbers).

**Two conditions this headroom depends on** — both covered in section 7 below:

- **Build Docker images off the VM, never on it.** Compiling is far more memory-hungry than
  running the compiled result — `cargo build --release` and the WebAssembly build step can each
  peak well over a gigabyte mid-compile, which risks the VM's build step hanging or getting
  OOM-killed. Build locally or in CI (this repo's own CI already does this for the backend image
  — see `build-backend` in `ci.yaml`) and deploy the finished images.
- **Leave the AI document-screening model unconfigured** (`SCREENING_MODEL_DIR` unset). It loads
  two full ONNX model instances into memory and is irrelevant to a video-only test.

---

## 7. Prerequisites — engineering work required before deploying

Real code issues that will block a deployment build. Small individually, but they need fixing
first — the main reason this is days, not hours. Status as of this pass: two were real bugs and
are now fixed; three turned out to need no code change, just a deployment-time decision.

1. **✅ Fixed — the build failed without local development certificates.**
   `vite.config.ts` read `localhost+2-key.pem` and `localhost+2.pem` unconditionally, so even a
   production build — which never serves HTTPS itself — crashed if they were missing. Now guarded
   so the certificate read only happens outside `vite build`.

2. **No code change — the build needs a Rust/WebAssembly toolchain.**
   `npm run build` always compiles the MLS chat component to WebAssembly, and the session screen
   statically imports the result, so a fresh checkout can't build without it — even though that
   feature is off by default. There's no frontend Docker image yet to add this to; carry it into
   Phase 2 (section 12) when that image is written: it needs `wasm-pack` and a Rust toolchain —
   built into the image **off the VM** (see the memory-sizing note in section 6), never compiled
   on the 2 GB box itself.

3. **No code change — all WebSocket addresses must be secure (`wss://`).**
   The config module already fails loud, on purpose, if an insecure WebSocket address loads on an
   HTTPS page — this is working as designed, not a bug. Just a deployment-config item: set
   `VITE_API_URL` / `VITE_WS_URL_QUILL` / `VITE_WS_URL_PEER` to `https://` (not `http://`) origins
   when building for the VM.

4. **✅ Fixed — the document server had no plain-HTTP mode.**
   `yjs-server.cjs` always started as HTTPS and read its cert files unconditionally, same root
   cause as #1 — and unlike the Rust backend, it had no `USE_HTTPS` escape hatch to run plain
   behind a TLS-terminating proxy. Added one (`USE_HTTPS=false`), matching the backend's existing
   pattern. Worth knowing: this server also backs the **default in-room chat**, not just document
   editing, so it stays in the deployment rather than being skipped as "video doesn't need it."

5. **No code change — allowed origins are matched exactly.**
   The backend's CORS config does exact string matching, no wildcards — this is intentional. Just
   needs the deployment's real address added to `CORS_ALLOWED_ORIGINS` once the VM has one; no
   rebuild required.

**Minimum configuration for the backend to start:** database connection string, two signing
secrets, a chat encryption key, and HTTPS disabled (the proxy handles it). The AI document-screening
models are genuinely optional — the service logs a warning and runs without them.

---

## 8. Important constraint: this cannot run as multiple copies

**Everything about a live call lives in the memory of one server process** — who's in each room,
who's waiting in the lobby, who's connected to whom, and the short-lived login challenge. No
shared cache, message bus, or database behind it.

The practical consequences:

- **Run exactly one copy of each service.** Minimum and maximum instance count both set to 1.
- **Avoid rolling deploys** that briefly run old and new versions side by side — during that
  overlap, live calls break and logins fail intermittently.
- **Login is the most fragile part.** The login challenge is issued by one process and verified
  moments later; land those on different copies and login just fails — before any call even
  starts, so it reads as a broken product, not a video problem.

Known and acceptable for a handful of concurrent testers. It needs addressing before any
high-availability production rollout — and this deployment is a good chance to document it
properly.

---

## 9. Test plan and success benchmark

### Coverage matrix

Each tester joins from a different network/device combination. Every participant exports their
diagnostic record at the end of each call.

| Network type | Desktop Chrome | Desktop Firefox | iOS Safari | Android Chrome |
|---|---|---|---|---|
| Home WiFi | ✓ | ✓ | ✓ | ✓ |
| Office WiFi | ✓ | ✓ | ✓ | ✓ |
| Mobile data (same carrier) | — | — | ✓ | ✓ |
| Mobile data (different carriers) | — | — | ✓ | ✓ |
| Phone tethering | ✓ | — | — | — |
| VPN active | ✓ | ✓ | — | — |

### Metrics to collect

The app already classifies every connection into one of ten named outcomes. The benchmark is the
distribution across them:

| Metric | What it tells us |
|---|---|
| % of pairs connecting **directly on the local network** | Best case — same-office calls |
| % connecting **across networks** | The normal remote-client case |
| % connecting but **routed inefficiently** | Works, but adds delay — worth understanding |
| % **failing entirely**, by diagnosed cause | The number that decides whether this ships |
| **Median time to connect** | User-perceived responsiveness |

### Proposed pass thresholds

Starting points for discussion, not settled targets:

- **≥ 95%** of same-network pairs connect directly.
- **≥ 90%** of cross-network pairs connect by any route.
- **Median time to connect < 5 seconds.**
- **Every failure is correctly diagnosed** by the built-in diagnostics — no unexplained failures.

### How data is collected

Every participant has an on-screen diagnostics panel and a one-command export. **Collect exports
from every participant, not just one** — a single side can't distinguish "the other person sent
nothing" from "we rejected what they sent," and those have opposite causes.

### Operating notes for testers

- **Maximum 5 people per room.**
- The host joins via a host link; everyone else must be **admitted by someone already in the
  room** — there's no automatic entry.
- Simplest setup: register **one fresh lawyer account** through the app, which creates its room
  automatically; everyone else joins that room as a client. Sample database accounts won't work —
  their private keys aren't in the repo.

---

## 10. Known ceiling and risks

**The honest limitation:** the platform connects calls directly between devices, using public
discovery servers to help each side find a reachable address. Some restrictive networks — most
often **two mobile devices on different carriers**, or a strict corporate firewall — have no
direct path to discover, and the call just fails rather than degrades. There's no fallback route
today.

This is a known, deliberate boundary of the current design — this proposal doesn't try to change
it.

**What this deployment gives us is the missing number: how often that actually happens.** Today
we don't know if it's one call in a hundred or one in five. The test produces that figure
directly, broken down by which network combinations are responsible.

Either answer is useful. Rare and confined to unusual setups — we ship with confidence. Common in
combinations our clients actually use — we'll know exactly where, and what to do next becomes a
real decision instead of a guess.

**Other risks:**

| Risk | Mitigation |
|---|---|
| Test environment mistaken for production | Clear naming, test accounts only, scheduled teardown |
| Cost overrun | Single small VM; set a billing alert; delete after the test window |
| Results inconclusive from too few samples | Plan for a minimum number of calls per matrix cell |
| Deployment work bleeds into a larger project | Timebox section 7; defer anything beyond it |

---

## 11. Security considerations for a public deployment

Exposing the app to the internet changes its threat model compared with office-LAN use. Two things
found during prep are worth stating plainly:

1. **Role comes from the browser**, not verified against room ownership. Any lawyer-level account
   can enter any room as host and skip the waiting room.
2. **Admitting people isn't restricted to the host** — any already-admitted participant can admit
   others.

Neither is new, and neither is dangerous on a closed office network. Both need attention before
any genuinely public release. For this test window, the recommended controls are:

- **Test accounts only — no real client data, no real matters discussed.**
- Share the environment's address only with the testing group.
- **Delete the environment when testing concludes.**
- Track both items as follow-up work, independently of this proposal.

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

Phases 1–4 are one engineer, solo. Phase 5 needs several people briefly, across varied networks
and devices — it's coordination-limited, not effort-limited, and worth scheduling ahead.

---

## Related documentation

- [`gcp-video-field-test-guide.md`](gcp-video-field-test-guide.md) — the complete operating
  guide for this deployment once it exists: architecture, how a call actually connects,
  deploying updates, and diagnosing a failed call. Start there for day-to-day work; this doc is
  the one-time decision record.
- [`video-connection-diagnostics.md`](video-connection-diagnostics.md) — how the diagnostics
  recorder works and how to read its output
- [`lan-access-mobile-pc.md`](lan-access-mobile-pc.md) — current LAN testing procedure and its
  certificate limitations
