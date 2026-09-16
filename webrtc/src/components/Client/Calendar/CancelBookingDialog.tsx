import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
} from '@mui/material';
import api, { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';
import { notifyLawyer, bookingCancelledDmBody } from '../../Utils/notifyMessaging';

/**
 * Client-owned booking cancellation confirmation. Mirrors the confirm-dialog pattern
 * already used for the lawyer's own event-cancellation flow (LawyerCalendar.tsx's
 * handleConfirmDelete) — same "are you sure" + destructive-styled confirm button shape,
 * built with MUI Dialog since every other client-facing surface here already is.
 */
export default function CancelBookingDialog({
  open,
  onClose,
  slotId,
  lawyerNpub,
  dateDisplay,
  timeDisplay,
  onCancelled,
}: {
  open: boolean;
  onClose: () => void;
  slotId: number;
  lawyerNpub: string | null;
  dateDisplay: string;
  timeDisplay: string;
  onCancelled: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [lightningContact, setLightningContact] = useState<string | null>(null);
  const [loadingWallet, setLoadingWallet] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingWallet(true);
    api.get('/db_api/user')
      .then(({ data }) => { if (!cancelled) setLightningContact(data?.user?.lightning_contact ?? null); })
      .catch(() => { if (!cancelled) setLightningContact(null); })
      .finally(() => { if (!cancelled) setLoadingWallet(false); });
    return () => { cancelled = true; };
  }, [open]);

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      const { data } = await api.post(`/db_api/booking/${slotId}/cancel`);
      if (data?.refund_pending) {
        showAlert('Booking cancelled. A refund is being processed.', 'success');
      } else {
        showAlert('Booking cancelled.', 'success');
      }

      if (lawyerNpub) {
        try {
          await notifyLawyer(
            lawyerNpub,
            bookingCancelledDmBody({ dateDisplay, timeDisplay, lightningAddress: lightningContact })
          );
        } catch (e) {
          console.error('notifyLawyer failed after cancellation:', e);
        }
      }

      onCancelled();
      onClose();
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const showWalletWarning = !loadingWallet && !lightningContact?.trim();

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Cancel this booking?</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary">
          This cancels your consultation outright. If you already paid, a refund will be
          processed once cancelled — pro-bono bookings have nothing to refund.
        </Typography>
        {showWalletWarning && (
          <Typography variant="body2" color="warning.main" sx={{ mt: 2 }}>
            You haven't added a Lightning wallet address in your profile. This may delay your
            refund — consider adding one in Wallet settings before or after cancelling.
          </Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Keep booking</Button>
        <Button variant="contained" color="error" disabled={submitting} onClick={handleConfirm}>
          Cancel booking
        </Button>
      </DialogActions>
    </Dialog>
  );
}
