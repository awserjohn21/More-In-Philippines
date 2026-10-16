# Verify reordered non-custodial split-payment flow (persistence, refunds, idempotent booking)

> **⚠️ SUPERSEDED:** This test plan targets the `split_payment.rs`/`split_payment_sessions` flow, which was never implemented and is cancelled (see `SHARED_DB_CATCHUP.md`). Do not use this as a current test plan — see `PAYMENT_TESTING_PROGRESSIVE.md` for current payment test coverage instead.

## 💡 Story

We need to confirm end-to-end that a client can no longer lose money or a booking during a Lightning consultation payment, so that clients and attorneys can trust the booking flow. Previously the lawyer was paid first (irreversibly) and a page reload could leave the lawyer paid with no booking and no refund. The fix pays the refundable platform fee first, the lawyer last, persists the payment across reloads, and auto-refunds the fee if the client backs out — this ticket verifies that behaviour on the real stack.

## 🛠️ Acceptance Criteria

- [ ] **Happy path:** Pay the platform fee, then the attorney → exactly **one** row in `lawyer_time_slots` for the session; the join link appears after the attorney confirms.
- [ ] **Reload mid-flow:** Pay the platform fee, then hard-reload (Ctrl+R) → the modal reopens on the **attorney** step and resumes polling; paying the attorney creates exactly one booking (no duplicate).
- [ ] **Reload after both legs paid:** Reload before the booking is visible → the booking is created idempotently on resume (still one row).
- [ ] **Cancel before attorney:** After paying the fee, click **Cancel & refund fee** → a BTCPay refund/pull-payment claim link is shown, the fee is claimable in Thunderhub, and **no** booking row is created.
- [ ] **Abandon (close tab) after fee:** Close the tab after paying the fee → within ~60s the background reaper mints a refund link (`split_payment_sessions.refund_url` is populated) and it surfaces on the next load.
- [ ] **Cancel after attorney paid:** Attempt to cancel once the attorney leg is paid/acked → request is rejected (`ATTORNEY_ALREADY_PAID`) with a clear message and the booking stands.
- [ ] Pro-bono and on-chain bookings (which pass `payment_session_id = null`) still book normally and are unaffected by the new unique index.

## 📜 Notes

- **Reorder rule:** platform fee (custodial, refundable) is paid first; attorney (non-custodial, direct-to-lawyer, irreversible) is the final step. Cancellation is only possible before the attorney leg.
- **Completion for non-LUD-21 wallets:** wallets without a LUD-21 `verify` URL rely on the client pressing "I've Paid the Attorney" (`POST /ack-attorney-paid`); LUD-21 wallets auto-verify via polling. Test at least one of each if possible.
- **Refund mechanism:** BTCPay **pull-payment** (`create_refund` in `services/btcpay.rs`) — requires the platform BTCPay store to have pull-payments enabled and Lightning liquidity for the payout. The `payoutMethods` id (`BTC-LightningNetwork`) is BTCPay-version dependent; if refund creation fails, check the BTCPay version's payout method id.
- **Idempotency:** backed by the partial unique index `uq_lawyer_time_slots_payment_session` + `ON CONFLICT ... DO NOTHING` in `add_booked_slot`. Migration `003_split_payment_atomicity.sql` has been applied to the dev DB (192.168.1.74).
- **Setup:** run backend (`cargo run` in `src-rust`), paywall (`cargo run` in `src-rust/paywall`), `npm run dev`, and BTCPay/Thunderhub on regtest. Watch `split_payment_sessions` and `lawyer_time_slots` in psql while testing.
- **Blocker — CI offline queries:** `TBD` — `cargo sqlx prepare` cannot run on the current dev machine (rustc 1.92.0 fails a fresh compile of old crypto crates; 1.87.0 is too old for the AWS crates). The changed `add_booked_slot` query is validated online against the live DB, but the `.sqlx` cache must be regenerated in the Docker/CI toolchain before the offline (`SQLX_OFFLINE=true`) backend build will pass.

## 📚 Resources

- Plan: `~/.claude/plans/ok-we-have-identified-splendid-clover.md`
- Migration: `webrtc/db/migrations/archive/003_split_payment_atomicity.sql`
- Frontend: `webrtc/src/components/Client/Calendar/LightningPaymentModal.tsx`, `calendar.tsx`
- Paywall: `webrtc/src-rust/paywall/src/handlers/split_payment.rs`, `services/btcpay.rs`, `services/forwarder.rs`
- Backend booking: `webrtc/src-rust/src/components/database/database_query.rs` (`add_booked_slot`)
