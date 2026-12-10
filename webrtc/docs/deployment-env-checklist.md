# Deployment Environment Checklist

Six bugs on this project have had the same shape: the code reads a variable, the
deploy never sets it, and **the fallback is a working value**, so nothing errors
and nobody notices. Found so far, one at a time:

| Variable | What silently happened |
|---|---|
| `VITE_PAYWALL_SERVER_URL` | Frontend pointed payment calls at the visitor's own machine |
| `FRONTEND_BASE_URL` | Invite links generated cleanly, looked plausible, went nowhere |
| `HOST_GITHUB_TOKEN` / `_REPO_URL` | Ticket outbox self-disabled; tickets filed, no issues created |
| `VITE_CHAT_TRANSPORT` | **Production chat was not end-to-end encrypted** |
| `STORAGE_*` | Uploads not reaching object storage |
| `HOST_OPERATOR_NSEC` | Lawyer Nostr badges never published |

This file exists so the seventh is found by reading a list rather than by a user
reporting it months later.

---

## The rule

**A variable is dangerous in proportion to how well the app works without it.**

One that crashes on boot is harmless — you find out in thirty seconds. One whose
absence yields a *plausible* default is the one that reaches production and stays
there. Every row above is the second kind.

When adding a variable, ask: *if this is unset in production, does anything
visibly break?* If the answer is no, it belongs in the table below, and it
probably deserves a startup warning.

---

## Must be set, or the deployment is wrong

| Variable | Unset behaviour |
|---|---|
| `DATABASE_URL` | Fails to start — safe |
| `JWT_SECRET` | Fails to start. **Must match across backend, `yjs-server.cjs` and `peerjs-server.cjs`** — a mismatch surfaces as `signature does not verify` on the sockets |
| `CHAT_ENCRYPTION_KEY` | Startup asserts it |
| `DEPLOY_DOMAIN` | Caddy cannot route |
| `BOOTSTRAP_SUPER_ADMIN_NPUB` | First boot only, and **no account can administer the instance without it**. List two, comma-separated — nothing in the app creates a second super admin, and this goes inert once one exists |
| `ADMIN_CLAIM_CODE_SHA256`, `ADMIN_CLAIM_EXPIRES_AT` | Standard setup only, the other first-admin path: written by `scripts/standard-setup/install.sh` when no npub was given. Unset, `/claim-admin` answers 404 `CLAIM_NOT_CONFIGURED`; malformed, the claim stays closed |

## Silently degrade — check these specifically

| Variable | Unset behaviour | Severity |
|---|---|---|
| `STORAGE_*` / `AWS_*` | Chat attachments and session documents are written **inside the container**, which has no volume, and are destroyed by the next deploy. Uploads succeed; reads work until then | **Data loss** |
| `HOST_OPERATOR_NSEC`, `HOST_BADGE_*` | Lawyer Nostr badges queue as `pending` forever. Platform badges still work, so nothing looks broken | Feature silently off |
| `AUTODRAFTER_SECRET` **on the maintainer instance** | Boots normally as an ordinary Host: the organization registry routes answer 404 and nothing is ever approved or listed in the app. Setting it on an ordinary Host is the opposite mistake: that Host can then sign directory entries. Its npub is **pinned in the MoreInLaw app at build time**, so changing the secret hides every organization from already-released apps until a new release pins the new one (see [Which key is which](badges/host-setup.md#which-key-is-which)) | Feature silently off (maintainer) |
| `HOST_REGISTRATION_ON_START` | Standard setup only: `true` publishes the registration at every start and logs one `[REGISTRATION]` line. Unset (our servers), nothing is published until someone presses "republish" | Feature silently off |
| `HOST_ORG_SLUG`, `HOST_ORG_NAME`, `HOST_ORG_URL` | "Publish registration" fails with a message, but nothing else does: the organization simply never appears in the app. Relays are always the shared defaults plus optional `HOST_BADGE_RELAYS`. Optional: `HOST_API_URL` (defaults to `HOST_ORG_URL` + `/backend`) and `HOST_ORG_GEOHASH` (unset means no `g` tag, so no "nearest" sorting) | Feature silently off |
| `HOST_ORG_URL` **not matching the address people browse** | Only matters once `LOGIN_REQUIRE_SERVER_TAG` is on: then every web login is refused with `SERVER_MISMATCH`, because the browser signs its own origin and the server compares it with `HOST_ORG_URL`. With the switch off, `HOST_ORG_URL` is not compared at login. Check it matches the address people browse before switching on. Leave `HOST_ORG_URL` unset on local dev machines | **Nobody can sign in, once enforcement is on** |
| `LOGIN_REQUIRE_SERVER_TAG=true` without an `HOST_ORG_URL` that Publish registration accepts (https origin, no path, no trailing slash) | The backend refuses to start. With the switch off, a bad `HOST_ORG_URL` does not stop the boot | Fails loud |
| `REGISTRY_RELAYS` (maintainer) | Optional: added on top of the shared default relays, which are always read; when unset, its `HOST_BADGE_RELAYS` is added instead | None |
| `HOST_GITHUB_TOKEN`, `HOST_GITHUB_REPO_URL` | Outbox self-disables. Tickets are stored, no GitHub issues created | Feature silently off |
| `TURN_*` | Room is STUN-only. Most calls connect; participants behind carrier-grade NAT never do | Works for most people |
| `VITE_CHAT_TRANSPORT`, `VITE_ROOM_CHAT_TRANSPORT` | Both now default to `mls`, so unset is safe. Setting either to `websocket` makes chat **readable by the platform** | Safe by default |
| `PAYMENTS_ENABLED`, `VITE_PAYMENTS_ENABLED` | Paywall: default off, new payments get 503 `PAYMENTS_DISABLED`. Web: CD builds show paid booking unless the repo variable `PAYMENTS_ENABLED` is `false`, so paid booking can show while the paywall refuses it | Intended while paid booking is being tested |

> **`${VAR:-}` in the compose file does not mean the variable is set.** It means
> the key is forwarded with an empty value if `.env.deploy` omits it. Every
> `STORAGE_*` key appears in `docker-compose.deploy.yaml` and can still be empty
> at runtime. Check `.env.deploy` on the VM, not the compose file.

## Fine unset — defaults are the intended values

Worker tunables (`SCREENING_*`, `AFFIDAVIT_*`, `GITHUB_OUTBOX_*`,
`NOSTR_BADGE_OUTBOX_*`, `LAWYER_CLEANUP_*`, `ATTACHMENT_LIFECYCLE_*`), rate
limits (`CHALLENGE_RATE_*`), session caps (`SESSION_*`), `INVITE_TOKEN_TTL_HOURS`,
`TAB_ACCESS_REFRESH_SECS`, `LOG_FORMAT`, `TICKET_LOG_BUFFER_LEVEL`,
`ESCALATION_INCLUDE_LOGS`.

On the frontend, `VITE_CHAT_BLOSSOM_URL` and `VITE_WS_URL_PRESENCE` default to
the API origin (correct — both are served by the backend), and `VITE_STUN_URLS`
defaults to a four-operator list. All four are intended.

**Do not lower `ATTACHMENT_*` in a deployed environment.** They are env-tunable
so a withdraw → restore → erase cycle can be exercised in one sitting during
testing; the defaults are the real retention durations. See
[compliance/data-retention.md](./compliance/data-retention.md).

---

## Re-running this audit

Mechanical, and worth repeating whenever the deploy changes:

```sh
# backend: read by code but not named in the deploy
grep -rhoE 'env::var\("[A-Z_0-9]+"\)' src-rust/src src-rust/paywall/src \
  | sed -E 's/env::var\("//;s/"\)//' | sort -u > /tmp/code.txt
grep -oE "^\s+[A-Z_0-9]+:" docker-compose.deploy.yaml | tr -d ' :' | sort -u > /tmp/deploy.txt
comm -23 /tmp/code.txt /tmp/deploy.txt

# frontend: read by code but not passed as a build arg
grep -rhoE "import\.meta\.env\.VITE_[A-Z_0-9]+" src | sed -E 's/import\.meta\.env\.//' | sort -u
```

The output is a starting point, not a verdict — most hits are tunables with
correct defaults. Judge each by the rule at the top: *does anything visibly break
if this is unset in production?*
