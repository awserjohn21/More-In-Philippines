# Standing up your own MoreInLaw Host

Entry point for anyone bringing up a new MoreInLaw (MoreInLaw - Online) instance — a Host. This is
a map to the detailed guides, not a duplicate of them; each linked doc is the source of
truth for its section.

## 1. Infrastructure & app

Get the app itself running (Node/Rust toolchains, database, TLS, all three WebSocket
services):

- [COMPLETE_SETUP_GUIDE.md](COMPLETE_SETUP_GUIDE.md) — full-stack setup, start to finish
- [RUN_GUIDE.md](RUN_GUIDE.md) — condensed step-by-step execution checklist
- `webrtc/.env.example` — copy to `.env`, fill in every required var (DB creds, JWT secret,
  `AUTODRAFTER_SECRET`, `CHAT_ENCRYPTION_KEY`, object storage credentials)
- `webrtc/scripts/README.md` — one-time Docker setup for the integration test suite

## 2. Host identity & badges (Nostr)

Once the app runs, set up this Host's cryptographic identity — the key that signs your
lawyer badges, and the org directory entry that lets other Hosts (and eventually clients)
verify this instance is legitimate:

- **[badges/host-setup.md](badges/host-setup.md)** — generate `HOST_OPERATOR_NSEC`,
  configure badge visibility (kind 30777 + NIP-58), and apply to the MoreInLaw directory
  (a kind-30779 registration you sign; the maintainer approves it and signs the kind-30778
  directory entry)
- [badges/lawyer-badge-architecture.md](badges/lawyer-badge-architecture.md) — the full
  design rationale, if you want the "why" behind the above
- [nostr/nostr-nips-and-kinds.md](nostr/nostr-nips-and-kinds.md) — every Nostr event kind
  this codebase publishes or reads, in one table

### Sample `.env` (Host identity)

Placeholders only — never commit real values. `HOST_OPERATOR_NPUB` is public and not read by the
backend; it is for reference and must match the nsec below it.

```bash
HOST_OPERATOR_NPUB=npub1...
HOST_OPERATOR_NSEC=nsec1...   # SECRET — from `cargo run --example generate_host_key`
HOST_BADGE_RELAYS=wss://relay.damus.io,wss://nos.lol,wss://relay.nostr.band
HOST_BADGE_NAME="Certified MoreInLawyer"
HOST_BADGE_DESCRIPTION="Approved Contact Lawyer on this MoreInLaw Host"
HOST_BADGE_IMAGE_URL=https://<your-domain>/badges/badge.png
HOST_BADGE_THUMB_URL=https://<your-domain>/badges/badge-thumb.png
HOST_ORG_SLUG=<your-org-slug>
HOST_ORG_NAME="<Your Firm Name>"
HOST_ORG_URL=https://<your-domain>
```

## 3. Operational config (optional, as needed)

- Your own GitHub repo for operational support tickets: set it from the Super Admin
  dashboard ("GitHub Integration" tab), not `.env`. `HOST_GITHUB_TOKEN` /
  `HOST_GITHUB_REPO_URL` in `.env` target the maintainers' repo; leave them unset unless
  the maintainer tells you otherwise
- AI screening (`SCREENING_MODEL_DIR`, `ORT_DYLIB_PATH`) — optional, degrades to
  "workers disabled" if unset
- BTCPay / Lightning vars — only needed if you're enabling the lawyer-booking payment flow

## Checklist

- [ ] App running end-to-end (frontend + all three WebSocket services + Rust backend)
- [ ] `CHAT_ENCRYPTION_KEY` set (backend won't boot without it). `AUTODRAFTER_SECRET` is the
      maintainer key: **leave it unset** unless this is the maintainer instance
- [ ] `HOST_OPERATOR_NSEC` generated and set (dedicated per-Host key, never a personal nsec)
- [ ] `HOST_OPERATOR_NPUB` stored in case setup asks for matching npub, mainly for reference only
- [ ] `HOST_BADGE_*` vars set, all four together (the badge definition is published on the
      next lawyer approval)
- [ ] `HOST_ORG_SLUG`/`HOST_ORG_NAME`/`HOST_ORG_URL` set and registration published
- [ ] `GET <your API>/api/host_identity` answers with your slug and operator npub (this is the
      check the maintainer runs, and the npub to give anyone who asks)
- [ ] Registration approved by the maintainer (your org appears in the maintainer's public
      `GET /api/host_organizations`)
- [ ] First Super Admin account seeded via `BOOTSTRAP_SUPER_ADMIN_NPUB`, logged in, and able to
      reach every dashboard tab
