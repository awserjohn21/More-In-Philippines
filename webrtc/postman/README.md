# Postman/Newman integration testing standards

## TL;DR

Every new or changed backend route handler needs Postman test coverage before merge:

- ✅ The success path
- ✅ The relevant error paths (missing auth, wrong role, not found, conflict, etc.)

Why this doc exists: this repo has already shipped handlers without matching tests,
and tests that quietly stopped checking what they claimed to. The rules below capture
what "done right" looks like, so nobody has to rediscover them the hard way again.

## Contents

1. [Where tests live](#1-where-tests-live)
2. [How to name a test](#2-how-to-name-a-test)
3. [How auth works in tests](#3-how-auth-works-in-tests)
4. [Fixture users — required for new identities](#4-fixture-users--required-for-new-identities)
5. [Keep the DB schema and dump.sql in sync](#5-keep-the-db-schema-and-dumpsql-in-sync)
6. [Assert the JSON error shape, not raw text](#6-assert-the-json-error-shape-not-raw-text)
7. [Don't let tests fight rate limiters](#7-dont-let-tests-fight-rate-limiters)
8. [Running tests: local vs CI](#8-running-tests-local-vs-ci)
9. [PR checklist](#9-pr-checklist)

---

## 1. Where tests live

One collection file per domain, under `postman/collections/` — `auth.json`,
`tickets.json`, `invites.json`, etc. Each one lines up with a `web::scope(...)`
block in `src-rust/src/main.rs`.

**Adding routes to something that already exists?**
→ Add test items to that domain's existing collection file. Done.

**Adding a whole new feature/scope?**
→ New collection file, **and** one manual step: add it to
`.github/workflows/ci.yaml`'s `matrix.collection` list.

> ⚠️ **Easy to miss.** `run-all.sh` auto-discovers new files (it just globs the
> folder). CI does **not** — its collection list is a hardcoded YAML array. Skip this
> step and your new file will pass locally forever while CI silently never runs it.

## 2. How to name a test

```
<HTTP status> - <who/condition> <does what> on <route/feature>
```

Examples:
```
401 - no token on tickets create
403 - non-super_admin cannot update tab_permissions
404 - get invite metadata for bogus token
409 - cannot delete an account with activity history
200 - paralegal fetches own tab_keys
```

Setup steps that create fixture data via the real API follow their own pattern, and
always come in pairs:

```
setup - create paralegal invite (detail)
setup - redeem paralegal invite (detail)
```

## 3. How auth works in tests

Tests don't log in for real — each authenticated request's **prerequest script**
signs its own JWT locally. Every collection reuses the same boilerplate; only the
`payload` claims change per persona:

```js
(function(){
    const CryptoJS = require('crypto-js');
    const payload = {
        sub: 'npub1cjqkvz65wfh6rndpf9uuynxv73uuxvd8dkd94336sypf28zrt5ashdanfu',
        user_id: 30,
        role: 'lawyer',
        exp: Math.floor(Date.now() / 1000) + 3600,
        token_type: 'access'
    };

    const secret = pm.environment.get('JWT_SECRET');
    if (!secret) { throw new Error('JWT_SECRET is not set in environment'); }

    const header = { alg: 'HS256', typ: 'JWT' };

    function base64url(source) {
        return CryptoJS.enc.Base64.stringify(source)
            .replace(/=+$/, '')
            .replace(/\+/g, '-')
            .replace(/\//g, '_');
    }

    const encodedHeader = base64url(CryptoJS.enc.Utf8.parse(JSON.stringify(header)));
    const encodedPayload = base64url(CryptoJS.enc.Utf8.parse(JSON.stringify(payload)));
    const signatureInput = encodedHeader + '.' + encodedPayload;
    const signature = CryptoJS.HmacSHA256(signatureInput, secret);
    const encodedSignature = base64url(signature);
    const jwtToken = `${encodedHeader}.${encodedPayload}.${encodedSignature}`;

    pm.request.headers.upsert({ key: 'Authorization', value: `Bearer ${jwtToken}` });
})();
```

A couple of things worth knowing:

- `JWT_SECRET` isn't committed anywhere — it's read from the environment at runtime
  (`.env.test` locally, a repo secret in CI).
- `401 - no token on ...` tests just skip this script entirely, so the request goes
  out with no `Authorization` header.

## 4. Fixture users — required for new identities

If a prerequest script forges a new `(npub, user_id)` pair, that user needs to
actually exist in the database — otherwise any write tied to a foreign key (invites,
tickets, tab permissions, audit logs...) will 500.

Add a row to the fixtures block at the bottom of `db/dump.sql`:

```sql
-- ============================================================
-- Postman/Newman test fixtures: several postman/collections/*.json
-- prerequest scripts forge JWTs for these exact (npub, user_id) pairs to get
-- deterministic super_admin/paralegal auth without a real login flow. These
-- rows must exist so FK-constrained writes (user_invites,
-- persona_tab_permissions, etc.) succeed against those fixed ids.
-- ============================================================

INSERT INTO public.users (id, npub, is_super_admin, is_paralegal, approval_status)
VALUES
  (1, 'npub1superadmintest0000000000000000000000000000000000000000', true, false, 'approved'),
  (2, 'npub1paralegaltest00000000000000000000000000000000000000000', false, true, 'approved'),
  (99, 'npub1paralegaltest2000000000000000000000000000000000000000000', false, true, 'approved')
ON CONFLICT (id) DO NOTHING;
```

Follow the same shape — fixed `id`, fixed fake `npub`, only the flags your test
actually needs — then re-run the `setval(...)` line right after it so the ID
sequence stays consistent.

**Two gotchas that have already caused real bugs:**

- **The npub must actually be valid.** It has to be proper bech32 *and* decode to a
  real point on the secp256k1 curve. A hand-typed placeholder like
  `npub1testfixtureboguslookingstring` will likely fail validation with a 400 the
  moment it's used somewhere real (e.g. redeeming an invite). Generate a real value —
  don't hand-type one.
- **Watch for DB-level uniqueness rules** on any flag a future migration adds with a
  partial unique index. Before copying a flag into your fixture row, check whether
  the handler's authorization check actually reads that DB column, or just the JWT
  claim. If it's the JWT, you don't need to set the DB flag — and forcing it anyway
  can crash the whole test database on startup.

## 5. Keep the DB schema and dump.sql in sync

`docker-compose.yaml` builds `test-db` straight from `db/dump.sql` — it does **not**
replay `db/migrations/*.sql`. So:

> Added a new migration? Hand-apply the same change to `dump.sql`.

Otherwise your local/CI tests run against a stale schema, and you get confusing
"column does not exist" errors that look unrelated to whatever you actually changed.

## 6. Assert the JSON error shape, not raw text

Every error response follows this shape (see
`.github/instructions/error-handling.instructions.md`):

```json
{ "error": "Human-readable message", "code": "MACHINE_CODE", "details": {} }
```

So assertions should check the parsed JSON, not the raw response text:

```js
pm.test("Body reports error contract", function () {
    const body = pm.response.json();
    pm.expect(body.error).to.eql("Missing Authorization bearer token");
    pm.expect(body.code).to.eql("UNAUTHORIZED");
});
```

Common status → code pairs:

| Status | Code |
|---|---|
| 400 | `INVALID_INPUT` |
| 401 | `UNAUTHORIZED` |
| 403 | `FORBIDDEN` |
| 404 | `NOT_FOUND` |
| 409 | `CONFLICT` |
| 429 | `RATE_LIMITED` |
| 500 | `INTERNAL_ERROR` |

## 7. Don't let tests fight rate limiters

Some routes (like `/api/tickets`) sit behind a real rate limiter
(`services/rate_limit.rs`). If a collection fires enough requests fast enough, it can trip
that limiter mid-run.

- ✅ **Do:** slow the test down with Newman's `--delay-request`, via the
  `NEWMAN_DELAY_MS` env var (already wired through `docker-compose.yaml`,
  `run-all.sh`, and `ci.yaml`).
- ❌ **Don't:** loosen the actual rate-limit config just so tests run faster.

## 8. Running tests: local vs CI

**Local — `./postman/run-all.sh`** (run from `webrtc/`):
- Boots `test-db` + `backend` once, reusing whatever backend image is already
  cached — it does **not** rebuild, so repeat runs stay fast
- Runs every collection back-to-back against that same fresh DB
- Tears everything down on exit, even if something fails

Because it doesn't rebuild, **if you've changed any Rust code in `src-rust`
since the last build, run `docker compose --env-file .env.test build backend`
first** — otherwise `run-all.sh` silently keeps testing the old binary. The same
applies to the single-collection command below.

Run `./scripts/setup-docker.sh` once beforehand if this is a fresh machine — it
checks Docker is installed/running and creates the `.env.test` file this depends on
(gitignored, so a fresh clone won't have it). See `../scripts/README.md`.

**CI — `.github/workflows/ci.yaml`:**
- Runs one job per collection file, in parallel
- Each job gets its own fresh, throwaway `test-db` + `backend`

**Paywall service (`pro_bono.json`):** the pro bono issue/validate/redeem routes live in the
separate `paywall` binary (`{{paywallUrl}}`, port 8084), declared under the compose profile
`paywall` so only this collection pays for it. CI sets `COMPOSE_PROFILES=paywall` for that
leg and `run-all.sh` starts it by name; for a manual single-collection run add
`COMPOSE_PROFILES=paywall` to the command below. Both services need `PROBONO_CODE_HMAC_KEY`
(set by `setup-docker.sh` in `.env.test`).

**Running a single collection manually** (e.g. while iterating on one handler):

```bash
COLLECTION_FILE=tickets.json docker compose --env-file .env.test up \
  --exit-code-from newman --abort-on-container-exit
```

Same caveat as above: this reuses whatever `auto_drafter_backend:ci` image is
already cached, so backend code changes need an explicit
`docker compose --env-file .env.test build backend` first.

`test-db` doesn't have this problem — every `up` without `-v`-persisted volumes
loads `dump.sql` fresh — but do note that `test-db` only re-reads `dump.sql` on a
genuinely new container. If a previous run's `test-db` container is still around
(you didn't `down -v` after it), `up` will reuse it as-is, `dump.sql` changes and
all. Run `docker compose --env-file .env.test down -v` first if you've edited
`dump.sql` and want to be sure you're testing against the new version.

## 9. PR checklist

Before opening a PR for a new/changed handler:

- [ ] Tests cover the success path and every relevant error path
- [ ] Any new forged identity has a fixture row in `db/dump.sql` (valid npub, no
      flag conflicts)
- [ ] Any new migration is also applied to `db/dump.sql`
- [ ] Error assertions check `.error`/`.code`, not raw response text
- [ ] New collection file? It's in `ci.yaml`'s `matrix.collection` list
- [ ] `./postman/run-all.sh` passes clean, start to finish
