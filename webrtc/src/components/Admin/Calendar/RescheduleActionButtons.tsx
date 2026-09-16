import { useState } from 'react';
import { Box, Button } from '@mui/material';
import api, { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

/**
 * Accept/Decline for a single pending reschedule request. Mirrors BookingActionButtons'
 * shape — declining needs no reason dialog here since the booking is untouched either way,
 * unlike declining a booking outright.
 */
export default function RescheduleActionButtons({
  requestId,
  onActed,
}: {
  requestId: number;
  onActed: () => void | Promise<void>;
}) {
  const [acting, setActing] = useState(false);

  async function act(action: 'accept' | 'decline') {
    setActing(true);
    try {
      await api.post(`/db_api/reschedule_request/${requestId}/${action}`);
      showAlert(`Reschedule request ${action}ed`, 'success');
      await onActed();
    } catch (e) {
      showAlert(`Could not ${action} the request: ${extractApiError(e)}`, 'danger');
    } finally {
      setActing(false);
    }
  }

  return (
    <Box sx={{ display: 'flex', gap: 1 }}>
      <Button variant="contained" size="small" disabled={acting} onClick={() => act('accept')}>
        {acting ? 'Working…' : 'Accept'}
      </Button>
      <Button variant="outlined" color="error" size="small" disabled={acting} onClick={() => act('decline')}>
        Decline
      </Button>
    </Box>
  );
}
