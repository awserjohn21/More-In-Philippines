// Draws how far a refund payment has got toward its confirmations, one segment per confirmation
// needed. It is shown to the client and the lawyer while the network confirms a refund. A bar
// that stays empty or full when the number says otherwise is what a user would report. This runs
// when either opens a refund the network has started confirming.

import { Box } from '@mui/material';

/** `required` can be null for a refund read from a server that has not written it yet; the bar
 *  then assumes the usual three rather than drawing nothing. */
export default function RefundConfirmations({ confirmations, required }: { confirmations: number; required: number | null }) {
  const total = Math.max(1, required ?? 3);
  const done = Math.min(Math.max(confirmations, 0), total);
  return (
    <Box
      role="img"
      aria-label={`${done} of ${total} confirmations`}
      sx={{ display: 'flex', gap: 0.75 }}
    >
      {Array.from({ length: total }, (_, i) => (
        <Box
          key={i}
          sx={{ flex: 1, height: 8, borderRadius: '4px', bgcolor: i < done ? 'primary.main' : 'action.disabledBackground' }}
        />
      ))}
    </Box>
  );
}
