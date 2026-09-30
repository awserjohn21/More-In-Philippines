/**
 * PAYMENT_GATE — hides the paid booking routes while the payment layer is being worked on.
 * `grep -rn PAYMENT_GATE` lists every call site, which is the removal checklist.
 *
 * This is presentation only. The server refuses the paid endpoints on its own
 * (`paywall/src/payments_gate.rs`); hiding a button is not a boundary.
 */

// Re-exported rather than read here: every `import.meta.env` access lives in `config/api.ts`,
// which Jest maps to a static mock — reading it directly took down any suite that mounts
// PaymentModal, since Jest's CommonJS runtime cannot parse `import.meta` at all.
export { PAYMENTS_ENABLED } from "../../../config/api";

/** Shown where a paid option would have been. */
export const PAYMENTS_DISABLED_TITLE = "Payment is being worked on";

export const PAYMENTS_DISABLED_BODY =
  "Paid booking is unavailable for now. Consultations are being booked with pro bono codes — " +
  "ask your lawyer for one.";

/** When the lawyer has no pro bono availability either, so nothing is bookable at all. */
export const NO_BOOKING_ROUTE_BODY =
  "Paid booking is being worked on and is unavailable for now, and this lawyer is not currently " +
  "issuing pro bono codes. Please try another lawyer, or check back soon.";
