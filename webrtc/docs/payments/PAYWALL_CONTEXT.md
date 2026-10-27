# Paywall Service — Current Setup & Next Steps

Context/handoff doc for the MoreInLaw - Online **paywall** microservice (Bitcoin Lightning + on-chain consultation payments). Trust the code over this doc if they diverge.

---

## 1. Where the paywall sits in the repo

MoreInLaw - Online is a monorepo, but **`webrtc/` is the only actively developed app**. The paywall is a standalone Rust (Actix Web) microservice:

```
webrtc/src-rust/paywall/          # this service
webrtc/src-rust/                   # main backend (auth, lawyers, bookings) — separate binary
webrtc/src/                        # React frontend
webrtc/db/dump.sql                 # full Postgres schema (shared DB)
webrtc/docker-compose.yaml         # test-db (postgres:16) + backend + newman
```

- Runs on **port 8084**; the frontend reaches it via `VITE_PAYWALL_SERVER_URL` (default `http://localhost:8084`).
- Shares the **same PostgreSQL** as the main backend.
- It is a **library + binary** crate (`src/lib.rs` exposes `config`, `database`, `handlers`, `models`, `services`, `utils`) so integration tests can call internals.

---

## 2. Service structure

```
src/
├── main.rs            # HTTP server, route registration, spawns background loops
├── config.rs          # env loading, BtcPayClient factory, http_client
├── database.rs        # PG pool init + CREATE TABLE (invoices, pro_bono_*)
├── models.rs          # request/response DTOs
├── utils.rs           # pro-bono code gen, validation
├── handlers/
│   ├── invoice.rs         # Lightning: /generate-invoice, /check-payment
│   ├── btcpay_onchain.rs  # On-chain: generate/check/list
│   └── probono.rs         # Monthly pro-bono codes
└── services/
    ├── btcpay.rs      # BTCPay Greenfield API wrapper + LNURL + forward fns
    ├── invoice.rs     # expiry cleanup loop, check_expiration
    ├── forwarder.rs   # background forwarders (on-chain + Lightning)
    └── probono.rs     # monthly usage tracking
tests/                 # DB-backed integration tests (btcpay_db_e2e, invoice_service_e2e,
                       #   probono_service_e2e, lightning_forward_retry_e2e)
```

### Config / env vars (`src/config.rs`)
| Var | Purpose |
|-----|---------|
| `DATABASE_URL` | Postgres connection |
| `BTCPAY_URL` | BTCPay server base URL |
| `BTCPAY_API_KEY` | Greenfield API token |
| `BTCPAY_STORE_ID` | Single platform store id |
| `PLATFORM_WALLET` | LNURL/Lightning Address the platform receives to |
| `PLATFORM_FEE_PERCENTAGE` | Service fee (e.g. `10`) |

**All BTCPay operations use one global store** — there is no per-lawyer store today.

---

## 3. Payment flows

### Lightning (custodial forward model)
1. `GET /generate-invoice?lawyer_id=` — reads the lawyer's `lightning_contact` + `consultation_fee_sats`, computes `platform_fee = ceil(fee * pct/100)`, and creates **one** BOLT11 for `consultation_fee + platform_fee` on the **platform's** BTCPay store. Returns the invoice + server-rendered QR.
2. Frontend polls `GET /check-payment?invoice_id=` every ~3s.
3. When BTCPay reports **Paid**, the invoice is marked `paid=TRUE` and the lawyer's `consultation_fee` is **forwarded** to their LNURL/Lightning Address via BTCPay `/lightning/BTC/pay` (`forward_lightning_to_lawyer`, `services/btcpay.rs`).
4. `meeting_link` is returned to the client.

> This is "brief custody": the full amount lands in the platform store, then the lawyer's cut is forwarded out. (A **non-custodial split redesign is being explored on a separate branch** — out of scope for this service as it stands.)

### On-chain
`POST /generate-onchain-payment` → BTCPay address + QR; `GET /check-onchain-payment` polls; a background forwarder (`onchain_payment_forwarder`) sends the lawyer's share to their `onchain_address` with retries.

### Pro-bono
Monthly codes (`/generate-monthly-probono-code`, `/validate-…`, `/use-…`) enforcing one free consult per user per month.

### Background loops (spawned in `main.rs`, each in a restart-wrapper)
- `cleanup_expired_invoices` — deletes **unpaid** invoices older than 5 min (every 30s).
- `onchain_payment_forwarder` — retries on-chain forwards (every 60s, cap 5).
- `lightning_payment_forwarder` — **new** (see §5): retries Lightning forwards (every 60s, cap 5).

---

## 4. Relevant DB tables (in `webrtc/db/dump.sql`)

- **`users`** — `lightning_contact`, `consultation_fee_sats` (default 1000), `onchain_address`, `is_lawyer`, `approval_status`. *Note: no endpoint currently writes the payment fields — they're set manually in the DB.*
- **`invoices`** — Lightning payments: `paid`, `forwarded_to_lawyer`, `forward_error`, `verification_attempts`, and now **`forward_attempts` + `last_forward_attempt`**.
- **`btcpay_onchain_payments`** — on-chain payments with `forward_attempts`/`last_forward_attempt`/`forward_error` (the retry pattern the Lightning path now mirrors).
- **`pro_bono_codes`**, **`pro_bono_monthly_usage`**.

---

## 5. Lightning forwarding retry (merged)

**Problem:** the Lightning forward was fire-and-forget (a one-shot `tokio::spawn` in `check_payment`). A single failure (LNURL down, no liquidity, BTCPay error) meant the lawyer was **never** paid and the invoice sat `paid=TRUE, forwarded_to_lawyer=FALSE` forever. The on-chain path already had a retry loop; Lightning did not.

**What was added** (mirrors `onchain_payment_forwarder`):
- `database.rs` / `dump.sql`: `forward_attempts`, `last_forward_attempt` columns on `invoices` + `idx_invoices_forward_ready`.
- `services/btcpay.rs`:
  - `claim_lightning_forward(db, id)` — atomically increments the attempt counter, stamps `last_forward_attempt`, clears stale `forward_error`, guarded by `forwarded_to_lawyer = FALSE` (prevents double-pay; counts every failure path).
  - `select_forwardable_lightning_invoices(db)` — the loop's eligibility query (`paid AND NOT forwarded AND attempts < 5`).
  - `forward_lightning_to_lawyer` hardened: claim-before-pay at the top; idempotent success-mark (`WHERE forwarded_to_lawyer=FALSE`, clears error).
- `services/forwarder.rs`: `lightning_payment_forwarder(db)` — 60s loop, cap 5, 2s spacing, logs "manual intervention" at the cap.
- `main.rs`: loop spawned alongside the others.
- `handlers/invoice.rs`: **intentionally untouched** — its existing spawn is the fast first attempt; the loop is the retry safety net.
- `tests/lightning_forward_retry_e2e.rs`: 1 terminal-runnable unit test (`attempts_exhausted_at_cap`, no DB) + 4 `#[ignore]`d DB-backed tests (claim increments; claim blocked after forwarded; select only eligible; cap reached).

> **Temporary test scaffolding:** `MAX_FORWARD_ATTEMPTS` + `attempts_exhausted` in `services/btcpay.rs` exist to give the pure unit test something to check without a DB. **Remove them after forwarding-retry testing is signed off** and revert the lightning loop's exhaustion check in `services/forwarder.rs` back to the inline `attempts + 1 >= 5`.

**Status:** Merged (commit "Reinforcing Lightning forwarding with retry attempts"). `forward_attempts`/`MAX_FORWARD_ATTEMPTS` are live in `services/btcpay.rs` and `services/forwarder.rs`; `cargo build` and `cargo build --tests` pass, and the pure unit test runs with no DB.

---

## 6. Testing

The lightning forward-retry file has a **pure unit test that runs with no DB**, plus DB-backed tests behind `--ignored`. The other e2e files (`btcpay_db_e2e`, `invoice_service_e2e`, `probono_service_e2e`) are DB-backed, connect via `DATABASE_URL`, and use session-scoped `TEMP` tables (safe against any reachable Postgres; they hard-panic if `DATABASE_URL` is unset). From `webrtc/src-rust/paywall/`:

```bash
# No DB needed — pure retry-cap unit test (the 4 DB tests show as "ignored"):
cargo test --test lightning_forward_retry_e2e

# DB-backed tests (claim/select against Postgres):
export DATABASE_URL=postgres://user:pass@host:5432/dbname
cargo test --test lightning_forward_retry_e2e -- --ignored   # the 4 retry DB tests
cargo test -- --nocapture                                    # all tests, show output
```

Disposable DB (isolated, torn down after):
```bash
docker run -d --name adf_test_pg -e POSTGRES_PASSWORD=test -e POSTGRES_USER=test -e POSTGRES_DB=test -p 5544:5432 postgres:16
export DATABASE_URL=postgres://test:test@localhost:5544/test
cargo test --test lightning_forward_retry_e2e -- --ignored
docker rm -f adf_test_pg
```

- **No `cargo sqlx prepare` needed** — the paywall uses runtime `sqlx::query` (no compile-time macros / no `.sqlx`).
- **Clippy currently fails in this environment** due to a toolchain/dependency-cache issue (rebuilds all deps and dies on `icu_properties`/`parking_lot_core`) — unrelated to the code; `cargo build` is the reliable check here.

---

## 7. Known gaps / next steps

From the payment-system gap scan (severity in parens). Fixed by the retry work: G1 (no retry), G3 (non-idempotent forward), G4 (attempts not incremented on pre-send failures), G6 (stale error on success).

**Still open:**
- **G2 (High) — paid client blocked from service.** `meeting_link` is only returned once `forwarded_to_lawyer=TRUE` (`handlers/invoice.rs`). A client who already paid is denied their meeting if the lawyer-side forward is stuck. Fix: return `meeting_link` on `paid=TRUE`. *(Deferred to keep this change scoped to the retry work.)*
- **G5 (Med) — pay result not inspected.** `pay_lightning_invoice` checks only the HTTP status, not the BTCPay payment result body (`Complete`/`Pending`/`Failed`). Verify the response shape before implementing.
- **G8 (Info)** — `maxFeePercent` hardcoded `1.0` for the Lightning forward; higher-fee routes fail. Consider making it configurable.
- **G9 (Info)** — orphan `paid AND NOT forwarded` invoices linger after the retry cap with no alerting; add visibility/admin surfacing.
- **G10 (Info)** — the platform node needs outbound liquidity ≥ `consultation_fee`; liquidity failures won't self-heal via retry.

**Prerequisite gap (separate from retry):**
- No endpoint writes `users.lightning_contact` / `onchain_address` / `consultation_fee_sats` — lawyers can't set payout details via the app (manual DB updates only). A lawyer payout-settings endpoint + UI is needed for any self-serve flow.

**Immediate next actions for this branch:**
1. Run `tests/lightning_forward_retry_e2e.rs` against a Postgres and confirm green.
2. Decide on G2 (`meeting_link` on paid) — small, high-value follow-up.
3. Commit and open a PR from `feat/lightning-forward-retry`.
