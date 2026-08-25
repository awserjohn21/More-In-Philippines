import { useEffect, useState, useCallback } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Card,
  CardHeader,
  CardContent,
  Box,
  Typography,
  Button,
  Alert,
  Chip,
  CircularProgress,
} from "@mui/material";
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
    let objectUrl: string | undefined;
    setProofLoading(true);
    setProofError(null);
    resolveDocumentUrl(key)
      .then((url) => {
        if (cancelled) { if (url) URL.revokeObjectURL(url); return; }
        if (!url) { setProofError('Unable to fetch screenshot preview URL.'); return; }
        objectUrl = url;
        setProofUrl(url);
      })
      .catch((e) => {
        if (cancelled) return;
        setProofError(extractApiError(e));
        console.error('get_document failed:', e);
      })
      .finally(() => { if (!cancelled) setProofLoading(false); });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [booking?.payment_proof_key]);

  return (
    <Card variant="outlined" sx={{ mb: 4 }}>
      <CardHeader
        title={<Typography sx={{ fontWeight: 600 }}>📋 Booking Submission {id ? `#${id}` : ""}</Typography>}
        action={
          <Button size="small" variant="outlined" onClick={() => navigate('/admin/bookings')}>
            Back to requests
          </Button>
        }
      />
      <CardContent>
        {loading && (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'text.secondary', py: 3 }}>
            <CircularProgress size={18} sx={{ mr: 1 }} />
            Loading submission…
          </Box>
        )}

        {!loading && error && <Alert severity="error">{error}</Alert>}

        {!loading && !error && !booking && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 0 }}>
            Booking not found.
          </Typography>
        )}

        {!loading && booking && (
          <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 2 }}>
              <Box>
                <Typography sx={{ fontWeight: 600 }}>{fmt(booking.start_time)}</Typography>
                <Typography variant="body2" color="text.secondary">to {fmt(booking.end_time)}</Typography>
                {booking.reason && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                    {booking.reason}
                  </Typography>
                )}
              </Box>
              {booking.attorney_confirmed && (
                <Chip label="Confirmed" color="success" size="small" />
              )}
            </Box>

            {booking.payment_tier === "lud16_manual_confirm" && booking.lightning_payment_hash && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                  ⚠️ Self-reported payment — verify before confirming
                </Typography>
                <Typography variant="body2">
                  Check this payment hash against your own wallet's paid-invoices history:
                </Typography>
                <Box component="code" sx={{ wordBreak: "break-all", fontSize: "0.75rem" }}>
                  {booking.lightning_payment_hash}
                </Box>
              </Alert>
            )}

            {booking.payment_proof_key && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
                  ⚠️ Self-reported payment — review the screenshot before confirming
                </Typography>
                {proofLoading && (
                  <Box sx={{ display: 'flex', alignItems: 'center', color: 'text.secondary' }}>
                    <CircularProgress size={16} sx={{ mr: 1 }} />
                    Loading screenshot…
                  </Box>
                )}
                {!proofLoading && proofError && (
                  <Typography variant="body2" color="error">{proofError}</Typography>
                )}
                {!proofLoading && proofUrl && (
                  <Box
                    component="img"
                    src={proofUrl}
                    alt="Payment proof screenshot"
                    sx={{
                      maxHeight: 480,
                      maxWidth: '100%',
                      borderRadius: 1,
                      border: 1,
                      borderColor: 'divider',
                      mt: 1,
                    }}
                  />
                )}
              </Alert>
            )}

            {!booking.attorney_confirmed && (
              <BookingActionButtons bookingId={booking.id} onActed={load} />
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
