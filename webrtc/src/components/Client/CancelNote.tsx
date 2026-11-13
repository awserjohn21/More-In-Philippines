// The small note under a client's Reschedule and Cancel buttons: when cancelling closes, or that
// cancelling has closed. This runs when the client views a confirmed booking on the dashboard,
// My Consultations or the phone app. A note naming the wrong time, a lock on a booking that can
// still be cancelled, or no note at all means the booking's start time was read wrongly.
import { Box, type SxProps, type Theme } from '@mui/material';
import AccessTimeOutlinedIcon from '@mui/icons-material/AccessTimeOutlined';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { CANCEL_CLOSED_TEXT, cancelClosed, cancelDeadlineText } from './consultationCardTime';

/** Drawn as the dashed "Join opens at" chip in AgendaRow, so the two read as one family. */
export default function CancelNote({ startTime, sx }: { startTime: string | undefined; sx?: SxProps<Theme> }) {
  const closed = cancelClosed(startTime);
  const text = closed ? CANCEL_CLOSED_TEXT : cancelDeadlineText(startTime);
  if (!text) return null;
  const Icon = closed ? LockOutlinedIcon : AccessTimeOutlinedIcon;
  return (
    <Box
      sx={[
        {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          minHeight: 24,
          px: 1.25,
          py: '3px',
          border: '1px dashed',
          borderColor: 'divider',
          borderRadius: 999,
          fontSize: '0.72rem',
          fontWeight: 600,
          lineHeight: 1.3,
          color: 'text.secondary',
          maxWidth: '100%',
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      <Icon aria-hidden sx={{ fontSize: 13, flexShrink: 0 }} />
      <span>{text}</span>
    </Box>
  );
}
