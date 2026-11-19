// Accept and Decline for one pending reschedule request, as a solid and an outlined button or, quiet, a text pair.
//
// This runs when the lawyer opens the dashboard or a client's file with a request waiting. A request
// that stays after Accept or Decline, buttons that stay on "Working…", or "Could not accept the
// request" means the answer did not reach the server.

import { useState } from 'react';
import { Box, Button } from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import api, { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';

const QUIET_SX = {
  textTransform: 'none',
  fontWeight: 500,
  fontSize: '0.875rem',
  letterSpacing: '0.01em',
  minHeight: 40,
  px: 2.25,
  borderRadius: '10px',
  '& .MuiButton-startIcon': { mr: 0.75 },
  '& .MuiButton-startIcon > *:nth-of-type(1)': { fontSize: 18 },
  '@media (pointer: coarse)': { minHeight: 44 },
} as const;

/**
 * Accept/Decline for a single pending reschedule request. Mirrors BookingActionButtons'
 * shape — declining needs no reason dialog here since the booking is untouched either way,
 * unlike declining a booking outright.
 */
export default function RescheduleActionButtons({
  requestId,
  onActed,
  stretch = false,
  quiet = false,
}: {
  requestId: number;
  onActed: () => void | Promise<void>;
  /** Phone width: the two buttons share the row and are tall enough to tap. */
  stretch?: boolean;
  /** Text buttons with a hairline between them, matching the client's consultation rows. */
  quiet?: boolean;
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

  if (quiet) {
    return (
      <Box sx={{ display: 'flex', gap: 0.5, ...(stretch && { flex: 1 }) }}>
        <Button
          variant="text"
          disabled={acting}
          startIcon={<CheckRoundedIcon />}
          onClick={() => act('accept')}
          sx={{ ...QUIET_SX, ...(stretch && { flex: 1 }) }}
        >
          {acting ? 'Working…' : 'Accept'}
        </Button>
        <Button
          variant="text"
          color="error"
          disabled={acting}
          startIcon={<CloseRoundedIcon />}
          onClick={() => act('decline')}
          // A short hairline, not a full-height rule, so the pair reads as one control without a heavy divider.
          sx={{
            ...QUIET_SX,
            ...(stretch && { flex: 1 }),
            position: 'relative',
            '&::before': { content: '""', position: 'absolute', left: -3, top: '28%', bottom: '28%', width: '1px', bgcolor: 'divider' },
          }}
        >
          Decline
        </Button>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', gap: 1, ...(stretch && { flex: 1 }) }}>
      <Button
        variant="contained"
        size="small"
        disabled={acting}
        onClick={() => act('accept')}
        sx={stretch ? { flex: 1, minHeight: 44 } : undefined}
      >
        {acting ? 'Working…' : 'Accept'}
      </Button>
      <Button
        variant="outlined"
        color="error"
        size="small"
        disabled={acting}
        onClick={() => act('decline')}
        sx={stretch ? { flex: 1, minHeight: 44 } : undefined}
      >
        Decline
      </Button>
    </Box>
  );
}
