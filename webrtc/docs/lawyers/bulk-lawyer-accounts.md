# Bulk lawyer accounts

A Host uploads a list of lawyers (CSV: `full_name`, optional `group` and `email`, at most 10,000
rows per batch) and gets one claim code per lawyer. No account exists until the lawyer claims it:
on `/claim` they enter the code, scan or upload the QR on their IBP card (or type the roll number
when IBP cannot be reached), and pick a new key or one they already hold. The claim creates an
approved lawyer under the Host's name, issues the badge and marks the roster for republishing.

## Moving parts

| Piece | Where |
|---|---|
| Batches, accounts, reissue, revoke, export | `src-rust/src/components/api/lawyer_batches.rs`, `/api/host/lawyer_batches` (Host only) |
| Claim | `src-rust/src/components/api/lawyer_claim.rs`, `POST /api/lawyer_claim` (public, shares `/idp_verify`'s rate limit) |
| Tables | `lawyer_account_batches`, `provisioned_lawyer_accounts` (migration 143) |
| Host UI | Accounts → Lawyer accounts (`SuperAdmin/Accounts/LawyerAccountsPanel.tsx`, `BulkLawyerDialog.tsx`, `ClaimCodesResult.tsx`) |
| Claim page | `src/components/Auth/ClaimPage.tsx` |

- Codes are stored only as an HMAC. The create and reissue answers (`Cache-Control: no-store`) are
  the only copy; the browser puts them in a ZIP of parts (mail-merge CSV, printable QR slips,
  links). The code travels after `#` in the link, so it never reaches a server log.
- Codes expire after `CLAIM_CODE_TTL_DAYS` (default 30, at most 365). Reissuing gives an unclaimed
  account a new code and kills the old one.
- A roll number already linked to another account refuses the claim, keeps the code valid and
  flags the account for the Host (`roll_conflict_at`).
- Only a roll number read from the IBP card, under the Host's name, is linked to the profile. A
  typed one, or one whose IBP name differs, is kept on the claim row (`unverified_roll_hmac`) and
  links nothing, so someone using another lawyer's number or card cannot lock that lawyer out;
  the Host sees "Roll number not verified" or "Name differs from IBP".

## Keys

Both are 64-character hex, set once (rotating either breaks what was hashed with it). Unset turns
the feature off: the Host routes and the claim answer 503.

- `CLAIM_CODE_HMAC_KEY`: hashes claim codes.
- `ROLL_NUMBER_HMAC_KEY`: hashes roll numbers; also used by account linking.

## Roster size

The Host-group roster is one Nostr event listing up to `MAX_ROSTER_MEMBERS` (10,000, from the
kernel) as `p` tags, about 72 bytes each: 143 KB at 2,000 members, 713 KB at 10,000. **No default
relay took a 10,000-member roster**, and most refuse one of 2,000 (see the relay test below), so a
Host with more than about 2,000 members has a roster that most relays drop. Paged rosters are a
separate kernel task.

## Load check (2026-12-07)

Postgres 16 loaded with `db/dump.sql`, seeded with 10,000 claimed lawyers (users, profiles,
approvals, rooms, claimed account rows; half with refresh tokens, renewal dates spread over 60
days). The release backend image ran on an internal-only Docker network and was timed over HTTP
from the host. The upload step added 10,000 more accounts first, so the list timings ran over
30,000 rows. Target: median under 300 ms per API call.

| Call | Median | Max | Runs |
|---|---:|---:|---:|
| Batch upload, one chunk of 1,000 rows | 129 ms | 148 ms | 10 |
| Host list, page 1 (50, by name) | 111 ms | 130 ms | 21 |
| Host list, page 200 (100, by created) | 94 ms | 200 ms | 21 |
| Host list, name search | 9 ms | 11 ms | 21 |
| Host list, claimed in the seeded batch (10,000) | 37 ms | 62 ms | 21 |
| Host batch list | 33 ms | 42 ms | 21 |
| Host CSV export, one batch of 10,000 | 156 ms | 166 ms | 5 |
| `GET /db_api/lawyers`, first page | 76 ms | 84 ms | 21 |
| `GET /db_api/lawyers`, offset 9,000 | 99 ms | 203 ms | 21 |
| `GET /db_api/lawyers`, search | 105 ms | 151 ms | 21 |
| Login (challenge + verify) | 29 ms | 36 ms | 9 |

Background workers, timed as their queries (`EXPLAIN ANALYZE`):

| Pass | Time |
|---|---:|
| Renewal sweep, expired-session select | 23 ms |
| Renewal, inactivity select | 10 ms |
| Roster member fetch (10,074 members) | 8 ms |

## Relay test (2026-12-07)

Run from the dev machine with a throwaway key, against the kernel's 10 default relays. Rosters
used their own `d` tag (`moreinlaw-relay-size-test`) and were followed by NIP-09 deletions.

| Relay | Largest roster taken | Refused at | Badges (40) |
|---|---|---|---|
| relay.primal.net | 1,500 | 2,000: "too many tags" (limit 2,000 tags) | all |
| relay.snort.social | 5,000 | 10,000: connection dropped (512 KB limit) | all |
| relay.nostr.net | 1,500 | 2,000: "too many tags" | 21 of 40: "too many events from this key (60/60s)" |
| offchain.pub | 500 | 1,000: "event too large" (64 KB limit) | none: "not in our web of trust" |
| relay.damus.io | 250 | rate-limited, then banned this IP for the rest of the test | none (banned) |
| relay.nostrplebs.com | none | needs a Nostr Plebs NIP-05 | none |
| nostr.oxtr.dev | none | "No space left on device" | none |
| nostr-pub.wellorder.net | none | down (HTTP 503) | none |
| nos.lol, nostr.mom | none | unreachable from this network | none |

The damus ban came from this test's own rapid reconnects; its 1 MB NIP-11 limit suggests it would
take larger rosters, so it is worth retesting from the server.

**Badge rate.** The release image with a throwaway `HOST_OPERATOR_NSEC` and 40 pending badges,
on a schema-only database (no real users):

- kind 30777 only: 40 badges in 103 s, about 2.6 s each
- with NIP-58 on (definition + award, 3 events per badge): 40 in 133 s, about **3.3 s each, or
  roughly 1,100 an hour**. 10,000 claims take about 9 hours to badge; a wave of 500 takes about
  30 minutes. Logins are not delayed: lawyers are approved at claim.
- The first badge waits about 25 s while the pool connects. relay.nostr.net's 60 events a minute
  per key is below the outbox's pace with NIP-58 on; the missed events are retried on later sweeps.

Only 3 of the 10 defaults took every badge (primal, snort.social, mostly relay.nostr.net). Replacing
the dead, whitelisted and web-of-trust relays in `DEFAULT_RELAYS` is a kernel change, not PR 1.
