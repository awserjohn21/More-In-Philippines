import { Box, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';

/**
 * Renders a `probono_approved` notification's body: who approved it and the pro bono code.
 *
 * Purely presentational — parsing and lawyer-name resolution are hoisted to
 * `NotificationBody`. Tapping the whole row (see `AppTopBar.tsx`'s
 * `handleNotificationClick`) opens booking with the code already applied; when the body
 * carries no lawyer to book with, the tap copies the code instead. Either way the action is
 * on the row rather than a nested button, so it behaves the same on mobile as on desktop
 * instead of needing a precise tap on a small icon.
 */
export default function ProBonoNotificationBody({
  code,
  lawyerName,
  copied,
  canBook,
}: {
  code: string;
  lawyerName: string | null;
  copied: boolean;
  /** True when the row's tap opens booking; false when it falls back to copying. */
  canBook: boolean;
}) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {lawyerName ? `From Atty. ${lawyerName}` : 'Your pro bono code:'}
      </Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mt: 0.5 }}>
        <Box
          component="span"
          sx={{
            fontFamily: 'monospace',
            fontSize: '0.8rem',
            wordBreak: 'break-all',
            bgcolor: 'action.hover',
            px: 1,
            py: 0.25,
            borderRadius: 1,
          }}
        >
          {code}
        </Box>
        {canBook ? null : copied ? (
          <CheckIcon fontSize="inherit" color="success" />
        ) : (
          <ContentCopyIcon fontSize="inherit" color="disabled" />
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, opacity: 0.6}}>
        {canBook ? 'Tap to book — code applied automatically' : copied ? 'Copied!' : 'Tap to copy'}
      </Typography>
    </Box>
  );
}
