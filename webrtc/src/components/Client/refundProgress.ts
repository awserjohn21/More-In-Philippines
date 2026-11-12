// Works out where a client's refund stands: waiting for their own payment to confirm, waiting
// for them to say where to send it, waiting for the lawyer, or sent. It also remembers, in this
// browser only, that the client pressed Okay on a sent refund. This runs when the client opens
// My Consultations. A refund on the wrong step, a "Refund pending" chip that never turns to
// "Refunded", or a sent refund that keeps coming back after Okay starts here.

export type RefundStep = 'awaiting_payment' | 'destination' | 'waiting_lawyer' | 'sent';

const STEP_BY_STATUS: Record<string, RefundStep> = {
  awaiting_original_confirmation: 'awaiting_payment',
  needs_client_destination: 'destination',
  pending: 'waiting_lawyer',
  settled: 'sent',
};

/** Null for `cancelled` (the original payment never confirmed) or a status this build does not
 *  know: showing a guessed step would tell the client something untrue. */
export function refundStep(r: { status: string; refundDestination: string | null }): RefundStep | null {
  return STEP_BY_STATUS[r.status] ?? null;
}

export function refundChipLabel(status: string): 'Refund pending' | 'Refunded' | null {
  if (status === 'cancelled') return null;
  return status === 'settled' ? 'Refunded' : 'Refund pending';
}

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
