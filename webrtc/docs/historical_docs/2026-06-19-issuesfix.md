# MoreInLaw - Online — Issues Fixed (2026-06-19)

Full-session audit and fix log. Covers everything from initial repo audit through frontend auth fixes.

---

## 1. Rust Cargo.lock Corruption

**File**: `webrtc/src-rust/Cargo.lock`  
**Problem**: Duplicate `base64 v0.13.1` entries caused `cargo build`, `cargo check`, and `cargo run` to fail immediately.  
**Fix**: Deleted and regenerated the lockfile.

```bash
cd webrtc/src-rust
rm Cargo.lock
cargo generate-lockfile
```

---

## 2. Jest Version Mismatch

**File**: `webrtc/package.json`  
**Problem**: `jest@^25.0.0` was incompatible with `jest-environment-jsdom@^30.0.5` and `ts-jest@^29.1.2`, producing 9 unmet peer dependency warnings and breaking `npm test`.  
**Fix**: Updated Jest to `^29.7.0` and reinstalled dependencies.

```json
"jest": "^29.7.0"
```

---

## 3. Duplicate face-api.js Dependency

**File**: `webrtc/package.json`  
**Problem**: `face-api.js` was listed twice — `^0.20.0` and `^0.22.2`.  
**Fix**: Removed `^0.20.0`, kept `^0.22.2`.  
**Note**: The `0.22.2` package on npm ships without its own `package.json` (upstream defect), so `npm list` shows "invalid". The library works at runtime — all build files are present.

---

## 4. Paywall Cargo.toml Invalid Dev-Dependencies

**File**: `webrtc/src-rust/paywall/Cargo.toml`  
**Problem**: The `[dev-dependencies]` section contained an invalid npm command string and an unused `uuid` dependency — neither valid Rust syntax.  
**Fix**: Removed the entire `[dev-dependencies]` section.

---

## 5. Hardcoded Absolute Paths in .env

**File**: `webrtc/.env`  
**Problem**: `ORT_DYLIB_PATH` and `SCREENING_MODEL_DIR` were set to machine-specific absolute paths (`~/...`), breaking the app on any other machine.  
**Fix**: Cleared both values and added documentation comments. Both are non-fatal if unset — the screening workers disable gracefully.

```env
# If unset, screening workers start in disabled mode (non-fatal).
ORT_DYLIB_PATH=

# Defaults to models/gemma4-e2b-onnx-q4 relative to working directory if unset.
SCREENING_MODEL_DIR=
```

---

## 6. Hardcoded TLS Certificate Paths in Rust Backend

**File**: `webrtc/src-rust/src/main.rs` (~line 263)  
**Problem**: Cert paths were hardcoded to another developer's IP (`../192.168.1.144+2-key.pem`).  
**Fix**: Changed to the standard mkcert output name.

```rust
builder.set_private_key_file("localhost+2-key.pem", SslFiletype::PEM).unwrap();
builder.set_certificate_chain_file("localhost+2.pem").unwrap();
```

---

## 7. TLS Certificates Missing / .gitignore Cleanup

**Problem**: All `.pem` files had been deleted. The `.gitignore` had stale IP-specific entries.  
**Fix**:
1. Added generic mkcert patterns to `.gitignore`:
   ```
   *.pem
   *+*.pem
   *+*-key.pem
   ```
2. Regenerated certs in `webrtc/src-rust/` (needed by the Rust backend):
   ```bash
   cd webrtc/src-rust && mkcert localhost 127.0.0.1 ::1
   ```
3. Regenerated certs in `webrtc/` (needed by Vite, Yjs, and PeerJS):
   ```bash
   cd webrtc && mkcert localhost 127.0.0.1 ::1
   ```

---

## 8. Three Missing Source Files

**Problem**: Three files were imported by the build but never committed. Vite failed to resolve them on every page load, making the entire frontend blank.

### `src/components/Utils/SessionRecovery.ts`
Implements the Tier-5 media-recovery snapshot system. Exports:
- `RecoverySnapshot` — type describing device selections and preferences to restore after a reload
- `saveSnapshot` / `consumeSnapshot` — write/read snapshot from `sessionStorage`
- `clearReloadHistory` — called on clean Leave/End Call to reset the Tier-5 budget
- `canReload` / `getReloadHistory` — enforce a maximum of 3 reload attempts per session

### `src/components/Utils/MediaRecovery.ts`
Implements tiered `getUserMedia` acquisition. Exports:
- `acquireWithRecovery(opts)` — tries 5 tiers: exact constraints → relaxed video → audio-only → bare audio → page reload with snapshot
- `MediaUnrecoverableError` — thrown when all tiers fail; carries `lastError` and `attempted[]` for the UI

### `src/components/Video/RecoveryFallback.tsx`
MUI React component shown when `MediaUnrecoverableError` is thrown. Displays the error, detected devices, and three escape hatches: **Retry**, **Continue with audio only**, **Continue without media**.

---

## 9. VITE_* URLs Pointing to Wrong Machine

**File**: `webrtc/.env`  
**Problem**: All `VITE_*` environment variables pointed to `192.168.1.144` (another developer's IP). The frontend tried to reach a server that wasn't there.  
**Fix**: Changed all five URLs to `localhost`.

```env
VITE_API_URL=https://localhost:6969
VITE_WS_URL_PRESENCE=https://localhost:6969
VITE_WS_URL_QUILL=https://localhost:1234
VITE_WS_URL_PEER=https://localhost:9000/peerjs
VITE_PAYWALL_SERVER_URL=http://localhost:8084
```

---

## 10. Paywall Server SSL Protocol Error

**File**: `webrtc/.env`  
**Problem**: `VITE_PAYWALL_SERVER_URL` was set to `https://localhost:8084` but the paywall server (`webrtc/src-rust/paywall/src/main.rs`) binds to plain HTTP — no TLS. The browser received `ERR_SSL_PROTOCOL_ERROR`.  
**Fix**: Changed to `http://localhost:8084`. Localhost HTTP is a "potentially trustworthy origin" per the Secure Contexts spec, so there is no mixed-content block from the HTTPS frontend.

---

## 11. Unauthenticated Fetch Calls to the Rust Backend

**Problem**: The Rust backend uses `check_auth_bearer()` — it requires an `Authorization: Bearer <token>` header and returns `401` plain text if absent. There is **no cookie fallback**. Six locations in the frontend used raw `fetch()` with `credentials: 'include'` (cookies only), bypassing the axios interceptors in `apiClient.ts` that auto-attach the Bearer token.

### Files Fixed

**`src/components/Client/Calendar/LightningPaymentModal.tsx`**
- `/db_api/user` (fetch user ID on modal open) → `api.get('/db_api/user')`
- `/add_booked_slot` (book slot after payment) → `api.post('/add_booked_slot', …)`
- Removed now-unused `API_URL` import

**`src/components/Admin/Calendar/LawyerCalendar.tsx`**
- `/lawyer_unavailable_slots` (load availability on mount) → `api.get<BookingResponse[]>('/lawyer_unavailable_slots')`
- `/add_unavailable_slot` (block a time slot) → `api.post('/add_unavailable_slot', …)`
- Swapped `API_URL` import for `api` from `apiClient`

**`src/components/Chat/AiChat.tsx`**
- Hardcoded `http://localhost:6969/ai_chat` fetch (broke on non-localhost, sent no auth) → `api.post('/ai_chat', …)`

**`src/components/Utils/RoomUtils.ts`**
- Keepalive `fetch` fallback for `leaveRoomBeacon` — `sendBeacon` cannot carry custom headers (browser limitation). The fallback fetch now manually reads the Bearer token from the Zustand store and attaches it:
  ```typescript
  "Authorization": `Bearer ${useTokenState.getState().accessToken ?? ""}`,
  ```

**`src/components/ProfileSettings/components/ProBonoCodeManager.tsx`**
- Hardcoded `const PAYWALL_SERVER_URL = "http://localhost:8084"` replaced with:
  ```typescript
  import { PAYWALL_SERVER_URL } from "../../../config/api";
  ```

---

## 12. BTCPay API Key — Missing Permissions

**Problem**: The paywall server makes seven distinct BTCPay Greenfield API calls. The API key did not cover all of them.

### Required Permission Set

| Operation | BTCPay endpoint | Required permission |
|---|---|---|
| Generate LN invoice (client pays in) | `POST .../lightning/BTC/invoices` | `btcpay.store.cancreatelightninginvoice` |
| Poll LN invoice status | `GET .../lightning/BTC/invoices/{hash}` | `btcpay.store.canviewlightninginvoice` |
| **Forward payment to lawyer LN wallet** | `POST .../lightning/BTC/pay` | **`btcpay.store.canuselightningnode`** |
| Create on-chain invoice | `POST .../invoices` | `btcpay.store.cancreateinvoice` |
| Check on-chain invoice | `GET .../invoices/{id}` | `btcpay.store.canviewinvoices` |
| Get payment methods | `GET .../invoices/{id}/payment-methods` | `btcpay.store.canviewinvoices` |
| **Send on-chain to lawyer wallet** | `POST .../wallet/transactions` | **`btcpay.store.canmodifystoresettings`** |

**Key distinction**: `btcpay.store.cancreatelightninginvoice` covers generating invoices (others pay *you*). Forwarding funds outbound to the lawyer's wallet requires `btcpay.store.canuselightningnode` — a superset that also covers paying BOLT11 invoices.

### Minimum correct permission set for the API key
1. `btcpay.store.canuselightningnode`
2. `btcpay.store.cancreateinvoice`
3. `btcpay.store.canviewinvoices`
4. `btcpay.store.canmodifystoresettings`

**Fix**: Updated `BTCPAY_API_KEY` in `webrtc/.env` with a key that includes the above permissions.

---

## Summary Table

| # | Area | File(s) | Severity |
|---|------|---------|----------|
| 1 | Cargo.lock corruption | `webrtc/src-rust/Cargo.lock` | Critical |
| 2 | Jest version mismatch | `webrtc/package.json` | Critical |
| 3 | Duplicate face-api.js | `webrtc/package.json` | High |
| 4 | Invalid paywall Cargo.toml | `webrtc/src-rust/paywall/Cargo.toml` | High |
| 5 | Hardcoded .env paths | `webrtc/.env` | Medium |
| 6 | Hardcoded TLS cert paths | `webrtc/src-rust/src/main.rs` | Medium |
| 7 | Missing TLS certs + .gitignore | `webrtc/.gitignore`, `webrtc/`, `webrtc/src-rust/` | Medium |
| 8 | Three missing source files | `Utils/SessionRecovery.ts`, `Utils/MediaRecovery.ts`, `Video/RecoveryFallback.tsx` | Critical |
| 9 | Wrong VITE_* URLs (wrong IP) | `webrtc/.env` | Critical |
| 10 | Paywall server SSL error | `webrtc/.env` | High |
| 11 | Unauthenticated fetch calls (6 sites) | `LightningPaymentModal`, `LawyerCalendar`, `AiChat`, `RoomUtils`, `ProBonoCodeManager` | High |
| 12 | BTCPay API key missing permissions | `webrtc/.env` + BTCPay dashboard | High |

---

---

## 13. BTCPay Lightning Node Not Configured (Regtest)

**Location**: BTCPay Server instance at `192.168.1.158`  
**Problem**: The Lightning Network connection for the store (`<store-id>`) is not set up. When the paywall tries to generate a Lightning invoice (`POST .../lightning/BTC/invoices`), BTCPay relays the failure:

```json
{
  "code": "lightning-node-unavailable",
  "message": "The lightning node is unavailable (UnauthorizedAccessException: expected 1 macaroon, got 0)"
}
```

HTTP 503, wrapped as HTTP 400 in the browser: *"Failed to generate invoice: BTCPay Lightning invoice error 400 Bad Request: {"code":"generic-error","message":"The HTTP status code of the response was not expected (500)."}"*

**Root cause**: The store's Lightning connection string in BTCPay is either missing or has an empty macaroon field. This is a BTCPay configuration issue, not a repo bug.

### Fix (on the regtest BTCPay host at `192.168.1.158`)

**Option 1 — Use the internal Lightning node (simplest for regtest):**

1. BTCPay UI → **Store → Lightning → BTC → Change connection**
2. Select **"Use the internal Lightning node of this BTCPay Server"** (not a custom connection string)
3. Save — BTCPay validates the connection and auto-wires the internal LND's macaroon path

**Option 2 — Restart the Lightning stack (if volume was reset):**

```bash
# On the docker host where btcpayserver-docker runs
docker ps --format '{{.Names}}' | grep -Ei 'lnd|clightning|btcpay'
docker restart <lnd_container>             # Regenerates macaroon
docker restart <btcpayserver_container>    # Re-reads the connection
```

### Verification

Once the store's Lightning is configured, this curl should return HTTP 200 with node info:

```bash
source <(grep -E '^(BTCPAY_URL|BTCPAY_API_KEY|BTCPAY_STORE_ID)=' \
  /path/to/teammate-d_DEV/MIL-Online/webrtc/.env)
curl -s -H "Authorization: token $BTCPAY_API_KEY" \
  "$BTCPAY_URL/api/v1/stores/$BTCPAY_STORE_ID/lightning/BTC/info"
# Expected: {"publicKey": "...", "blockHeight": 123, ...}
```

### End-to-End Test

Once the node is reachable:

1. **Booking modal**: Client → lawyer → slot → Lightning modal → **invoice QR renders** (no error card)
2. **Client pays**: On regtest, pay the BOLT11 with a Lightning wallet (e.g., lnd CLI)
3. **Slot booked**: Modal closes, calendar updates
4. **Paywall log**: Confirms payment forwarded to `regtest@<lnd1 host>` (the lawyer's wallet)

### Caveat on outbound liquidity

The node must have sufficient **outbound channel capacity** to forward the payment to the lawyer's wallet. After minting the invoice and confirming the client payment:

- If the paywall logs show the forward failing, check:
  1. Open channels exist on the regtest LND
  2. Channel has spendable balance (sufficient payment size + fee)
  3. Lawyer's LNURL endpoint is reachable at `https://192.168.1.158/.well-known/lnurlp/regtest`

This is infrastructure setup outside the repo scope.

---

## Deferred

- **Issue #9 (problems.md)**: `kill-ports` script uses `fuser` (Linux/macOS only). Replace with `kill-port` npm package for Windows support. Deferred at user's request.
- **ONNX screening model**: `models/gemma4-e2b-onnx-q4` directory is not in the repo. Workers disable gracefully when absent — obtain separately when AI screening is needed.
- **Step 4 (optional paywall hardening)**: Detect BTCPay's `lightning-node-unavailable` or `generic-error` responses and map them to clearer operator messages (e.g., "BTCPay's Lightning node is not configured"). Add a one-shot `/info` health check at paywall startup to surface this at boot. Deferred pending user request.
