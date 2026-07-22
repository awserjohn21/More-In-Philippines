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
