import { Box, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckIcon from '@mui/icons-material/Check';

/**
 * Renders a `probono_approved` notification's body: who approved it and the pro bono code.
 *
 * Purely presentational — parsing and lawyer-name resolution are hoisted to
 * `NotificationBody`, and copying happens on tap/click of the whole notification row (see
 * `AppTopBar.tsx`'s `handleNotificationClick`) rather than a nested button, so it behaves
 * the same on mobile as on desktop instead of needing a precise tap on a small icon.
 */
export default function ProBonoNotificationBody({
  code,
  lawyerName,
  copied,
}: {
  code: string;
  lawyerName: string | null;
  copied: boolean;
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
        {copied ? (
          <CheckIcon fontSize="inherit" color="success" />
        ) : (
          <ContentCopyIcon fontSize="inherit" color="disabled" />
        )}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, opacity: 0.6}}>
        {copied ? 'Copied!' : 'Tap to copy'}
      </Typography>
    </Box>
  );
}
