// pendingPayment.ts
//
// A payment now happens on BTCPay's hosted checkout (a full same-tab redirect),
// so the document is torn down and rebuilt around the payment. We persist just
// enough to (a) resume on return, (b) re-check payment status, (c) complete the
// booking, and (d) DM the lawyer — none of which can rely on React state or
// react-router `location.state` surviving the cross-origin round trip.
//
// Keyed per-lawyer (same scheme as the old pendingInvoice) so the calendar's
// mount-time resume can find an in-flight payment.

const PENDING_PAYMENT_KEY_PREFIX = "autodrafter.pendingPayment.";

export type PaymentMethod = "lightning" | "onchain";

export interface PendingPayment {
  lawyerId: string;
  method: PaymentMethod;
  /** The paywall DB id used for polling: invoice id (lightning) / payment id (onchain). */
  invoiceId: number;
  /** BTCPay hosted checkout URL — kept so we can offer a "resume checkout" link. */
  checkoutUrl?: string;
  /** true for the "Hire this Lawyer" flow (no calendar slot to book). */
  isHire: boolean;
  /** Persisted so the return page can DM the lawyer without router state. */
  lawyerNpub: string | null;

  // Booking context (null for isHire). Times are ISO strings in UTC.
  selectedDateISO: string | null;
  timeSlotDisplay: string;
  slotStartISO: string | null;
  slotEndISO: string | null;

  /** Set once add_booked_slot has succeeded, to guard against double-booking. */
  booked?: boolean;

   /** Only set for the lud16_manual_confirm tier — threaded into add_booked_slot so the
   * booking lands as pending until the lawyer reviews the payment hash and confirms. */
  paymentTier?: string;
  lightningPaymentHash?: string;
  /** Alternative to lightningPaymentHash for lud16_manual_confirm: an S3 key for a
   * client-submitted payment screenshot, for wallets (e.g. Wallet of Satoshi) that never
   * expose a preimage. Also threaded into add_booked_slot; the lawyer reviews the image
   * instead of cross-checking a hash. */
  paymentProofKey?: string;

  /** When the record was written. Absent on legacy records, which count as stale. */
  createdAtISO?: string;
}

// How long a record stays resumable, mirroring the server-side windows: a Lightning
// invoice lives 5 minutes (its row is deleted on expiry), a BTCPay on-chain payment
// 24 hours. Past that there's nothing left to poll, so the record must never reopen
// the modal — the calendar settles it quietly and drops it instead.
const MAX_AGE_MS: Record<PaymentMethod, number> = {
  lightning: 10 * 60 * 1000, // 5-minute invoice TTL + slack for clock skew
  onchain: 24 * 60 * 60 * 1000,
};

/**
 * True when a record can no longer be resumed. Legacy records written before
 * `createdAtISO` existed are treated as stale so they get swept on first read
 * instead of reopening the modal forever.
 */
export function isPendingPaymentStale(rec: PendingPayment): boolean {
  if (!rec.createdAtISO) return true;
  const age = Date.now() - new Date(rec.createdAtISO).getTime();
  if (Number.isNaN(age)) return true;
  return age > (MAX_AGE_MS[rec.method] ?? 0);
}

function pendingPaymentKey(lawyerId: string): string {
  return `${PENDING_PAYMENT_KEY_PREFIX}${lawyerId}`;
}

export function readPendingPayment(lawyerId: string): PendingPayment | null {
  try {
    const raw = localStorage.getItem(pendingPaymentKey(lawyerId));
    if (!raw) return null;
    return JSON.parse(raw) as PendingPayment;
  } catch {
    return null;
  }
}

export function persistPendingPayment(record: PendingPayment): void {
  try {
    localStorage.setItem(pendingPaymentKey(record.lawyerId), JSON.stringify(record));
  } catch {
    // localStorage unavailable — non-fatal; resume-on-return just won't work this session.
  }
}

/** Merge a partial update into an existing record (e.g. mark `booked: true`). */
export function updatePendingPayment(
  lawyerId: string,
  patch: Partial<PendingPayment>,
): PendingPayment | null {
  const current = readPendingPayment(lawyerId);
  if (!current) return null;
  const next = { ...current, ...patch };
  persistPendingPayment(next);
  return next;
}

export function clearPendingPayment(lawyerId: string): void {
  try {
    localStorage.removeItem(pendingPaymentKey(lawyerId));
  } catch {
    // ignore
  }
}
