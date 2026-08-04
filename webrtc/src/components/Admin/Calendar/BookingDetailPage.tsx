import { useEffect, useState, useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import BookingActionButtons from "./BookingActionButtons";
import { fmt, type LawyerBooking } from "./BookingRequests";

/** Lawyer-facing detail page for a single booking submission: the same row shown in
 * BookingRequests.tsx's pending list, but as its own page so the proof is immediately
 * visible instead of tucked in an alert. Reached from that list's "View submission" button. */
export default function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [booking, setBooking] = useState<LawyerBooking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { data } = await api.get<LawyerBooking>(`/db_api/lawyer_bookings/${id}`);
      setBooking(data);
    } catch (e) {
      setError(extractApiError(e));
      console.error('lawyer_bookings/{id} fetch failed:', e);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  // Resolve the proof screenshot's viewable URL once the booking (and its key) is known.
  useEffect(() => {
    const key = booking?.payment_proof_key;
    if (!key) { setProofUrl(null); return; }

    let cancelled = false;
    setProofLoading(true);
    setProofError(null);
    resolveDocumentUrl(key)
      .then((url) => {
        if (cancelled) return;
        if (!url) { setProofError('Unable to fetch screenshot preview URL.'); return; }
        setProofUrl(url);
      })
      .catch((e) => {
        if (cancelled) return;
        setProofError(extractApiError(e));
        console.error('get_document failed:', e);
      })
      .finally(() => { if (!cancelled) setProofLoading(false); });

    return () => { cancelled = true; };
  }, [booking?.payment_proof_key]);

  return (
    <div className="card mb-4 border-primary">
      <div className="card-header bg-primary bg-opacity-10 d-flex justify-content-between align-items-center">
        <strong>📋 Booking Submission {id ? `#${id}` : ""}</strong>
        <button className="btn btn-sm btn-outline-secondary" onClick={() => navigate('/admin/bookings')}>
          Back to requests
        </button>
      </div>
      <div className="card-body">
        {loading && (
          <div className="text-center text-muted py-3">
            <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
            Loading submission…
          </div>
        )}

        {!loading && error && <div className="alert alert-danger small">{error}</div>}

        {!loading && !error && !booking && (
          <p className="text-muted small mb-0">Booking not found.</p>
        )}

        {!loading && booking && (
          <div className="border rounded p-3 mb-0">
            <div className="d-flex justify-content-between align-items-start mb-2">
              <div>
                <div className="fw-semibold">{fmt(booking.start_time)}</div>
                <small className="text-muted">to {fmt(booking.end_time)}</small>
                {booking.reason && <div className="small text-muted mt-1">{booking.reason}</div>}
              </div>
              {booking.attorney_confirmed && (
                <span className="badge bg-success">Confirmed</span>
              )}
            </div>
            {booking.payment_tier === "lud16_manual_confirm" && booking.lightning_payment_hash && (
              <div className="alert alert-warning small mb-2 py-2">
                <div className="fw-semibold mb-1">⚠️ Self-reported payment — verify before confirming</div>
                <div>
                  Check this payment hash against your own wallet's paid-invoices history:
                </div>
                <code style={{ wordBreak: "break-all", fontSize: "0.75rem" }}>
                  {booking.lightning_payment_hash}
                </code>
              </div>
            )}
            {booking.payment_tier === "lud16_manual_confirm" && booking.payment_proof_key && (
              <div className="alert alert-warning small mb-2 py-2">
                <div className="fw-semibold mb-1">⚠️ Self-reported payment — review the screenshot before confirming</div>
                {proofLoading && (
                  <div className="text-muted">
                    <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true" />
                    Loading screenshot…
                  </div>
                )}
                {!proofLoading && proofError && <div className="text-danger">{proofError}</div>}
                {!proofLoading && proofUrl && (
                  <img
                    src={proofUrl}
                    alt="Payment proof screenshot"
                    className="img-fluid rounded border mt-1"
                    style={{ maxHeight: 480 }}
                  />
                )}
              </div>
            )}
            {!booking.attorney_confirmed && (
              <BookingActionButtons bookingId={booking.id} onActed={load} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
