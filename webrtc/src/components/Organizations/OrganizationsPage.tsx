// The public Organizations page: a banner with the title, then the organizations this firm has
// verified, a short note on what verified means, and every other organization listed here.
// This runs when someone opens Organizations from the top bar. It goes wrong as a blank page or
// an alert saying the organizations could not load (the list is fetched in the section below).

import { Box, Container, Typography } from '@mui/material';
import PublicNav from '../Misc/PublicNav';
import OrganizationShowcase from '../Landing/OrganizationShowcase';

export default function OrganizationsPage() {
  return (
    <>
      <PublicNav />
      <Box
        component="main"
        sx={{
          // Literal fallback for a bare test theme without the brand palette group.
          bgcolor: (t) => t.palette.brand?.desk ?? '#E2D2BF',
          minHeight: '100vh',
          pb: { xs: 5, md: 7 },
        }}
      >
        <Box
          sx={{
            color: '#fff',
            pt: { xs: 5, md: 7 },
            // Room for the stat strip, which the showcase pulls up over this banner.
            pb: { xs: 9, md: 11 },
            background: (t) =>
              `radial-gradient(circle at 85% 20%, rgba(232,183,48,0.28), transparent 45%), linear-gradient(120deg, ${t.palette.brand?.sidebar ?? t.palette.primary.dark}, ${t.palette.primary.main})`,
          }}
        >
          <Container maxWidth="lg">
            <Typography variant="overline" sx={{ display: 'block', mb: 0.75, color: '#E8B730', letterSpacing: 2 }}>
              Directory
            </Typography>
            <Typography
              component="h1"
              sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: { xs: '2.5rem', md: '3.25rem' }, lineHeight: 1.1, mb: 1.5 }}
            >
              Organizations
            </Typography>
            <Typography sx={{ maxWidth: 560, lineHeight: 1.7, opacity: 0.88 }}>
              Law offices and legal aid groups that run their own portal on this platform, and which firms have verified them.
            </Typography>
          </Container>
        </Box>
        <Container maxWidth="lg" sx={{ mt: { xs: -6, md: -7 } }}>
          <OrganizationShowcase />
        </Container>
      </Box>
    </>
  );
}
