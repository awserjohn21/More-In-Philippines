# Auto Drafter — Payment System Onboarding

> **Update:** BTCPay has since fully replaced the LDK-based flow described as a future goal in this document — see `webrtc/src-rust/paywall/src/handlers/btcpay_onchain.rs` and the `btcpay_onchain_payments` table for the current implementation. LDK Node and Alby Hub are gone from the codebase (no `ldk_onchain.rs`/`alby.rs` exist), and the paywall service now lives at `webrtc/src-rust/paywall/` (a Cargo workspace member), not the standalone `webrtc/paywall-server/` described below (that directory no longer exists). Everything past this point describes the pre-migration state and the (completed) mandate to bridge BTCPay in — read it as history, not as the current architecture.

> **Who this is for:** Two engineers joining to bridge the BTCPay Server to the Auto Drafter web app.
> After reading this document you will know exactly where payments live in the codebase, how money moves from a client to a lawyer, and which files you own.

---

## 1. What Auto Drafter Does (Business Logic First)

Auto Drafter is a legal-tech web app that connects **clients** (people who need legal help) with **lawyers**. The entire commercial relationship is concentrated on one page:

```
https://<host>/lawyers/:lawyerId/bookings
```

From this page a client can do three things, all of which are your concern:

| Action | What it means | Payment involved |
|---|---|---|
| **Book an appointment** | Reserve a time slot on the lawyer's calendar | Yes — On-chain (Sparrow Wallet) |
| **Apply for Pro Bono** | Request free legal services by uploading proof-of-indigency documents | No payment — document screening flow |
| **Hire this Lawyer** | Pay a retainer/consultation fee via Bitcoin | Yes — Bitcoin on-chain |

After a payment is confirmed, the system automatically:
1. Creates a booking record in the database.
2. Forwards the lawyer's share (total minus 10% platform fee) to the lawyer's wallet.
3. Sends the lawyer an encrypted Nostr DM (NIP-04) with the booking details or transaction ID.

---

## 2. Outdated Architecture Overview (Post-Aga development)

```
┌─────────────────────────────────────────────────────────────────┐
│  BROWSER (React + Vite)          https://<host>:5173            │
│                                                                  │
│  /lawyers/:id/bookings  ◄── calendar.tsx (entry point)          │
│       │                                                          │
│       ├── LightningPaymentModal.tsx   (BOLT11 / Alby Hub)       │
│       ├── OnchainPaymentModal.tsx     (Bitcoin / LDK Node)  ◄── │─── YOUR BRIDGE TARGET
│       └── Pro Bono Dialog            (document upload / S3)     │
└───────────────────┬─────────────────────────────────────────────┘
                    │ HTTPS
          ┌─────────┴──────────┐
          │                    │
┌─────────▼──────────┐  ┌──────▼────────────────────────────────┐
│  Main Actix Backend │  │  Paywall Server (Actix)               │
│  :6969              │  │  :8084                                │
│                     │  │                                       │
│  • Auth             │  │  handlers/invoice.rs   (Lightning)    │
│  • Bookings DB      │  │  handlers/ldk_onchain.rs (On-chain)   │
│  • Pro Bono DB      │  │  handlers/probono.rs   (Pro Bono)     │
│  • User profiles    │  │  services/forwarder.rs (Background)   │
│  • S3 uploads       │  │  services/alby.rs      (Alby client)  │
└─────────────────────┘  └──────────────┬──────────────────────-─┘
                                         │
                          ┌──────────────┴──────────────────┐
                          │                                 │
                 ┌────────▼────────┐             ┌──────────▼──────────┐
                 │  Alby Hub        │             │  LDK Node            │
                 │  (Lightning)     │             │  (Bitcoin on-chain)  │
                 └─────────────────┘             └─────────────────────┘
                                                          │
                                                 ┌────────▼───────┐
                                                 │  BTCPay Server (expanded by Ivan & CJ) │ ◄── YOU BUILD THIS BRIDGE
                                                 └────────────────┘
```

**Note:** This architecture is now outdated due to new implementation of BTCPay Server setup on Mini PC 1 & 2. Server architecture is under review on separate GitHub repository.   <br>

**Your mandate:** The on-chain flow currently uses LDK Node directly. You are replacing or extending that layer to route through **BTCPay Server** — so payment detection, webhook confirmation, and fund forwarding all run through BTCPay instead of LDK.

---

## 3. The Bookings Page — Entry Point for All Payments

**File:** `webrtc/src/components/Client/Calendar/calendar.tsx`

This is the single file that orchestrates the full client-side payment experience. You do not need to rewrite it — you need to understand what it hands off to the payment modals.

### What it does before handing off to a modal

```
Client selects a time slot
        ↓
handleBookAppointment() is called
        ↓
setShowPaymentModal(true)  →  LightningPaymentModal opens
```

```
Client clicks "Hire this Lawyer"
        ↓
requireClient(() => setShowOnchainModal(true))
        ↓
OnchainPaymentModal opens
```

### What happens after payment succeeds

Both modals accept an `onPaymentSuccess` callback. When payment is confirmed, `calendar.tsx` runs this callback to:

1. Read the client's nsec from `localStorage("accountInfo")`.
2. Send a NIP-04 encrypted Nostr DM to the lawyer's npub with booking details or the transaction ID.

You do not touch this callback. It fires automatically once your payment confirmation is working.

### Key props passed into the modals

```tsx
// Lightning
<LightningPaymentModal
  isOpen={showPaymentModal}
  lawyerId={lawyerId}          // integer, identifies which lawyer
  selectedDate={selectedDate}  // Date
  selectedTimeSlot={selectedTimeSlot}
  onPaymentSuccess={async () => { /* sends Nostr DM */ }}
/>

// On-chain (Bitcoin)
<OnchainPaymentModal
  isOpen={showOnchainModal}
  lawyerId={lawyerId}
  lawyerNpub={lawyerNpub}
  onPaymentSuccess={async (paymentData?: OnchainPaymentSuccessData) => {
    // paymentData.forward_txid = forwarding TXID to lawyer
    // paymentData.amount_sats  = total received
    /* sends Nostr DM */
  }}
/>
```

---

## 4. Payment Path 1 — Lightning (Alby Hub)

> **Status: Fully implemented. You do not own this path.**

**Frontend file:** `webrtc/src/components/Client/Calendar/LightningPaymentModal.tsx`
**Backend file:** `webrtc/src-rust/paywall/src/handlers/invoice.rs`

### Flow

```
1. POST /generate-invoice?lawyer_id=X
   → Fetch lawyer's consultation_fee_sats from DB
   → Call Alby Hub → create BOLT11 invoice
   → Store in invoices table
   → Return QR code + invoice string

2. Client pays via Lightning wallet

3. GET /check-payment?invoice_id=X  (polls every 3 seconds)
   → Query Alby Hub for payment status
   → When paid = true:
       → Background task forwards lawyer's share via Alby
       → Return success

4. onPaymentSuccess fires → Nostr DM sent to lawyer
```

### Key interface

```ts
interface InvoiceResponse {
  id: number;
  invoice: string;             // BOLT11 invoice string
  qr_svg: string;              // QR code for the invoice
  consultation_fee_sats: number;
  platform_fee_sats: number;   // 10% kept by platform
  amount_forwarded_to_lawyer_sats: number;
  total_amount_sats: number;
}
```

---

## 5. Payment Path 2 — Bitcoin On-Chain (Your Primary Focus)

> **Status: Partially implemented via LDK Node. Your job is to bridge BTCPay Server here.**

**Frontend file:** `webrtc/src/components/Client/Calendar/OnchainPaymentModal.tsx`
**Backend file:** `webrtc/src-rust/paywall/src/handlers/ldk_onchain.rs`
**Background task:** `webrtc/src-rust/paywall/src/services/forwarder.rs`

### Current flow (LDK Node)

```
1. POST /generate-onchain-payment   { lawyer_id }
   → LDK Node creates a Bitcoin address
   → Store in ldk_onchain_payments table (24h expiry)
   → Return: { address, qr_svg, expires_at }

2. Client sends Bitcoin to that address

3. GET /check-onchain-payment?payment_id=X  (polls every 15 seconds)
   → Query LDK Node for transactions to this address
   → When txid detected:
       → Calculate: platform_fee = received × 10%
       → Calculate: lawyer_amount = received − platform_fee
       → Update DB: txid, confirmations, amounts
       → Return 'confirming' status
   → When confirmations ≥ 3:
       → Mark paid = true

4. Background forwarder (every 30s):
   → Find: paid = true AND forwarded = false AND confirmations ≥ 3
   → Call LDK Node: send(lawyer_address, lawyer_amount)
   → On success: store forward_txid, set forwarded = true
   → On failure: increment forward_attempts (max 5)

5. onPaymentSuccess fires → Nostr DM sent to lawyer
```

### What you are replacing / adding

You are bridging BTCPay Server into step 1 (address generation) and step 3 (payment detection). The forwarder in step 4 may remain LDK-based or also route through BTCPay — that is your design decision. The frontend poll endpoints and response shapes **must stay the same** so the UI does not break.

### API contracts you must honour (do not change these shapes)

```ts
// POST /generate-onchain-payment
// Request body
{ lawyer_id: number }

// Response — your BTCPay bridge must return this exact shape
interface OnchainPaymentResponse {
  id: number;           // your internal payment record ID
  address: string;      // Bitcoin address for the client to send to
  qr_svg: string;       // QR code SVG string
  platform_fee_percentage: number;  // e.g. 10
  expires_at: string;   // ISO timestamp (24h from now)
}
```

```ts
// GET /check-onchain-payment?payment_id=X
// Response — your BTCPay bridge must return this exact shape
interface PaymentStatusResponse {
  payment_id: number;
  address: string;
  amount_received_sats: number | null;
  platform_fee_sats: number | null;
  lawyer_amount_sats: number | null;
  paid: boolean;                    // true when BTCPay marks "Settled"
  confirmations: number | null;
  txid: string | null;
  forward_txid: string | null;      // TXID of forwarding tx to lawyer
  status: 'waiting' | 'confirming' | 'paid' | 'expired' | 'forwarded';
  expires_at: string;
  expired: boolean;
  forward_error?: string | null;
}
```

### Database table (already exists, do not rename columns)

```sql
ldk_onchain_payments (
  id                  INTEGER PRIMARY KEY,
  lawyer_id           INTEGER,
  address             TEXT UNIQUE,
  txid                TEXT,
  confirmations       INTEGER,
  amount_received_sats BIGINT,
  platform_fee_sats   BIGINT,
  lawyer_amount_sats  BIGINT,
  paid                BOOLEAN,
  forwarded           BOOLEAN,
  forward_txid        TEXT,
  forward_error       TEXT,
  forward_attempts    INTEGER DEFAULT 0,
  created_at          TIMESTAMP,
  paid_at             TIMESTAMP,
  forwarded_at        TIMESTAMP,
  expires_at          TIMESTAMP
)
```

---

## 6. Payment Path 3 — Pro Bono (Free Legal Services)

> **Status: Fully implemented. You do not own this path.**

Pro bono is not a payment — it is a bypass of the payment step for clients who cannot afford legal services. Understanding it is useful context; you do not need to touch it.

### Two sub-flows

**Sub-flow A — Document screening (client-initiated):**
```
Client uploads 2 PDFs (proof of indigency) from the bookings page dialog
    → POST /api/pro_bono_upload  (get S3 presigned URL per file)
    → PUT to S3 presigned URL   (upload file directly)
    → POST /db_api/pro_bono_store  (save record)
Lawyer reviews at /lawyer/screening → Approve or Reject
```

**Sub-flow B — Monthly code (lawyer-issued):**
```
Lawyer generates a code valid for one calendar month
Client enters code in LightningPaymentModal instead of paying
    → POST /validate-monthly-probono-code  (checks: valid format, right lawyer,
                                            not used, current month, user hasn't
                                            used pro bono this month)
    → POST /add_booked_slot  (create booking record)
    → POST /use-monthly-probono-code  (marks code used, enforces 1-per-month)
Booking confirmed → Nostr DM sent
```

**Key rule:** One pro bono booking per user per calendar month. Enforced by a unique database constraint on `(user_id, booking_month, booking_year)`.

---

## 7. File Map — Everything You Need

```
webrtc/
│
├── src/components/Client/Calendar/
│   ├── calendar.tsx                ← Entry point. Read this first.
│   ├── LightningPaymentModal.tsx   ← Lightning flow. Reference only.
│   └── OnchainPaymentModal.tsx     ← On-chain flow. You work with this.
│
├── paywall-server/src/
│   ├── main.rs                     ← Route registration
│   ├── handlers/
│   │   ├── invoice.rs              ← Lightning endpoints. Reference only.
│   │   ├── ldk_onchain.rs          ← On-chain endpoints. You extend this.
│   │   └── probono.rs              ← Pro bono endpoints. Reference only.
│   ├── services/
│   │   ├── ldk_onchain.rs          ← LDK integration. You replace this.
│   │   ├── forwarder.rs            ← Background forwarder. You may extend this.
│   │   └── alby.rs                 ← Alby client. Reference for API pattern.
│   ├── models.rs                   ← All request/response structs
│   ├── database.rs                 ← DB connection pool
│   └── config.rs                   ← Environment config (add BTCPay vars here)
│
└── src-rust/src/components/
    └── api/affidavit_screening.rs  ← Lawyer onboarding. Not payment-related.
```

---

## 8. Environment Variables

### Frontend (`webrtc/.env`)
```env
VITE_API_URL=https://<host>:6969
VITE_PAYWALL_SERVER_URL=https://<host>:8084
```

The frontend calls `VITE_PAYWALL_SERVER_URL` for all payment endpoints. You do not change the frontend env for your BTCPay integration — the paywall server absorbs BTCPay internally.

### Paywall Server — add these for BTCPay
```env
# Existing
DATABASE_URL=postgres://...
PLATFORM_FEE_PERCENTAGE=10
LDK_NODE_URL=http://127.0.0.1:3002

# Add for BTCPay
BTCPAY_SERVER_URL=https://<btcpay-host>
BTCPAY_API_KEY=<your-api-key>
BTCPAY_STORE_ID=<your-store-id>
BTCPAY_WEBHOOK_SECRET=<webhook-secret>
```

---

## 9. What is Already Done vs What You Build

| | Status | Owner |
|---|---|---|
| Lightning invoice + polling (Alby Hub) | ✅ Done | Existing |
| Pro bono code generation + validation | ✅ Done | Existing |
| Pro bono document upload (S3) | ✅ Done | Existing |
| On-chain address generation (LDK Node) | ✅ Done | Existing |
| On-chain payment detection (LDK Node) | ✅ Done | Existing |
| Payment forwarding to lawyer (LDK Node) | ✅ Done | Existing |
| Nostr DM after payment | ✅ Done | Existing |
| UI payment modals | ✅ Done | Existing |
| **BTCPay Server address generation** | ❌ Missing | **You** |
| **BTCPay Server payment webhook** | ❌ Missing | **You** |
| **BTCPay Server payment detection** | ❌ Missing | **You** |
| **Forwarding via BTCPay (if applicable)** | ❌ Missing | **You** |

Your integration is entirely server-side inside `paywall-server/`. The frontend does not know or care whether payment detection comes from LDK or BTCPay — it only calls the two endpoints above and reads the response shapes defined in Section 5.

---

## 10. Where to Start

1. **Read** `webrtc/src-rust/paywall/src/handlers/ldk_onchain.rs` in full — this is the file you extend.
2. **Read** `webrtc/src-rust/paywall/src/services/ldk_onchain.rs` — this is the LDK service layer you replace with a BTCPay client.
3. **Read** `webrtc/src-rust/paywall/src/services/alby.rs` — use this as the pattern for writing a BTCPay API client in Rust.
4. **Check** `webrtc/src-rust/paywall/src/config.rs` and `models.rs` — add your BTCPay config vars and any new request/response structs here.
5. **Do not touch** the handler function signatures, route paths, or response shapes listed in Section 5. The frontend is wired to these exactly.

When your BTCPay Server is reachable and your bridge is returning the correct response shapes, the payment UI on the bookings page will work without any frontend changes.
