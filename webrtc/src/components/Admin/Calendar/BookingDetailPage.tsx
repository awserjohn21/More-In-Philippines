import { useEffect, useState, useCallback } from "react";
import { useParams } from "react-router-dom";
import { useAppNavigate } from "../../../hooks/useAppNavigate";
import { usePageTitle } from "../../Chat/unreadTitle";
import {
  Box,
  Button,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Alert,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { resolveDocumentUrl } from "../../Utils/documentViewer";
import { AccentCard } from "../../Utils/LawyerPrimitives";
import BookingActionButtons from "./BookingActionButtons";
import RescheduleDialog from "../../Client/Calendar/RescheduleDialog";

/** A single lawyer's booking, as returned by GET /db_api/lawyer_bookings[/:id]. */
export interface LawyerBooking {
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

export function fmt(dt: string): string {
  const d = new Date(dt);
  return isNaN(d.getTime()) ? dt : d.toLocaleString();
}

/**
 * Lawyer-facing detail page for a single booking submission — the proof screenshot and
 * lightning-hash warning that don't fit on `AdminMain.tsx`'s compact request cards.
 * Reached from that panel's "View submission" button, nested under `LawyerLayout` (see
 * `Routes.tsx`) so the persistent `LawyerTopBar` stays mounted with Home highlighted.
 */
export default function BookingDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useAppNavigate();

  const [booking, setBooking] = useState<LawyerBooking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [lawyerId, setLawyerId] = useState<number | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  usePageTitle(booking ? `Booking #${booking.id}` : "Booking");

  // The reschedule picker needs the lawyer's own id for their availability.
  useEffect(() => {
    api
      .get<{ user?: { id?: number } }>("/db_api/user")
      .then(({ data }) => setLawyerId(data.user?.id ?? null))
      .catch(() => setLawyerId(null));
  }, []);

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
    <Container maxWidth="sm" sx={{ py: 4 }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/admin/dashboard")}
        sx={{ mb: 2, textTransform: "none", color: "text.secondary" }}
      >
        Back to Dashboard
      </Button>

      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.75 }}>
        <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>
          Booking Submission{id ? ` #${id}` : ""}
        </Typography>
        <Box sx={{ flex: 1, height: "1px", bgcolor: "divider" }} />
      </Box>

      {loading && (
        <Box sx={{ display: 'flex', alignItems: 'center', color: 'text.secondary', py: 3 }}>
          <CircularProgress size={16} sx={{ mr: 1 }} />
          <Typography variant="body2">Loading submission…</Typography>
        </Box>
      )}

      {!loading && error && <Alert severity="error" sx={{ py: 0.5 }}>{error}</Alert>}

      {!loading && !error && !booking && (
        <Typography variant="body2" color="text.disabled">Booking not found.</Typography>
      )}

      {!loading && booking && (
        <AccentCard accentPosition="left">
          <CardContent>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', mb: 1 }}>
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmt(booking.start_time)}</Typography>
                <Typography variant="caption" color="text.secondary">to {fmt(booking.end_time)}</Typography>
                {booking.reason && (
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                    {booking.reason}
                  </Typography>
                )}
              </Box>
              {booking.attorney_confirmed && (
                <Chip label="Confirmed" color="success" size="small" />
              )}
            </Box>

            {booking.payment_tier === "lud16_manual_confirm" && booking.lightning_payment_hash && (
              <Alert severity="warning" sx={{ mb: 1, py: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>⚠️ Self-reported payment — verify before confirming</Typography>
                <Typography variant="body2">
                  Check this payment hash against your own wallet's paid-invoices history:
                </Typography>
                <Box component="code" sx={{ wordBreak: "break-all", fontSize: "0.75rem" }}>
                  {booking.lightning_payment_hash}
                </Box>
              </Alert>
            )}
            {booking.payment_proof_key && (
              <Alert severity="warning" sx={{ mb: 1, py: 0.5 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>⚠️ Self-reported payment — review the screenshot before confirming</Typography>
                {proofLoading && (
                  <Box sx={{ display: 'flex', alignItems: 'center', color: 'text.secondary' }}>
                    <CircularProgress size={14} sx={{ mr: 1 }} />
                    <Typography variant="body2">Loading screenshot…</Typography>
                  </Box>
                )}
                {!proofLoading && proofError && <Typography variant="body2" color="error">{proofError}</Typography>}
                {!proofLoading && proofUrl && (
                  <Box
                    component="img"
                    src={proofUrl}
                    alt="Payment proof screenshot"
                    sx={{ maxWidth: '100%', maxHeight: 480, borderRadius: 1, border: '1px solid', borderColor: 'divider', mt: 1 }}
                  />
                )}
              </Alert>
            )}

            {!booking.attorney_confirmed && (
              <Box sx={{ mt: 1.25 }}>
                <BookingActionButtons bookingId={booking.id} onActed={load} />
              </Box>
            )}

            {/* Lawyers move a booking rather than cancel it; the client is notified. */}
            {booking.status === "booked" && new Date(booking.start_time) > new Date() && lawyerId !== null && (
              <Box sx={{ mt: 1.25 }}>
                <Button size="small" variant="outlined" onClick={() => setRescheduleOpen(true)}>
                  Reschedule
                </Button>
              </Box>
            )}
          </CardContent>
        </AccentCard>
      )}
      {booking && lawyerId !== null && (
        <RescheduleDialog
          open={rescheduleOpen}
          onClose={() => setRescheduleOpen(false)}
          slotId={booking.id}
          lawyerId={lawyerId}
          onSubmitted={load}
          asLawyer
        />
      )}
    </Container>
  );
}
