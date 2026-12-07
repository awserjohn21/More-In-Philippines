# The complete guide: GCP video field-test deployment

One place that ties together everything about the video conferencing field test running on
GCP — what it is, what's actually running, how to deploy to it, how connections work under the
hood, and how to figure out why a call failed when one does. Read this top to bottom the first
time; use it as a reference after that.

This guide is intentionally self-contained — you shouldn't need to jump between docs to
understand the whole picture. Where more depth exists elsewhere (cost math, deep diagnostics
internals), it's linked, but everything you need for day-to-day operation is here.

## 1. What this is, in one paragraph

MoreInLaw - Online's WebRTC video conferencing (camera calls between clients and lawyers) was built
and tested on a local network. To find out how it behaves on the real internet — different
networks, different ISPs, mobile data — it's deployed to a small GCP virtual machine that
anyone can reach from anywhere. This is a **field test**, not production infrastructure: one
cheap VM, real accounts, torn down after the test window. The decision to build it this way
(vs. other hosting options, cost math, timeline) is in
[`gcp-video-deployment-proposal.md`](gcp-video-deployment-proposal.md) — this guide picks up
from "the VM exists and is running."

## 2. What's actually running

Everything the browser uses is on **one port, 443**, routed by path (see `Caddyfile`). Caddy
still also answers on the old ports 6969/1234/9000, only so a cached older bundle or a
rollback keeps working; those are due to be removed.

```
                     ┌─────────────────────────────────────────┐
                     │   autodrafter-video-test (GCP VM)        │
                     │   e2-small · us-west1-b                  │
                     │                                           │
  Browser  ───────►  │  Caddy (ports 80/443)                    │
                     │    │                                     │
                     │    ├──► /          web (frontend, static) │
                     │    ├──► /backend/  backend (Rust/Actix)   │
                     │    ├──► /yjs/      yjs (doc sync)         │
                     │    └──► /peerjs    peerjs (call signaling)│
                     │                                           │
                     │  db :5432 (Postgres, container-local)      │
                     └─────────────────────────────────────────┘
                                      ▲
                                      │  (images pulled from here)
                     ┌─────────────────────────────────────────┐
                     │  Artifact Registry                       │
                     │  asia-southeast1-docker.pkg.dev/          │
                     │  white-list-504802-c8/autodrafter-video-test │
                     └─────────────────────────────────────────┘
```

Five containers, one `docker-compose.deploy.yaml` file, one `.env.deploy` for secrets (never
committed — gitignored). Caddy is the only thing terminating TLS; everything behind it speaks
plain HTTP/WS internally.

**Critically: the actual video/audio never touches this VM.** Once two people are in a call,
their browsers try to connect **directly to each other** — the VM only ever helped them find
each other (see part 4). This matters for understanding both cost (the VM's bandwidth bill
doesn't scale with call volume) and the connectivity problems in part 5.

## 3. One-time setup (already done — reference only)

This VM, its firewall rules, its domain, and Artifact Registry repository already exist. You
shouldn't need to redo this, but if you ever do (a new field test, a rebuilt VM), the full
prerequisites and setup steps are in
[`gcp-video-deployment-proposal.md`, section 7](gcp-video-deployment-proposal.md#7-prerequisites--engineering-work-required-before-deploying).

### The TURN ports are the exception — these are NOT yet open

The relay (part 7) needs its own ingress, and nothing else in this setup opens it. Run these
once per VM/project. **Do this before deploying coturn**: without the rules the relay is simply
unreachable from the internet, and every downstream symptom looks like an application bug
instead of a closed port.

```bash
# Signalling/allocation port. Both transports: UDP is the normal path, TCP is the fallback for
# networks that block UDP outright — which is exactly the restrictive kind of network TURN is
# being added for, so dropping the TCP half would defeat much of the point.
gcloud compute firewall-rules create allow-turn-3478 \
  --allow=udp:3478,tcp:3478 --direction=INGRESS \
  --description="coturn TURN signalling/allocation"

# Relay media range. Must match min-port/max-port in coturn/turnserver.conf — that range is
# deliberately narrowed to ~1000 ports (from coturn's 16k default) to keep this rule small.
gcloud compute firewall-rules create allow-turn-relay-range \
  --allow=udp:49152-50175 --direction=INGRESS \
  --description="coturn relay media range"
```

Both rules apply to every instance in the network by default. Add `--target-tags` and tag the
instance if you would rather scope them to this VM alone.

### The relay on 443, for guests on networks that allow only web traffic

The backend also hands out `turns:turn.<DEPLOY_DOMAIN>:443`. Caddy takes that name on 443,
decrypts it with a certificate of its own for that name and passes it to coturn on 3478
(`caddy/turn-relay.caddy`). Two things must hold on every server:

- `turn.<DEPLOY_DOMAIN>` resolves to the VM's own public IP. The test server's sslip.io name does
  this by itself. Production's domain points at the load balancer, so it needs its own record:
  ```bash
  gcloud dns record-sets create turn.morein.ph. --zone=morein-ph --type=A --ttl=300 \
    --rrdatas=<the VM's external IP>
  ```
- TCP 443 reaches the VM. The test server's rule already allows it. On production,
  `block-direct-web-to-prod` (priority 950) denies it, so an allow at a lower number is needed:
  ```bash
  gcloud compute firewall-rules create allow-turn-443-prod --direction=INGRESS --priority=940 \
    --allow=tcp:443 --source-ranges=0.0.0.0/0 --target-tags=moreinlaw-prod \
    --description="Caddy on 443 -> coturn, for turns: (the website is not served on 443 here)"
  ```
  This does not expose the website: Caddyfile.lb serves the site on `:80` only, and 443 holds
  nothing but the relay's name.

Check it after a deploy (expect a Let's Encrypt certificate for the relay's name; the certificate
comes from the TLS-ALPN challenge on 443, so it can take a minute after the port first opens):

```bash
openssl s_client -connect <VM IP>:443 -servername turn.<DEPLOY_DOMAIN> </dev/null 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
```

### So is the paywall port — 8084 was never deployed before

The existing rules were created when the paywall service did not run in the deployment at all,
so they do not cover it. Caddy fronts it on 8084 like the backend on 6969, and the frontend
bundle bakes in `https://<domain>:8084` at build time, so a closed port here surfaces as every
payment, refund and pro bono call failing to fetch — with nothing in any log saying why.

```bash
gcloud compute firewall-rules create allow-paywall-8084 \
  --allow=tcp:8084 --direction=INGRESS \
  --description="Caddy -> paywall service (Lightning/on-chain/pro bono)"
```

What you *do* need on your own machine to operate the existing deployment:

- `gcloud` CLI, authenticated against the project (`white-list-504802-c8`)
- Docker, authenticated against the Artifact Registry host (one-time):
  ```bash
  gcloud auth configure-docker asia-southeast1-docker.pkg.dev
  ```
- A local `.env.deploy` file (gitignored — copy `.env.deploy.example` and fill in real secrets
  if you don't already have one)

## 4. How a call actually connects (read this before touching anything)

Understanding this is what makes the rest of this guide — and any connection problem you'll
ever debug — make sense. Five things happen, in order, every time two people join a call:

1. **Both people join the "room."** Each browser opens a WebSocket to your **backend**
   (`/backend/ws/{room}` on 443) — this is how the app knows who's present. Works over any network,
   no complications, because it's a normal direct connection to one known server.
2. **Each browser asks a STUN server "what's my public address?"** STUN is not run by you —
   it's a small, free service out on the internet whose only job is to answer that one
   question. Your own router or carrier can't be asked directly; STUN is an outside witness
   that reports back what it saw.
3. **Each side hands its discovered address to the other — through your `PeerJS` signaling
   server** (`/peerjs` on 443). The two browsers still can't reach each other directly at this point,
   so this exchange rides through a server they're both already connected to.
4. **Both browsers attempt a direct connection to each other**, using the addresses just
   exchanged. If it succeeds, video and audio flow **peer-to-peer** from here on — your VM is
   no longer part of the call at all.
5. **If it fails** — this is the mobile-data/CGNAT case, explained fully below.

### Why this works on WiFi but can fail on mobile data

A home/office router shares one public address across your devices, but the port it hands out
for you stays valid no matter who you talk to next. So the address discovered in step 2 is
still good when it's actually used in step 4.

**Mobile carriers (and some ISPs) don't work that way.** Their equipment — Carrier-Grade NAT,
or CGNAT — hands out a **different port for every different destination** you talk to. The
address your phone learned by asking STUN (step 2) was only ever valid for talking to *that
STUN server*. The moment your phone tries to reach the actual other participant (step 4) — a
completely different destination — the carrier quietly switches to a different port behind the
scenes. Nobody ever finds out about that new one. The connection attempt goes out, but it's
aimed at an address that was never valid for reaching that phone in the first place.

This isn't a bug in this app, and it isn't fixable by changing anything on the VM or in the
code — it's a property of how that specific network is built. **The only real fix is a TURN
server** (see part 6) — everything else is a workaround for the symptom, not the cause.

## 5. Deploying an update

### Where each step runs

Steps 1–3 run on **your own machine**, from `webrtc/`. Step 4 runs **on the VM**, inside the
SSH session step 3 opens.

### Step 1 — sync the deploy files (local)

```bash
cd webrtc
gcloud compute scp docker-compose.deploy.yaml .env.deploy autodrafter-video-test:~/ --zone=us-west1-b
gcloud compute scp --recurse coturn autodrafter-video-test:~/ --zone=us-west1-b
```

The second command is easy to forget and fails loudly when you do: `coturn/turnserver.conf` is
**bind-mounted**, not baked into an image, so unlike the other services its config has to
physically exist on the VM. Without it the coturn container will not start.

Do this **every time**, even on a repeat deploy. `.env.deploy` is gitignored so it never
reaches the VM through git, and local edits to `docker-compose.deploy.yaml` are just as
invisible to the VM until this copies them over. Skipping this on a config-only change is the
most common way a redeploy silently runs on stale settings.

### Step 2 — build and push the images (local)

```bash
docker compose -f docker-compose.deploy.yaml --env-file .env.deploy build
docker compose -f docker-compose.deploy.yaml --env-file .env.deploy push
```

Builds `backend`, `yjs`, `peerjs`, and `web` with your current code, uploads them to Artifact
Registry. Compiling always happens here — the VM is a small `e2-small` and never builds
anything itself.

### Step 3 — open a shell on the VM

```bash
gcloud compute ssh autodrafter-video-test --zone=us-west1-b
```

The handoff point — everything before this ran on your laptop, everything after runs on the
server. Browser alternative: Console → Compute Engine → VM instances → the **SSH** button next
to `autodrafter-video-test` opens an equivalent terminal with no local `gcloud` needed (its
gear icon's **Upload file** option can also replace step 1's `scp`).

### Step 4 — pull and restart (on the VM)

Inside the SSH session, wherever step 1's files landed:

```bash
docker compose -f docker-compose.deploy.yaml --env-file .env.deploy pull
docker compose -f docker-compose.deploy.yaml --env-file .env.deploy up -d
```

Only recreates containers whose image actually changed.

### Step 5 — verify

- `docker compose -f docker-compose.deploy.yaml --env-file .env.deploy ps` — all six services
  (`db`, `backend`, `yjs`, `peerjs`, `coturn`, `web`) `Running`/`Healthy`.
- `docker compose -f docker-compose.deploy.yaml --env-file .env.deploy logs --tail=50 backend web`
  — quiet, no restart loops.
- Open `https://<DEPLOY_DOMAIN>` and confirm your actual change is visible — container health
  only proves the image booted, not that the feature works.

## 6. When a call fails — how to actually find out why

Don't guess from `chrome://webrtc-internals` — it only shows one side of one browser, and most
connection failures need both sides to diagnose correctly. This app has its own built-in
recorder for exactly this. Full depth in
[`video-connection-diagnostics.md`](video-connection-diagnostics.md); the short version:

1. **A diagnostics panel is visible by default** in every call (bottom-left-ish, draggable) —
   shows each participant's connection tier (LAN/STUN/failed) live, no setup needed. If it's
   been dismissed, there's a toggle button in the control bar next to Device Settings to bring
   it back.
2. **Collect from *every* participant**, not just one. Click the panel's export button, or run
   `__videoDiagSave()` in the console. One side alone cannot tell "they sent nothing" from "we
   rejected theirs" — you need both.
3. **Read the verdict.** Each export names one of a fixed set of outcomes —
   `connected-lan`, `connected-stun`, `no-remote-candidates` (a signaling problem, not a network
   one), `no-stun-reflexive`, `symmetric-nat-or-hairpin` (the CGNAT pattern from part 4). The
   verdict tells you which layer to actually look at instead of guessing.

If you see `symmetric-nat-or-hairpin` from a participant on cellular data: that's not a bug to
chase, it's the exact failure mode explained in part 4, and there is no code fix for it in the
current architecture.

## 7. The TURN question — current status

The one real fix for the CGNAT failure mode is a **TURN server** — a relay both sides connect
to directly (an ordinary, trusted connection, same shape as step 1 in part 4) instead of trying
to reach each other directly. It sidesteps the whole address-mismatch problem instead of trying
to work around it.

**Status: approved and implemented; not yet deployed or field-verified.** Self-hosting `coturn`
(open-source, free — a real, [actively maintained](https://github.com/coturn/coturn) project) on
this same VM was estimated at **$0 extra compute** (reusing the existing VM, since TURN relaying
is lightweight) plus **roughly $0–25/month in bandwidth**, scaling only with how many calls
actually need the relay — WiFi-to-WiFi calls stay free, unaffected either way.

The relay is now a `coturn` service in `docker-compose.deploy.yaml`, with its policy in
`coturn/turnserver.conf` and short-lived credentials minted per user by the backend at
`GET /api/turn_credentials`. To stand it up: open the firewall rules in part 3, set
`TURN_SHARED_SECRET` / `TURN_PUBLIC_IP` / `TURN_INTERNAL_IP` in `.env.deploy` (see
`.env.deploy.example`), then deploy as in part 5.

What has **not** happened yet is the field test itself — the CGNAT failure in part 4 has not
been re-run against the relay, so treat "TURN fixes it" as expected rather than proven until a
cellular participant has actually connected. The diagnostics verdicts to look for are
`connected-relay` (working), `relay-never-allocated` (coturn/firewall/secret problem) and
`relay-allocated-still-failed` (the relay was fine; look elsewhere).

## 8. Quick reference

| | |
|---|---|
| Instance | `autodrafter-video-test` |
| Zone | `us-west1-b` |
| Machine type | `e2-small` (2 vCPU shared, 2 GB memory) |
| GCP project | `white-list-504802-c8` |
| Artifact Registry | `asia-southeast1-docker.pkg.dev/white-list-504802-c8/autodrafter-video-test` |
| Compose file | `docker-compose.deploy.yaml` |
| Env file | `.env.deploy` (gitignored — never commit) |
| Signaling (presence/rooms) | your Rust backend, `https://DOMAIN/backend/ws/{room}` |
| Signaling (call handshake) | your PeerJS server, `https://DOMAIN/peerjs` |
| STUN | external, not self-hosted — `VITE_STUN_URLS` in `src/config/api.ts` |
| TURN | self-hosted `coturn` on this VM, port 3478 — implemented, not yet deployed; see part 7 |

## 9. Related documentation

- [`gcp-video-deployment-proposal.md`](gcp-video-deployment-proposal.md) — the original
  decision: why this deployment exists, cost math, options considered, initial setup steps,
  the test plan it was built to run
- [`video-connection-diagnostics.md`](video-connection-diagnostics.md) — full depth on the
  diagnostics recorder, every verdict, and how to read the raw candidate data behind one
- [`lan-access-mobile-pc.md`](lan-access-mobile-pc.md) — the LAN-only testing procedure this
  deployment supersedes for cross-network testing
