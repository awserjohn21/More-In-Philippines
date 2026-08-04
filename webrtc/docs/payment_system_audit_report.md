# Payment System PR Audit & CI Root Cause Report

**Target Branch:** `teammate-a-dev` → `main`  
**Date:** August 3, 2026  
**Status:** Verified Analysis & Root Cause Diagnosis (Read-Only)

---

## Executive Summary

A comprehensive, code-level re-verification was conducted on `teammate-a-dev`. 

1. **The Root Cause of CI Failure:** The primary reason both CI pipelines (`code-quality` and `integration-tests`) fail is a single **stale `sqlx` offline query cache entry** (`.sqlx/query-364d3e089dcf...json`). The PR modified the `SELECT` list in `database_query.rs:37` (`get_users_table`) but did not update its corresponding offline cache entry. Under `SQLX_OFFLINE=true`, `cargo check` / `cargo build` fails at compile time across the entire workspace.
2. **Refined Codebase Audit:** Independent code verification corrected previous assumptions regarding component lifecycle, background services, and design trade-offs. `OnchainPaymentModal.tsx` is live and powers the "Hire this Lawyer" flow in parallel with `PaymentModal.tsx` (code duplication/drift), while background forwarder tasks are actively spawned in `main.rs`.

---

## 1. The Primary CI Blocker (Mechanical Root Cause)

### Failure Mechanism
In `webrtc/src-rust/src/components/database/database_query.rs` (line 37), this PR updated `get_users_table` to include new fields:
```rust
sqlx::query_as!(
    UserInfo,
    "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url, lightning_contact, consultation_fee_sats, onchain_address FROM users"
)
```

However, `.sqlx/query-364d3e089dcf341673dad61afd312acd99b655c17636ae4720318066b1918b7e.json` in `.sqlx/` still contains the pre-PR query string:
```json
{
  "query": "SELECT id, npub, is_lawyer, approval_status, is_super_admin, rejection_feedback, profile_pic_url FROM users"
}
```

Because `sqlx` hashes the exact SQL query string to locate its cached metadata, `sqlx::query_as!` cannot find a matching hash when compiled offline (`SQLX_OFFLINE=true`).

### Why This Blocks CI
* `webrtc/src-rust` and `webrtc/src-rust/paywall` form a single Cargo workspace (`Cargo.toml`: `members = [".", "paywall"]`).
* **CI Job 1 (`code-quality`):** Runs `cargo test` with `SQLX_OFFLINE: "true"` at the workspace root. Compilation fails immediately.
* **CI Job 2 (`integration-tests`):** Builds `Dockerfile.backend`, which sets `ENV SQLX_OFFLINE=true` and runs `cargo build --release`. The Docker image build fails during compilation before Newman/Postman tests ever execute.

### Resolution Step
Run `cargo sqlx prepare` from `webrtc/src-rust` against a updated dev database and commit the regenerated `.sqlx/` JSON entry.

---

## 2. Re-Verified Technical Findings

| # | Feature / Area | Status | Verified Findings & Context |
|---|---|---|---|
| **1** | **`OnchainPaymentModal.tsx` & "Hire Lawyer" Flow** | **Live Dual Paths** | `OnchainPaymentModal.tsx` is **not dead code**. `calendar.tsx:905` renders it via `"Hire this Lawyer"`. Two parallel checkout flows currently exist in `calendar.tsx`: `OnchainPaymentModal.tsx` ("Hire Lawyer") and `PaymentModal.tsx` ("Book Appointment"). The issue is architectural drift between the two modals. |
| **2** | **Background Payment Forwarders** | **Active Services** | `onchain_payment_forwarder` and `lightning_payment_forwarder` are both actively spawned in `main.rs` (lines 76-94) and poll every 60s. The issue is not a missing forwarder, but the max-attempt cap (5 retries) lacking operator notification. |
| **3** | **`PaymentReturnView` Timeout Trade-off** | **Intentional Design** | Setting `completedRef.current = true` before `add_booked_slot` completes is an intentional fallback (using `Promise.race` with an 8s timeout) to prevent blocking the user from reaching the success UI if the backend POST hangs. |
| **4** | **Late On-Chain Payment Lockout** | **Verified Bug** | In `forwarder.rs:47`, `expires_at > CURRENT_TIMESTAMP` excludes payments confirmed after the 24-hour expiration window. Funds remain in the platform BTCPay wallet without forwarding. |
| **5** | **30s Rate Limit (`429`) UX** | **Verified Bug** | `/generate-invoice` returns HTTP 429 with `wait_seconds`. `LightningPaymentModal.tsx` forwards this as a generic error string rather than rendering a countdown timer. |
| **6** | **Popup-Blocker Disconnect** | **Verified Bug** | `PaymentModal.tsx:352` calls `window.open(data.checkout_url, "_blank")` without validating pop-up blocking. If blocked, the modal enters `onchain-wait` without rendering a manual fallback link or QR code. |
| **7** | **`notifyLawyer` DM Failure Handling** | **Verified Bug** | NIP-07 signers return `false`, and unauthenticated guest bookings receive `401 Unauthorized` from `/api/chat/send`. Errors are logged to console without retry or user-facing notification. |
| **8** | **Fixed 500ms Delay & Dust Limits** | **Verified Bug** | `create_onchain_invoice` uses a fixed 500ms sleep before querying BTCPay for an address (lacks retry backoff). `send_onchain` enforces a hard limit of `amount_sats > 546` with no dust fallback. |

---

## 3. Prioritized Resolution Roadmap

```mermaid
flowchart TD
    A[1. Regenerate .sqlx/ Cache] --> B[Unblock CI Build]
    B --> C[2. Reconcile Onchain Checkout Modals]
    C --> D[3. Add Popup Blocker Fallback Link]
    D --> E[4. Fix Forwarder Expiration Query]
    E --> F[5. Surface 429 Rate Limit Countdown]
```

### Action Items for PR Approval

1. **Unblock CI (Highest Priority)**
   * Apply migration `015_invoices_verify_url.sql` to a live database.
   * Run `cargo sqlx prepare` from `webrtc/src-rust` (workspace root) to regenerate `.sqlx/query-364d3e089dcf...json`.
   * Commit the updated `.sqlx/` directory.

2. **Unify Checkout Modals**
   * Reconcile `OnchainPaymentModal.tsx` and `PaymentModal.tsx` in `calendar.tsx` so both "Hire Lawyer" and "Book Appointment" share the new return URL, LUD-21, and in-modal QR features.

3. **Add Popup Blocker Fallback**
   * In `PaymentModal.tsx` (`onchain-wait` step), render `data.checkout_url` as an explicit clickable button/link alongside the automated `window.open` trigger.

4. **Fix Late-Confirmed Payment Forwarding**
   * In `forwarder.rs`, adjust the SQL WHERE clause to forward any payment where `paid = TRUE` and `forwarded = FALSE`, regardless of `expires_at`.

5. **Enhance Rate Limit & Notification UX**
   * Parse `wait_seconds` from 429 responses in `LightningPaymentModal.tsx` to render a user-friendly countdown timer.
