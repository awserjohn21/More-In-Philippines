# Standing up your own MoreInLaw Host

Entry point for anyone bringing up a new MoreInLaw (MIL - Online) instance — a Host. This is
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
  configure badge visibility (kind 30777 + NIP-58), and publish your org directory entry
  (kind 30778, maintainer-signed)
- [badges/lawyer-badge-architecture.md](badges/lawyer-badge-architecture.md) — the full
  design rationale, if you want the "why" behind the above
- [nostr/nostr-nips-and-kinds.md](nostr/nostr-nips-and-kinds.md) — every Nostr event kind
  this codebase publishes or reads, in one table

## 3. Operational config (optional, as needed)

- `HOST_GITHUB_TOKEN` / `HOST_GITHUB_REPO_URL` — your own repo for operational support
  tickets (separate from the platform maintainers' repo); configured per-Host from the
  Super Admin dashboard, not via `.env`
- AI screening (`SCREENING_MODEL_DIR`, `ORT_DYLIB_PATH`) — optional, degrades to
  "workers disabled" if unset
- BTCPay / Lightning vars — only needed if you're enabling the lawyer-booking payment flow

## Checklist

- [ ] App running end-to-end (frontend + all three WebSocket services + Rust backend)
- [ ] `AUTODRAFTER_SECRET` and `CHAT_ENCRYPTION_KEY` set (backend won't boot without them)
- [ ] `HOST_OPERATOR_NSEC` generated and set (dedicated per-Host key, never a personal nsec)
- [ ] `HOST_BADGE_*` vars set and badge definition republished
- [ ] `HOST_ORG_SLUG`/`HOST_ORG_NAME`/`HOST_ORG_URL` set and directory entry republished
- [ ] First Super Admin account seeded, logged in, and able to reach every dashboard tab
