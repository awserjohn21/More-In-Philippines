import { useState } from 'react';
import { Box, Button } from '@mui/material';
import api from '../../Utils/apiClient';
import { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

/**
 * Confirm/Decline buttons for a single booking, shared between the compact
 * list (BookingRequests.tsx) and the "view submission" detail page.
 */
export default function BookingActionButtons({
  bookingId,
  onActed,
}: {
  bookingId: number;
  onActed: () => void | Promise<void>;
}) {
  const [acting, setActing] = useState(false);

  async function act(action: 'confirm' | 'decline') {
    setActing(true);
    try {
      await api.post(`/db_api/${action}_booking/${bookingId}`);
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

  return (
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
        onClick={() => act('decline')}
        sx={{ textTransform: 'none' }}
      >
        Decline
      </Button>
    </Box>
  );
}
