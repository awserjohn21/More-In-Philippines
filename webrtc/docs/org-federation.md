# Organization federation

There is no central maintainer. Each instance's Host keeps its own list of MoreInLaw
organizations, and the instances compare notes through Nostr relays and, privately, directly.

## The model

- **Public, on relays:** each organization's kind-30779 registration (signed by its operator key,
  tagged `t=moreinlaw`, with a `picture`), and each instance's NIP-51 set (kind 30003,
  `d=moreinlaw-organizations`) of every organization it knows and has proved.
- **Private:** which organizations a Host verified. It is a signed kind-30003 list
  (`d=moreinlaw-verified-orgs`), never published to a relay. It is served at
  `GET /api/federation/verifications` over HTTPS, only to peer instances the Host accepted, who
  authenticate with NIP-98 (kind 27235: URL, method, and a 60 s window; the expected URL comes from
  this instance's own configuration). Notes stay in the database.
- **Public counts only:** `GET /api/federation/summary` returns each organization with
  `verified_by_count`, no verifier names. The /organizations page and an external leaderboard read it.

Coordinates are `30779:<operator hex>:<slug>`.

## When an organization shows up

An organization is listed only when its address is **proved**:

1. It has a signed 30779 from its operator key, stored by the relay sync only (newest `created_at`
   wins and an older or equal one never replaces it, so replaying a pre-move registration proves
   nothing). A hello or manual add only records the claimed slug and key; until the registration
   is read from the relays the row waits, unproved, unlisted, uncounted and unpublished. The
   stored registration's url must equal the row's address.
2. Its API base is on its own site: the portal's host or a subdomain of it, over https.
3. `<api base>/api/host_identity` answers with the same slug and operator npub (public IP, no
   redirects, size-capped).

Proofs are rechecked every 24 h. A row that fails stays out of the summary and the published set.

## Counting

`verified_by_count(org)` = distinct organizations P that are proved, accepted peers (`active`), not
the org itself, and whose last fetched verified list contains the org; plus 1 if this instance
verified it. This instance never counts for itself and is never its own peer. Hidden organizations
are not listed and not counted.

## Endpoints

Public: `GET /api/federation/summary`; `POST /api/federation/hello {url}` (rate
limited; proves the site and queues it as a **pending** peer, never auto-accepted);
`GET /api/federation/verifications` (NIP-98, accepted peers only; 401 `NIP98_INVALID`, 403
`NOT_A_PEER`, 503 `FEDERATION_NOT_CONFIGURED`).

Host only (`/api/host/federation/...`): `GET orgs`, `POST orgs {url}`, `POST orgs/{id}/verify`,
`DELETE orgs/{id}/verify`, `POST orgs/{id}/peer {status: active|blocked|none}`,
`POST orgs/{id}/recheck`, `POST sync`. Changes are written to the audit log (`account_admin`).

## Sync

`FEDERATION_SYNC_SECS` (default 3600; first run 30 s after boot) on every instance. It idles, with
one log line, unless `HOST_OPERATOR_NSEC` is set. Relays are always the shared default relays
(`moreinlaw_kernel::params::DEFAULT_RELAYS`), plus `REGISTRY_RELAYS` or `HOST_BADGE_RELAYS` on top. Steps, each failing independently: record this instance, read registrations and sets from
relays, read accepted peers' verified lists, run due address proofs, publish this instance's set if
it changed. The Federation panel shows the last sync, last error and last publish.

## Operator setup

1. `cd src-rust && cargo run --example generate_host_key`; set `HOST_OPERATOR_NSEC`.
2. Set `HOST_ORG_SLUG`, `HOST_ORG_NAME`, `HOST_ORG_URL` (and optionally `HOST_BADGE_RELAYS`,
   `HOST_API_URL`, `HOST_ORG_PICTURE`, `FEDERATION_SYNC_SECS`).
3. Check `https://<your site>/backend/api/host_identity` returns your slug and npub.
4. Host Dashboard, Accounts, Publishing: **Publish registration**.
5. Accounts, Organizations: **Add organization** by URL, **Accept peer** for firms you want to
   exchange verifications with, **Verify** the ones you vouch for.

The maintainer registry (kind 30778) runs on MoreInLaw's maintainer instance only, from
MoreInLaw's own repository; this copy applies to it and reads it, but does not include it.
