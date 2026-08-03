import { useEffect, useState } from 'react';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { resolveDocumentUrl } from '../../Utils/documentViewer';
import { showAlert } from '../../Utils/AlertContext';

// A booking as returned by GET /db_api/lawyer_bookings.
interface LawyerBooking {
  id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
  payment_tier: string | null;
  lightning_payment_hash: string | null;
  payment_proof_key: string | null;
}

function fmt(dt: string): string {
  const d = new Date(dt);
  return isNaN(d.getTime()) ? dt : d.toLocaleString();
}

/**
 * Attorney-facing panel: lists bookings awaiting confirmation. The attorney
 * confirms (accepts the booking) or declines (cancels). All bookings shown here
 * have already been paid for by the client.
 */
export default function BookingRequests({ standalone = false }: { standalone?: boolean }) {
  const [bookings, setBookings] = useState<LawyerBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actingId, setActingId] = useState<number | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);

  // Same presigned-view pattern as LawyerScreeningQueuePage's openDocument.
  async function openProofScreenshot(bookingId: number, fileKey: string) {
    setOpeningId(bookingId);
    try {
      const url = await resolveDocumentUrl(fileKey);
      if (!url) { showAlert('Unable to fetch screenshot preview URL.', 'danger'); return; }
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      showAlert(extractApiError(e), 'danger');
      console.error('get_document failed:', e);
    } finally {
      setOpeningId(null);
    }
  }

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<LawyerBooking[]>('/db_api/lawyer_bookings');
      setBookings(data);
    } catch (e) {
      const msg = extractApiError(e);
      setError(msg);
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

  async function act(id: number, action: 'confirm' | 'decline') {
    setActingId(id);
    try {
      await api.post(`/db_api/${action}_booking/${id}`);
      showAlert(`Booking ${action}ed successfully`, 'success');
      await load();
    } catch (e) {
      const msg = extractApiError(e);
      showAlert(`Could not ${action} the booking: ${msg}`, 'danger');
      console.error(`${action}_booking failed:`, e);
    } finally {
      setActingId(null);
    }
  }

  // All returned bookings are paid, so separate by confirmation status
  const pending = bookings.filter((b) => !b.attorney_confirmed);
  const confirmed = bookings.filter((b) => b.attorney_confirmed);

  if (loading) {
    return (
      <div className="text-center text-muted py-3">
        <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
        Loading booking requests…
      </div>
    );
  }

  if (bookings.length === 0) {
    if (standalone) {
      return (
        <div className="card mb-4 border-primary">
          <div className="card-header bg-primary bg-opacity-10 d-flex justify-content-between align-items-center">
            <strong>📋 Booking Requests</strong>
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
        <strong>📋 Booking Requests</strong>
        <button className="btn btn-sm btn-outline-secondary" onClick={load}>Refresh</button>
      </div>
      <div className="card-body">
        {error && <div className="alert alert-danger small">{error}</div>}

        <p className="text-muted small">
          Review and confirm paid bookings. Confirming accepts the booking; declining cancels it.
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
                {b.reason && <div className="small text-muted mt-1">{b.reason}</div>}
              </div>
            </div>
            {b.payment_tier === "lud16_manual_confirm" && b.lightning_payment_hash && (
              <div className="alert alert-warning small mb-2 py-2">
                <div className="fw-semibold mb-1">⚠️ Self-reported payment — verify before confirming</div>
                <div>
                  Check this payment hash against your own wallet's paid-invoices history:
                </div>
                <code style={{ wordBreak: "break-all", fontSize: "0.75rem" }}>
                  {b.lightning_payment_hash}
                </code>
              </div>
            )}
            {b.payment_tier === "lud16_manual_confirm" && b.payment_proof_key && (
              <div className="alert alert-warning small mb-2 py-2">
                <div className="fw-semibold mb-1">⚠️ Self-reported payment — review the screenshot before confirming</div>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary mt-1"
                  disabled={openingId === b.id}
                  onClick={() => openProofScreenshot(b.id, b.payment_proof_key!)}
                >
                  {openingId === b.id ? 'Opening…' : 'View proof screenshot'}
                </button>
              </div>
            )}
            <div className="d-flex gap-2">
              <button
                className="btn btn-sm btn-success"
                disabled={actingId === b.id}
                onClick={() => act(b.id, 'confirm')}
              >
                {actingId === b.id ? 'Working…' : 'Confirm'}
              </button>
              <button
                className="btn btn-sm btn-outline-danger"
                disabled={actingId === b.id}
                onClick={() => act(b.id, 'decline')}
              >
                Decline
              </button>
            </div>
          </div>
        ))}


        {confirmed.length > 0 && (
          <>
            <hr />
            <div className="small text-muted mb-2">Confirmed bookings</div>
            {confirmed.map((b) => (
              <div key={b.id} className="border-bottom py-2">
                <div className="small fw-semibold">{fmt(b.start_time)}</div>
                <div className="small text-muted">to {fmt(b.end_time)}</div>
                {b.reason && <div className="small text-muted">{b.reason}</div>}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
