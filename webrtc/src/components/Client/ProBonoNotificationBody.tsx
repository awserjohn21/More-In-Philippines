import { Box, Typography } from '@mui/material';

/**
 * Renders a `probono_approved` notification's body. The code itself is never in the
 * notification: it is shown in-app on the booking page after login. Tapping the row (see
 * `AppTopBar.tsx`'s `handleNotificationClick`) opens booking for the approving lawyer.
 */
export default function ProBonoNotificationBody({
  lawyerName,
  canBook,
}: {
  lawyerName: string | null;
  /** True when the row's tap can open booking (the body names the lawyer's id). */
  canBook: boolean;
}) {
  return (
    <Box>
      <Typography variant="caption" color="text.secondary">
        {lawyerName
          ? `Atty. ${lawyerName} approved your pro bono request.`
          : 'Your pro bono request was approved.'}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, opacity: 0.6 }}>
        {canBook ? 'Tap to book — your code is applied automatically' : 'Sign in to view your code when you book'}
      </Typography>
    </Box>
  );
}
