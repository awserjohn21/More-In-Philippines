import { useEffect, useState } from 'react';
import api from '../../Utils/apiClient';

// A booking as returned by GET /lawyer_bookings, enriched with payment status
// from the linked split_payment_sessions row.
interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  payment_session_id: number | null;
  platform_paid: boolean | null;
  attorney_paid: boolean | null;
  attorney_verify: boolean | null;
  attorney_confirmed: boolean | null;
  attorney_declined: boolean | null;
}

function shortNpub(npub: string | null): string {
  if (!npub) return 'Unknown client';
  return npub.length > 18 ? `${npub.slice(0, 12)}…${npub.slice(-4)}` : npub;
}

function fmt(dt: string): string {
  const d = new Date(dt);
  return isNaN(d.getTime()) ? dt : d.toLocaleString();
}

/**
 * Attorney-facing panel: lists paid bookings awaiting confirmation. The attorney
 * checks their own wallet, then Confirms (releases the client's meeting link) or
 * Declines (cancels the booking). Bookings without a payment session (pro-bono /
 * on-chain / legacy) are not shown here.
 */
export default function BookingRequests({ standalone = false }: { standalone?: boolean }) {
  const [bookings, setBookings] = useState<LawyerBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<number | null>(null);
  // Session IDs the attorney has manually confirmed as paid (non-LUD-21 wallets).
  const [acked, setAcked] = useState<Set<number>>(new Set());

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<LawyerBooking[]>('/lawyer_bookings');
      setBookings(data);
    } catch (e) {
      setError('Could not load booking requests.');
      console.error('lawyer_bookings fetch failed:', e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const iv = setInterval(load, 30000);
    return () => clearInterval(iv);
  }, []);

  async function act(sessionId: number, action: 'confirm' | 'decline') {
    setActingId(sessionId);
    try {
      await api.post(`/${action}_booking`, { payment_session_id: sessionId });
      await load();
    } catch (e) {
      console.error(`${action}_booking failed:`, e);
      setError(`Could not ${action} the booking. Please try again.`);
    } finally {
      setActingId(null);
    }
  }

  const toggleAck = (sessionId: number) => {
    setAcked((prev) => {
      const next = new Set(prev);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });
  };

  // Payment is complete when the platform fee is paid AND, for LUD-21 wallets,
  // the attorney payment is verified. Confirm is additionally gated on a manual
  // acknowledgement for wallets that can't be verified server-side.
  const paymentComplete = (b: LawyerBooking) =>
    b.attorney_verify ? !!(b.platform_paid && b.attorney_paid) : !!b.platform_paid;
  const canConfirm = (b: LawyerBooking) =>
    paymentComplete(b) && (!!b.attorney_verify || acked.has(b.payment_session_id!));

  // Only Lightning-split bookings (those with a payment session) are reviewable.
  const reviewable = bookings.filter((b) => b.payment_session_id != null);
  const pending = reviewable.filter((b) => !b.attorney_confirmed);
  const confirmed = reviewable.filter((b) => b.attorney_confirmed);

  if (loading) {
    return (
      <div className="text-center text-muted py-3">
        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
        Loading booking requests…
      </div>
    );
  }

  if (reviewable.length === 0) {
    if (standalone) {
      return (
        <div className="card mb-4 border-primary">
          <div className="card-header bg-primary bg-opacity-10 d-flex justify-content-between align-items-center">
            <strong>⚡ Lightning Booking Requests</strong>
            <button className="btn btn-sm btn-outline-secondary" onClick={load}>Refresh</button>
          </div>
          <div className="card-body text-muted small">No booking requests right now.</div>
        </div>
      );
    }
    return null; // nothing to review — keep the calendar uncluttered
  }

  return (
    <div className="card mb-4 border-primary">
      <div className="card-header bg-primary bg-opacity-10 d-flex justify-content-between align-items-center">
        <strong>⚡ Lightning Booking Requests</strong>
        <button className="btn btn-sm btn-outline-secondary" onClick={load}>Refresh</button>
      </div>
      <div className="card-body">
        {error && <div className="alert alert-danger small">{error}</div>}

        <p className="text-muted small">
          Confirm a booking only after you've verified the consultation payment landed in
          your own Lightning wallet. Confirming releases the client's meeting link.
        </p>

        {pending.length === 0 && (
          <p className="text-muted small mb-3">No bookings awaiting confirmation.</p>
        )}

        {pending.map((b) => (
          <div key={b.id} className="border rounded p-3 mb-2">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <div>
                <div className="fw-semibold">{fmt(b.start_time)}</div>
                <small className="text-muted">to {fmt(b.end_time)}</small>
                <div className="small text-muted font-monospace mt-1">{shortNpub(b.client_npub)}</div>
              </div>
              <div className="text-end">
                <span className={`badge ${b.platform_paid ? 'bg-success' : 'bg-secondary'} d-block mb-1`}>
                  Platform fee {b.platform_paid ? 'paid ✓' : 'unpaid'}
                </span>
                {b.attorney_verify
                  ? <span className={`badge ${b.attorney_paid ? 'bg-success' : 'bg-secondary'}`}>
                      Attorney {b.attorney_paid ? 'paid ✓ (verified)' : 'unverified'}
                    </span>
                  : <span className="badge bg-info text-dark">Check your wallet</span>}
              </div>
            </div>
            {!b.attorney_verify && (
              <div className="form-check small mb-2">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id={`ack-${b.payment_session_id}`}
                  checked={acked.has(b.payment_session_id!)}
                  onChange={() => toggleAck(b.payment_session_id!)}
                />
                <label className="form-check-label" htmlFor={`ack-${b.payment_session_id}`}>
                  I've verified the payment landed in my wallet
                </label>
              </div>
            )}
            <div className="d-flex gap-2">
              <button
                className="btn btn-sm btn-success"
                disabled={actingId === b.payment_session_id || !canConfirm(b)}
                onClick={() => act(b.payment_session_id!, 'confirm')}
              >
                {actingId === b.payment_session_id ? 'Working…' : 'Confirm & Release Link'}
              </button>
              <button
                className="btn btn-sm btn-outline-danger"
                disabled={actingId === b.payment_session_id}
                onClick={() => act(b.payment_session_id!, 'decline')}
              >
                Decline
              </button>
            </div>
            {!canConfirm(b) && (
              <div className="small text-muted mt-1">
                {!paymentComplete(b)
                  ? 'Waiting for payment to complete before you can confirm.'
                  : 'Tick the box above once you’ve confirmed payment in your wallet.'}
              </div>
            )}
          </div>
        ))}

        {confirmed.length > 0 && (
          <>
            <hr />
            <div className="small text-muted mb-2">Confirmed — join links</div>
            {confirmed.map((b) => (
              <div key={b.id} className="d-flex justify-content-between align-items-center border-bottom py-2">
                <div>
                  <div className="small fw-semibold">{fmt(b.start_time)}</div>
                  <div className="small text-muted font-monospace">{shortNpub(b.client_npub)}</div>
                </div>
                <a
                  className="btn btn-sm btn-outline-primary"
                  href={`https://meet.jit.si/session-${b.payment_session_id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Join meeting
                </a>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
