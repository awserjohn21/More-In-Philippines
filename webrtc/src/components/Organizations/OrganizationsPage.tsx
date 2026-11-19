// The public Organizations page: a short header, then every organization listed on this platform,
// the ones this firm has verified, and a summary beside them. It widens with the screen.
// This runs when someone opens Organizations from the top bar. It goes wrong as a blank page or
// an alert saying the organizations could not load (the list is fetched in the section below).

import { Box, Typography } from '@mui/material';
import PublicNav from '../Misc/PublicNav';
import OrganizationShowcase, { WIDE } from '../Landing/OrganizationShowcase';

export default function OrganizationsPage() {
  return (
    <Box
      sx={{
        // Literal fallback for a bare test theme without the brand palette group.
        bgcolor: (t) => t.palette.brand?.desk ?? '#E2D2BF',
        minHeight: '100dvh',
      }}
    >
      <PublicNav />
      <Box
        component="main"
        sx={{
          // Lines up with the top bar (a 1200px container) on laptops; only big screens widen it.
          maxWidth: { xs: '100%', lg: 1200 },
          '@media (min-width: 1800px)': { maxWidth: 1600 },
          [WIDE]: { maxWidth: 2400 },
          mx: 'auto',
          px: { xs: 2, sm: 3 },
          pt: { xs: 2, md: 2.5 },
          pb: { xs: 4, md: 3 },
        }}
      >
        <Box
          component="header"
          sx={{
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            alignItems: { xs: 'flex-start', md: 'flex-end' },
            justifyContent: 'space-between',
            gap: { xs: 0.5, md: 3 },
            pb: 1.25,
            mb: { xs: 2.5, md: 3 },
            borderBottom: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Box>
            <Typography
              variant="overline"
              sx={{ display: 'block', lineHeight: 1.4, color: 'primary.main', fontSize: '0.65rem', letterSpacing: 1.4, fontWeight: 700 }}
            >
              Directory
            </Typography>
            <Typography
              component="h1"
              sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: { xs: '1.6rem', md: '1.85rem' }, lineHeight: 1.1, color: 'text.primary' }}
            >
              Organizations
            </Typography>
          </Box>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 440, fontSize: '0.8rem', lineHeight: 1.45, textAlign: { md: 'right' } }}>
            Law offices and legal aid groups that run their own portal on this platform, and which firms have verified them.
          </Typography>
        </Box>
        <OrganizationShowcase />
      </Box>
    </Box>
  );
}
