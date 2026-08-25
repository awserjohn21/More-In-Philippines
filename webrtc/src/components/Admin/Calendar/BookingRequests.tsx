import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Card,
  CardHeader,
  CardContent,
  Box,
  Typography,
  Button,
  Alert,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  IconButton,
  Stack,
  Divider,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import CloseIcon from '@mui/icons-material/Close';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { resolveDocumentUrl } from '../../Utils/documentViewer';
import { showAlert } from '../../Utils/AlertContext';
import BookingActionButtons from './BookingActionButtons';

// A booking as returned by GET /db_api/lawyer_bookings (and /db_api/lawyer_bookings/{id}).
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
 * Attorney-facing panel: lists bookings awaiting confirmation. The attorney
 * confirms (accepts the booking) or declines (cancels). All bookings shown here
 * have already been paid for by the client.
 */
export default function BookingRequests({ standalone = false }: { standalone?: boolean }) {
  const navigate = useNavigate();
  const [bookings, setBookings] = useState<LawyerBooking[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [proofModal, setProofModal] = useState<{ bookingId: number; url: string } | null>(null);

  // Fetches the presigned URL, then pulls the bytes into a blob: URL so the
  // credential-bearing URL never touches browser history/new-tab navigation —
  // it's shown in-page via a Dialog instead.
  async function openProofScreenshot(bookingId: number, fileKey: string) {
    setOpeningId(bookingId);
    try {
      const url = await resolveDocumentUrl(fileKey);
      if (!url) { showAlert('Unable to fetch screenshot preview URL.', 'danger'); return; }
      setProofModal({ bookingId, url });
    } catch (e) {
      showAlert(extractApiError(e), 'danger');
      console.error('get_document failed:', e);
    } finally {
      setOpeningId(null);
    }
  }

  function closeProofModal() {
    if (proofModal) URL.revokeObjectURL(proofModal.url);
    setProofModal(null);
  }

  useEffect(() => {
    return () => { if (proofModal) URL.revokeObjectURL(proofModal.url); };
  }, [proofModal]);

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

  // All returned bookings are paid, so separate by confirmation status
  const pending = bookings.filter((b) => !b.attorney_confirmed);
  const confirmed = bookings.filter((b) => b.attorney_confirmed);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'text.secondary', py: 3 }}>
        <CircularProgress size={16} sx={{ mr: 1 }} />
        <Typography variant="body2">Loading booking requests…</Typography>
      </Box>
    );
  }

  if (bookings.length === 0) {
    if (standalone) {
      return (
        <Card variant="outlined" sx={{ mb: 4, borderColor: 'primary.main' }}>
          <CardHeader
            sx={{ bgcolor: 'action.hover' }}
            title={<Typography variant="subtitle1" sx={{ fontWeight: 600 }}>📋 Booking Requests</Typography>}
            action={
              <Button size="small" variant="outlined" onClick={load} startIcon={<RefreshIcon fontSize="small" />}>
                Refresh
              </Button>
            }
          />
          <CardContent>
            <Typography variant="body2" color="text.secondary">No booking requests right now.</Typography>
          </CardContent>
        </Card>
      );
    }
    return null; // nothing to review — keep the calendar uncluttered
  }

  return (
    <Card variant="outlined" sx={{ mb: 4 }}>
      <CardHeader
        title={<Typography sx={{ fontWeight: 600 }}>📋 Booking Requests</Typography>}
        action={
          <Button size="small" variant="outlined" onClick={load} startIcon={<RefreshIcon fontSize="small" />}>
            Refresh
          </Button>
        }
      />
      <CardContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Review and confirm paid bookings. Confirming accepts the booking; declining cancels it.
        </Typography>

        {pending.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            No bookings awaiting confirmation.
          </Typography>
        )}

        {pending.map((b) => (
          <Box key={b.id} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 2, mb: 2 }}>
            <Box sx={{ mb: 2 }}>
              <Typography sx={{ fontWeight: 600 }}>{fmt(b.start_time)}</Typography>
              <Typography variant="body2" color="text.secondary">to {fmt(b.end_time)}</Typography>
              {b.reason && (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  {b.reason}
                </Typography>
              )}
            </Box>

            {b.payment_tier === 'lud16_manual_confirm' && b.lightning_payment_hash && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                  ⚠️ Self-reported payment — verify before confirming
                </Typography>
                <Typography variant="body2">
                  Check this payment hash against your own wallet's paid-invoices history:
                </Typography>
                <Box component="code" sx={{ wordBreak: 'break-all', fontSize: '0.75rem' }}>
                  {b.lightning_payment_hash}
                </Box>
              </Alert>
            )}

            {b.payment_proof_key && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
                  ⚠️ Self-reported payment — review the screenshot before confirming
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={openingId === b.id}
                  onClick={() => openProofScreenshot(b.id, b.payment_proof_key!)}
                >
                  {openingId === b.id ? 'Opening…' : 'View proof screenshot'}
                </Button>
              </Alert>
            )}

            <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
              <BookingActionButtons bookingId={b.id} onActed={load} />
              <Button size="small" variant="outlined" onClick={() => navigate(`/admin/bookings/${b.id}`)}>
                View submission
              </Button>
            </Stack>
          </Box>
        ))}

        {confirmed.length > 0 && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
              Confirmed bookings
            </Typography>
            {confirmed.map((b) => (
              <Box key={b.id} sx={{ borderBottom: 1, borderColor: 'divider', py: 1 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmt(b.start_time)}</Typography>
                <Typography variant="body2" color="text.secondary">to {fmt(b.end_time)}</Typography>
                {b.reason && <Typography variant="body2" color="text.secondary">{b.reason}</Typography>}
              </Box>
            ))}
          </>
        )}
      </CardContent>

      <Dialog open={!!proofModal} onClose={closeProofModal} maxWidth="md" fullWidth>
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          Payment proof screenshot
          <IconButton onClick={closeProofModal} size="small" aria-label="Close">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ textAlign: 'center' }}>
          {proofModal && (
            <Box
              component="img"
              src={proofModal.url}
              alt="Payment proof screenshot"
              sx={{ maxWidth: '100%', borderRadius: 1, border: 1, borderColor: 'divider' }}
            />
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
