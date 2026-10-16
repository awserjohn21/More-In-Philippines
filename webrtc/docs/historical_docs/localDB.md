# Local Postgres via Homebrew (no Docker, no sudo)

> **⚠️ SUPERSEDED:** This plan targeted migration 007 and a Tech Admin POC. The Tech Admin role has since been fully removed (migration 045/AD-100) and the schema has moved far past migration 007. See `webrtc/docs/database/LOCAL_DB_SETUP.md` for current local DB setup instead.

Companion to `../database/LOCAL_DB_SETUP.md` (the Docker-based approach) — use **this** doc instead when `docker` isn't installed and you don't have a passwordless `sudo` to install one (e.g. a remote/sandboxed dev environment). Same end goal: a local Postgres 16 standing in for the office LAN DB at `192.168.1.74:5432` while you can't reach it.

Status: **planned, not yet executed** — paused mid-`brew install` due to a slow connection. Pick up from step 1.

## Why Homebrew

Exploration on this machine found:
- No `docker` binary installed.
- No local Postgres installed, and `sudo apt install postgresql` needs a password that can't be supplied non-interactively here.
- **Linuxbrew is already installed** (`/home/linuxbrew/.linuxbrew/bin/brew`) and has a `postgresql@16` formula (matches the `postgres:16` image used in `webrtc/docker-compose.yaml` and in `../database/LOCAL_DB_SETUP.md`) that installs entirely into the user's home directory — no root needed anywhere in this flow.

## Data-freshness caveat

`webrtc/db/dump.sql` is a **static snapshot** from whenever someone last ran the `pg_dump` step in `webrtc/db/INSTRUCTIONS.md` — not a live mirror of the office DB's current state. As of this writing it **predates migration `db/migrations/archive/007_tech_admin_tickets.sql`**, which was applied directly to the live office DB in an earlier session but never re-exported into `dump.sql` afterward. That means a fresh restore from `dump.sql` alone is missing:
- `users.is_tech_admin` / `users.is_head_tech_admin` columns
- `tech_admin_submissions`, `support_tickets`, `ticket_escalation_history` tables
- Any Tech Admin / ticket test data created during live testing (e.g. the "Ivan Klein Dev" Head Tech Admin row) — that only exists on the office DB.

Fix: restore `dump.sql`, then apply `007_tech_admin_tickets.sql` on top (idempotent — safe even though it's the same file already run against the office DB). Any Tech-Admin-specific test data has to be recreated locally afterward (fast: sign up → seed as Head, same steps as before, just against `localhost` this time).

## Steps

### 1. Install Postgres 16 via Homebrew (no sudo)
```bash
brew install postgresql@16
```
Creates a default cluster at `/home/linuxbrew/.linuxbrew/var/postgresql@16` (via `initdb`, per `brew info postgresql@16`'s Caveats section). This step was interrupted last time due to a slow connection — safe to just re-run; brew resumes/retries downloads.

### 2. Start it and create a role/db matching production naming
```bash
brew services start postgresql@16   # or: pg_ctl -D /home/linuxbrew/.linuxbrew/var/postgresql@16 start
createuser -s auto_admin
createdb -O auto_admin auto_db
```
Matching the existing `auto_admin`/`auto_db` naming from `dump.sql` means the connection string only needs a host swap, not a full rewrite.

### 3. Restore the schema/data snapshot, then catch it up to migration 007
```bash
psql -U auto_admin -d auto_db -f webrtc/db/dump.sql
psql -U auto_admin -d auto_db -f db/migrations/archive/007_tech_admin_tickets.sql
```

### 4. Toggle `.env` in place — no new file needed
`webrtc/.env` is already gitignored (as is `webrtc/src-rust/.env`, which is a symlink to the same file per `../database/LOCAL_DB_SETUP.md`), so there's no risk in editing it directly. Keep **both** values, one commented:
```
# DATABASE_URL=postgres://auto_admin:<password>@192.168.1.74:5432/auto_db   # office LAN
DATABASE_URL=postgres://auto_admin@localhost:5432/auto_db                  # local (Homebrew)
```
Same treatment for `VITE_API_URL` (currently `https://192.168.1.76:6969`, LAN-only reachable) — comment it out and set `https://localhost:6969` alongside it, since the frontend needs to hit wherever the backend actually is too.

**Switch script** — add `webrtc/scripts/switch-env.sh {local|lan}`: a small `sed`-based script that comments/uncomments the matching `DATABASE_URL`/`VITE_API_URL` pairs in `.env` based on the argument, so going back to the office LAN later is one command (`./scripts/switch-env.sh lan`) instead of manual editing.

### 5. Verify
```bash
psql -U auto_admin -d auto_db -c "\dt"          # confirms all tables, incl. the 3 new Tech Admin ones
cd webrtc/src-rust
cargo sqlx prepare && cargo build               # confirms schema matches what the code expects
cargo run                                       # then: curl -k https://localhost:6969/health
```
Then re-seed a local Head Tech Admin (sign up via `/techadmin/signup` against the now-local backend, promote via the same raw `UPDATE` used before) so the Tech Admin dashboard POC has something to test against locally.

## Relaunching later

Unlike the Docker approach (`--rm` container, wiped on stop), a Homebrew-installed Postgres **persists** across restarts by default — data stays put once written. After a machine restart, just:
```bash
brew services start postgresql@16
```
No need to re-restore `dump.sql` or re-run migration 007 unless you deliberately drop the cluster.
