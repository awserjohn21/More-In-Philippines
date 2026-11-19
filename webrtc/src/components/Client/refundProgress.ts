// Works out where a client's refund stands: waiting for their own payment to confirm, waiting
// for them to say where to send it, waiting for the lawyer, waiting for the payment to show up
// and confirm on the network, or sent. It also remembers, in this browser only, that the client
// pressed Okay on a sent refund. This runs when the client opens My Consultations. A refund on
// the wrong step, a "Refund pending" chip that never turns to "Refund confirming" or "Refunded",
// a "Not seen on the network yet" that appears too early, or a sent refund that keeps coming back
// after Okay starts here.

export type RefundStep = 'awaiting_payment' | 'destination' | 'waiting_lawyer' | 'on_network' | 'sent';

const STEP_BY_STATUS: Record<string, RefundStep> = {
  awaiting_original_confirmation: 'awaiting_payment',
  needs_client_destination: 'destination',
  pending: 'waiting_lawyer',
  marked_paid: 'on_network',
  confirming: 'on_network',
  settled: 'sent',
};

/** Null for `cancelled` (the original payment never confirmed) or a status this build does not
 *  know: showing a guessed step would tell the client something untrue. */
export function refundStep(r: { status: string; refundDestination: string | null }): RefundStep | null {
  return STEP_BY_STATUS[r.status] ?? null;
}

export function refundChipLabel(status: string): 'Refund pending' | 'Refund confirming' | 'Refunded' | null {
  if (status === 'cancelled') return null;
  if (status === 'confirming') return 'Refund confirming';
  return status === 'settled' ? 'Refunded' : 'Refund pending';
}

const NOT_SEEN_AFTER_MS = 24 * 60 * 60 * 1000;

/** Worked out on screen from when the lawyer said they paid, so no server job is needed. A refund
 *  nothing arrives for is never closed by it: the wording only tells both sides to talk. */
export function notSeenTooLong(markedPaidAt: string | null, now: Date): boolean {
  if (!markedPaidAt) return false;
  const marked = new Date(markedPaidAt).getTime();
  return !Number.isNaN(marked) && now.getTime() - marked >= NOT_SEEN_AFTER_MS;
}

const shorten = (value: string, head: number, tail: number) =>
  value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;

export const shortHash = (txid: string) => shorten(txid, 6, 4);
export const shortAddress = (address: string) => shorten(address, 8, 4);

// Browser-only by decision: there is no server route for Okay, so another browser shows the
// sent refund again. Storage can be blocked (private windows), hence the try/catch.
const okayKey = (id: number) => `refund-okay:${id}`;

export function isRefundAcknowledged(id: number): boolean {
  try {
    return localStorage.getItem(okayKey(id)) === '1';
  } catch {
    return false;
  }
}

export function acknowledgeRefund(id: number): void {
  try {
    localStorage.setItem(okayKey(id), '1');
  } catch {
    // Blocked storage: the panel still hides for this visit, it just comes back next time.
  }
}
