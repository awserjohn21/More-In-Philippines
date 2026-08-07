# `setup-docker.sh`

One-time local setup so a new machine can run the integration test suite
(`./postman/run-all.sh`).

## What it does

1. Checks Docker is installed
2. Checks the `docker compose` v2 plugin is available
3. Checks the Docker daemon is actually running
4. Creates `webrtc/.env.test` if it doesn't exist yet — this file is gitignored on
   purpose (it's throwaway, local-only test config, never real secrets), so a fresh
   clone won't have it. Its `AUTODRAFTER_SECRET`/`CHAT_ENCRYPTION_KEY` values are
   freshly generated with `openssl rand -hex 32` each time it's created.
5. Builds the backend Docker image once, so the first real test run isn't also
   paying for that build time

It's safe to run more than once — it leaves `.env.test` alone if it already exists,
and Docker reuses cached layers on repeat builds.

## How to run it

From the `webrtc/` directory:

```bash
./scripts/setup-docker.sh
```

If it's not executable (permissions don't always survive a copy/clone):

```bash
chmod +x scripts/setup-docker.sh
./scripts/setup-docker.sh
```

## Requirements

- [Docker](https://docs.docker.com/get-docker/) with the Compose v2 plugin, running
- [`openssl`](https://www.openssl.org/) (already present on virtually every Linux/macOS
  install) — only needed the first time, to generate `.env.test`'s test-only keys

## After it finishes

Run the integration test suite:

```bash
./postman/run-all.sh
```

See `../postman/README.md` for how that test suite itself works (naming conventions,
fixtures, CI wiring, etc.) if you're adding new tests rather than just running them.
