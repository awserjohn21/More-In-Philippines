# Host identity & badge setup

This is the identity/Nostr half of standing up a new MoreInLaw Host — generating the
per-Host operator key, configuring badge visibility, and publishing the org directory
entry that lets other Hosts (and eventually clients) verify this instance is legitimate.
For the rest of bringing up an instance (DB, TLS, object storage, etc.), see the top-level
[host-setup.md](../host-setup.md).

Every env var below lives in `webrtc/.env` (copy from `.env.example`). None of this is
required for the backend to boot — every piece is designed to degrade to "publishing
skipped, everything else still works" if left unset, so you can come back to it later.

## 1. Generate your Host operator key (`HOST_OPERATOR_NSEC`)

This key signs every event this Host authors: the kind-30777 verified-lawyer badge and the
kind-30000 host-group roster. **Generate a dedicated key per Host — never reuse a personal
login nsec, and never share it across Hosts.**

```bash
cd src-rust && cargo run --example generate_host_key
```

This prints both an `nsec` and its corresponding `npub` once. Save the `nsec` into
`HOST_OPERATOR_NSEC` in your `.env` — treat it as a secret, same as any other private key
(never commit it). The `npub` is what other Hosts/verifiers will eventually see referenced
from your org directory entry (step 3) and from every badge you issue — write it down
somewhere you can find again, since the running app never prints it back out.

If `HOST_OPERATOR_NSEC` is unset or invalid, badge/roster publishing is silently skipped —
the platform badge (the DB-record + JPEG every account gets) is unaffected either way.

## 2. Badge visibility (kind 30777 + NIP-58)

These control what your lawyer badges look like to both this platform and third-party
Nostr clients (Damus, Amethyst, etc.):

| Var | Purpose |
|---|---|
| `HOST_BADGE_RELAYS` | Comma-separated relay URLs. Must overlap the frontend's reading relays (`src/components/Utils/NostrUtilsGlobal.ts`) — exact match, no trailing-slash mismatches. |
| `HOST_BADGE_NAME` | Badge display name, e.g. `"Certified MoreInLawyer"`. |
| `HOST_BADGE_DESCRIPTION` | Short description shown alongside the badge. |
| `HOST_BADGE_IMAGE_URL` / `HOST_BADGE_THUMB_URL` | Public URLs to `webrtc/public/badges/badge.png` (1024×1024) and `badge-thumb.png` (254×254). |

All four `HOST_BADGE_*` vars must be set together, or the additive NIP-58 layer (kind 30009
definition + kind 8 award) is skipped — the proprietary kind-30777 badge itself is
unaffected either way; it's the sole authoritative mechanism regardless of NIP-58. See
[lawyer-badge-architecture.md](lawyer-badge-architecture.md) for why NIP-58 is additive-only,
never the primary mechanism.

## 3. Org directory entry (kind 30778)

This is the piece that lets a verifier confirm "this Host operator pubkey belongs to a
legitimate MoreInLaw Host" — signed by the platform maintainer key
(`AUTODRAFTER_SECRET`, not your own `HOST_OPERATOR_NSEC`), completing the two-tier signing
model described in [lawyer-badge-architecture.md](lawyer-badge-architecture.md#nostr-badge-layer).

| Var | Purpose |
|---|---|
| `HOST_ORG_SLUG` | Unique identifier for your org, e.g. `gaming-firm`. Becomes the event's `d` tag — pick something stable, since changing it later publishes under a new slot rather than updating the old one. |
| `HOST_ORG_NAME` | Human-readable org/firm name. |
| `HOST_ORG_URL` | Your instance's public URL. |

All three must be set together. Publishing reuses `AUTODRAFTER_SECRET` (already required at
boot) and `HOST_BADGE_RELAYS` above — no separate key or relay list to configure.

Unlike badge issuance, this isn't published automatically on any account lifecycle event —
a Super Admin triggers it explicitly:

```
POST /api/superadmin/host_group/directory/republish
```

(Bearer-authed, `super_admin` only.) A successful response returns the published event id.
Re-run this any time `HOST_ORG_NAME`/`HOST_ORG_URL` change, or after rotating
`HOST_OPERATOR_NSEC` (the `p` tag needs to point at your current operator pubkey). There is
no admin UI button for this endpoint yet (unlike the roster below) — trigger it directly
(Postman, curl, or your own script) with a `super_admin` bearer token.

## 4. Host-group roster (kind 30000) — informational only

`HOST_BADGE_RELAYS`/`HOST_OPERATOR_NSEC` above also cover the kind-30000 "host group
roster" — a list of your instance's non-deactivated staff and lawyers (clients are never
members), published as scaffolding for a not-yet-built host-group chat feature. There's
nothing to configure specifically for it; it republishes automatically on lawyer approval,
paralegal invite redemption, and deactivation/reactivation. A Super Admin can also force a
manual refresh from the "Host Group Roster" panel under `/superadmin/accounts` (or
`POST /api/superadmin/host_group/roster/republish` directly). Safe to ignore until the
host-group chat feature ships.

## Summary: minimum env for full badge/directory functionality

```bash
HOST_OPERATOR_NSEC=<from generate_host_key>
HOST_BADGE_RELAYS=wss://relay.damus.io,wss://nos.lol,wss://relay.nostr.band
HOST_BADGE_NAME="Certified MoreInLawyer"
HOST_BADGE_DESCRIPTION="Approved Contact Lawyer on this MoreInLaw Host"
HOST_BADGE_IMAGE_URL=https://<your-domain>/badges/badge.png
HOST_BADGE_THUMB_URL=https://<your-domain>/badges/badge-thumb.png
HOST_ORG_SLUG=<your-org-slug>
HOST_ORG_NAME="<Your Firm Name>"
HOST_ORG_URL=https://<your-domain>
```

Then, once deployed: log in as Super Admin and republish the roster from the admin UI, and
hit the directory-republish endpoint directly, to publish your org's first entries.
