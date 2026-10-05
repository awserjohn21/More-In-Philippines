import type { ReactNode } from 'react';
import { Box, type SxProps, type Theme } from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';

const VERIFIED_BLUE = '#1D9BF0';

/**
 * Wraps an avatar and, when `verified`, overlaps a blue check on its
 * bottom-right, the way social apps mark a verified account. Pass `verified`
 * only from a known `approval_status === 'approved'`, never a guess: the check
 * tells clients a reviewer approved this lawyer's registration.
 */
export default function VerifiedBadge({
  verified,
  avatarSize,
  sx,
  children,
}: {
  verified: boolean;
  avatarSize: number;
  sx?: SxProps<Theme>;
  children: ReactNode;
}) {
  const size = Math.max(14, Math.round(avatarSize * 0.32));
  return (
    // Spacing goes on this wrapper via `sx`, not on the avatar: a margin on the
    // avatar would push the check off its edge.
    <Box sx={[{ position: 'relative', display: 'inline-flex', flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {children}
      {verified && (
        <Box
          role="img"
          aria-label="Verified lawyer"
          sx={{
            position: 'absolute',
            right: 0,
            bottom: 0,
            width: size,
            height: size,
            borderRadius: '50%',
            bgcolor: VERIFIED_BLUE,
            color: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            // The ring keeps the check legible over any photo or initials disc.
            boxShadow: (theme) => `0 0 0 2px ${theme.palette.background.paper}`,
          }}
        >
          <CheckRoundedIcon sx={{ fontSize: size * 0.75 }} />
        </Box>
      )}
    </Box>
  );
}
