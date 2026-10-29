import { useState } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
  Typography,
} from '@mui/material';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

export const PROOF_HINT =
  "The payment or pro bono code couldn't be verified automatically. Check the proof, then verify or reject.";

/**
 * Confirm/Decline buttons for a single booking, shared between AdminMain.tsx's
 * booking-requests panel and the "view submission" detail page (BookingDetailPage.tsx).
 *
 * Declining opens a dialog for an optional reason, which is delivered to the client
 * verbatim as their `manual_rejected` notification — it's the only explanation they get,
 * since a declined booking otherwise just silently disappears from their consultations.
 */
export default function BookingActionButtons({
  bookingId,
  onActed,
  showProofHint = true,
  stretch = false,
  acceptDecline = false,
}: {
  bookingId: number;
  onActed: () => void | Promise<void>;
  /** A list that says it once above every row passes false, instead of repeating it per booking. */
  showProofHint?: boolean;
  /** Phone width: the two buttons share the row and are tall enough to tap. */
  stretch?: boolean;
  /** The phone app's wording, matching the reschedule cards beside these. Same actions. */
  acceptDecline?: boolean;
}) {
  const [acting, setActing] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [reason, setReason] = useState('');

  async function act(action: 'confirm' | 'decline', body?: Record<string, unknown>) {
    setActing(true);
    try {
      await api.post(`/db_api/${action}_booking/${bookingId}`, body);
      showAlert(`Booking ${action}ed successfully`, 'success');
      await onActed();
    } catch (e) {
      const msg = extractApiError(e);
      showAlert(`Could not ${action} the booking: ${msg}`, 'danger');
      console.error(`${action}_booking failed:`, e);
    } finally {
      setActing(false);
    }
  }

  async function submitDecline() {
    const trimmed = reason.trim();
    setDeclineOpen(false);
    setReason('');
    // Omit the field entirely when blank so the backend stores no reason, rather than an
    // empty string the client would render as a blank quote block.
    await act('decline', trimmed ? { reason: trimmed } : undefined);
  }

  return (
    <>
      {/* Bookings confirm themselves when the server can verify the payment or pro bono code;
          only the rest reach a lawyer, who checks the proof by eye. */}
      {showProofHint && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          {PROOF_HINT}
        </Typography>
      )}
      <Box sx={{ display: 'flex', gap: 1, ...(stretch && { flex: 1 }) }}>
        <Button
          variant="contained"
          size="small"
          disabled={acting}
          onClick={() => act('confirm')}
          sx={stretch ? { flex: 1, minHeight: 44, ...(acceptDecline && { textTransform: 'none' }) } : undefined}
        >
          {acting ? 'Working…' : acceptDecline ? 'Accept' : 'Verify'}
        </Button>
        <Button
          variant="outlined"
          color={acceptDecline ? 'inherit' : 'error'}
          size="small"
          disabled={acting}
          onClick={() => setDeclineOpen(true)}
          sx={stretch ? { flex: 1, minHeight: 44, ...(acceptDecline && { borderColor: 'divider', textTransform: 'none' }) } : undefined}
        >
          {acceptDecline ? 'Decline' : 'Reject'}
        </Button>
      </Box>

      <Dialog open={declineOpen} onClose={() => setDeclineOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Decline this booking?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            The slot will be released. Your reason is sent to the client as a notification —
            it&apos;s the only explanation they&apos;ll see.
          </DialogContentText>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Why can't you verify this payment? (optional)"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeclineOpen(false)} sx={{ textTransform: 'none' }}>
            Cancel
          </Button>
          <Button
            onClick={submitDecline}
            color="error"
            variant="contained"
            disabled={acting}
            sx={{ textTransform: 'none' }}
          >
            Decline booking
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
