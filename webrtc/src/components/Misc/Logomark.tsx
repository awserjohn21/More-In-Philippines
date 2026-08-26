import { Box, Typography } from '@mui/material';
import BalanceIcon from '@mui/icons-material/Balance';

/** MIL - Online brand mark — icon + wordmark, used by both the public landing
 *  page nav (App.tsx) and any other page that wants that same nav treatment
 *  (e.g. `/lawyers`, reached directly from the landing page's nav link). */
export default function Logomark({ color }: { color: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <BalanceIcon sx={{ color, fontSize: 28 }} />
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '1.25rem', color, letterSpacing: '0.02em' }}>
        AUTO DRAFTER
      </Typography>
    </Box>
  );
}
