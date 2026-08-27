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
} from '@mui/material';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

/**
 * Confirm/Decline buttons for a single booking, shared between the compact
 * list (BookingRequests.tsx), AdminMain.tsx's booking-requests panel, and the
 * "view submission" detail page.
 *
 * Declining opens a dialog for an optional reason, which is delivered to the client
 * verbatim as their `manual_rejected` notification — it's the only explanation they get,
 * since a declined booking otherwise just silently disappears from their consultations.
 */
export default function BookingActionButtons({
  bookingId,
  onActed,
}: {
  bookingId: number;
  onActed: () => void | Promise<void>;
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
      <Box sx={{ display: 'flex', gap: 1 }}>
        <Button
          variant="contained"
          color="success"
          size="small"
          disabled={acting}
          onClick={() => act('confirm')}
          sx={{ textTransform: 'none' }}
        >
          {acting ? 'Working…' : 'Confirm'}
        </Button>
        <Button
          variant="outlined"
          color="error"
          size="small"
          disabled={acting}
          onClick={() => setDeclineOpen(true)}
          sx={{ textTransform: 'none' }}
        >
          Decline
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
            inputProps={{ maxLength: 500 }}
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
