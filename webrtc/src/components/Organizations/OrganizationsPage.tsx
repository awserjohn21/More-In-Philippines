import { Box, Container, Typography } from '@mui/material';
import PublicNav from '../Misc/PublicNav';
import OrganizationShowcase from '../Landing/OrganizationShowcase';

/** Public organizations directory, reached from the nav's "Organizations" link. Same frame as
 *  `/lawyers`, which stays as its own route for MIL - Offline and the booking links. */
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
          py: { xs: 5, md: 7 },
        }}
      >
        <Container maxWidth="lg">
          <Box sx={{ mb: 4 }}>
            <Typography variant="overline" color="primary.main" sx={{ display: 'block', mb: 0.75 }}>
              Directory
            </Typography>
            <Typography
              component="h1"
              sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '2.25rem', color: 'text.primary', mb: 1 }}
            >
              Organizations
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 520, lineHeight: 1.7 }}>
              Law offices and legal aid groups that run their own portal on this platform.
            </Typography>
          </Box>
          <OrganizationShowcase grid />
        </Container>
      </Box>
    </>
  );
}
