# Local DB Setup (Temporary, for Local Testing)

These are the current working instructions for standing up a local Postgres instance instead of connecting to the office DB — useful for local testing without touching shared data.

## 1. Edit `.env`

The DB connection lives in `webrtc/.env` (note: `webrtc/src-rust/.env` is a symlink to this same file — editing one edits both, since frontend and backend share it).

Open `webrtc/.env` and find your current `DATABASE_URL` line, e.g.:

```
DATABASE_URL=postgres://auto_admin:<password>@192.168.1.74:5432/auto_db
```

Comment it out and add a local one right below it, so switching back later is a one-line change:

```
# OFFICE DB (commented out for local testing — uncomment this and comment out the
# local one below to restore):
# DATABASE_URL=postgres://auto_admin:<password>@192.168.1.74:5432/auto_db
# LOCAL DB (temporary, for local testing):
DATABASE_URL=postgres://auto_admin:localtest@localhost:5433/auto_db
```

Leave every other variable in `.env` untouched (`JWT_SECRET`, `AUTODRAFTER_SECRET`, `CHAT_ENCRYPTION_KEY`, AWS keys, etc.) — only `DATABASE_URL` needs to change.

## 2. Start a local Postgres container

From the repo root (or anywhere — the volume mount uses an absolute-ish path, adjust if your checkout lives elsewhere):

```bash
docker run --rm -d \
  --name autodrafter-local-db \
  -e POSTGRES_DB=auto_db \
  -e POSTGRES_USER=auto_admin \
  -e POSTGRES_PASSWORD=localtest \
  -p 5433:5432 \
  -v "$(pwd)/webrtc/db/dump.sql:/docker-entrypoint-initdb.d/01_schema.sql" \
  postgres:16
```

Port 5433 (not 5432) avoids clashing with any Postgres you might already have running locally. `db/dump.sql` loads automatically on first init — it already has the full current schema.

Confirm it's ready:

```bash
docker exec autodrafter-local-db pg_isready -U auto_admin -d auto_db
```

## 3. Regenerate the sqlx query cache

```bash
cd webrtc/src-rust
cargo sqlx prepare
cargo check
```

This must be run against the local DB (i.e., after step 1's `.env` edit) — sqlx validates every `sqlx::query!` call against a live connection, so any query touching columns not yet on the connected DB will fail to compile until this regenerates `.sqlx/`.

## 4. Run the backend

Same terminal as step 3:

```bash
cargo run
```

## 5. Run the frontend (separate terminal)

```bash
cd webrtc
nvm use
npm install   # if you haven't already
npm run dev
```

Requires mkcert certs (`localhost+2.pem` / `localhost+2-key.pem`) to already exist in `webrtc/` — see `COMPLETE_SETUP_GUIDE.md` if they don't.

## 6. Test at https://localhost:5173/admin/signup

Walk through: account creation (name/country/keys) → IBP branch if you select Philippines (the real IBP endpoints aren't reachable in a from-scratch local test, so "Skip" is the realistic path) → affidavit generation/preview → liveness phase → upload → face verification. Spot-check the DB directly if needed:

```bash
docker exec -it autodrafter-local-db psql -U auto_admin -d auto_db -c "SELECT npub, live_check_photo IS NOT NULL AS has_photo FROM users;"
```

## 7. Restore your normal DB connection afterward

In `webrtc/.env`, uncomment your original office `DATABASE_URL` line and comment out (or delete) the local one. Then:

```bash
docker stop autodrafter-local-db   # --rm means it's fully removed on stop, nothing lingers
cd webrtc/src-rust
cargo sqlx prepare   # regenerate .sqlx/ against your normal DB again before committing
```

## Relaunching after a device restart

The container is started with `--rm`, so it does **not** persist across `docker stop`/reboot — data loaded via `dump.sql` is gone once the container stops. After a restart (of the container or the whole machine), just re-run step 2 to recreate it from scratch:

```bash
docker run --rm -d \
  --name autodrafter-local-db \
  -e POSTGRES_DB=auto_db \
  -e POSTGRES_USER=auto_admin \
  -e POSTGRES_PASSWORD=localtest \
  -p 5433:5432 \
  -v "$(pwd)/webrtc/db/dump.sql:/docker-entrypoint-initdb.d/01_schema.sql" \
  postgres:16
```

Notes:

- If a stale container with the same name is still lingering (e.g. Docker itself was restarted uncleanly and didn't clean up), `docker run` will fail with a name conflict. Remove it first: `docker rm -f autodrafter-local-db`, then re-run the command above.
- `.env` should already point at `DATABASE_URL=postgres://auto_admin:localtest@localhost:5433/auto_db` from step 1 — no edit needed unless you'd previously restored the office DB URL, in which case redo step 1.
- Since the local DB is recreated fresh from `dump.sql` each time, any test data you added in a previous session (approved lawyers, uploaded photos, etc.) will **not** be there — re-seed as needed.
- No need to re-run `cargo sqlx prepare` on a plain relaunch — the schema from `dump.sql` is unchanged, so the existing `.sqlx/` cache is still valid. Only re-run it if you've since pulled schema changes or edited queries.
