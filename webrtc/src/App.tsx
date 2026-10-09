import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Container, Typography, Button, Stack, useTheme } from '@mui/material';
import api from './components/Utils/apiClient';
import LawyerShowcase from './components/Client/Lawyers/LawyerShowcase';
import PublicNav from './components/Misc/PublicNav';
import StatusLink from './components/Status/StatusLink';
import { useBrandingState, useProductName } from './components/States/BrandingState';

// Below this height the page scrolls rather than squeezing the lawyer row.
const ONE_SCREEN = '@media (min-height: 600px) and (min-width: 600px)';

/** Landing page: redirects signed-in users by role; otherwise one screen, no scroll, with the
 *  Host's own logo and name, Log in / Sign up, and the lawyer listings. */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
  const productName = useProductName();
  const welcomeLine = useBrandingState((s) => s.branding.welcome_line);
  const logo = useBrandingState((s) => s.branding.logo_data_url);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        // `replace`: a signed-in user only passes through this page. Pushed,
        // it stays one step back, and stepping back onto it redirects forward
        // again, so back could never leave the portal. Inside MIL - Offline
        // that trapped its close button too, which was `history.back()`.
        if (role === 'lawyer') navigate('/admin/dashboard', { replace: true });
        else navigate('/home', { replace: true });
      } catch {
        // no valid session — stay on landing page
      } finally {
        setChecking(false);
      }
    };
    checkSession();
  }, [navigate]);

  if (checking) return null;

  return (
    <Box
      sx={{
        bgcolor: 'brand.desk',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        [ONE_SCREEN]: { height: '100dvh', overflow: 'hidden' },
      }}
    >
      <PublicNav />

      <Container
        maxWidth="lg"
        component="main"
        sx={{
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: { xs: 3, md: 3.5 },
          py: { xs: 3, md: 3 },
          // Last resort on short screens: the middle scrolls, the footer is never clipped.
          overflowY: 'auto',
        }}
      >
        <Box sx={{ textAlign: 'center', maxWidth: 720, mx: 'auto' }}>
          {logo && (
            <Box
              component="img"
              src={logo}
              alt=""
              sx={{ display: 'block', mx: 'auto', mb: 1.5, maxHeight: { xs: 44, md: 56 }, maxWidth: 240, objectFit: 'contain' }}
            />
          )}
          <Typography
            variant="h1"
            sx={{ fontSize: 'clamp(2.2rem, 5.5vw, 3.6rem)', lineHeight: 1.05, letterSpacing: '-0.01em', color: 'text.primary', mb: 1.5 }}
          >
            {productName}
          </Typography>
          {welcomeLine && (
            <Typography sx={{ fontSize: 'clamp(1.05rem, 2vw, 1.25rem)', color: 'text.secondary', lineHeight: 1.5, mb: 2.5 }}>
              {welcomeLine}
            </Typography>
          )}
          <Stack direction="row" spacing={1.5} sx={{ justifyContent: 'center' }}>
            <Button variant="contained" onClick={() => navigate('/login')} sx={{ borderRadius: 999, px: 4, minHeight: 44, fontWeight: 600 }}>
              Log In
            </Button>
            <Button variant="outlined" onClick={() => navigate('/signup')} sx={{ borderRadius: 999, px: 4, minHeight: 44, fontWeight: 600 }}>
              Sign Up
            </Button>
          </Stack>
        </Box>

        <Box component="section" aria-labelledby="landing-lawyers">
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography
              id="landing-lawyers"
              component="h2"
              variant="overline"
              sx={{ color: 'primary.main', fontSize: '0.8rem', borderLeft: '3px solid', borderColor: 'brand.gold', pl: 1, lineHeight: 1.6 }}
            >
              Verified lawyers
            </Typography>
            <Button onClick={() => navigate('/lawyers')} sx={{ textTransform: 'none', fontWeight: 600, minHeight: 44 }}>
              See all lawyers →
            </Button>
          </Box>
          <LawyerShowcase />
        </Box>
      </Container>

      <Box component="footer" sx={{ borderTop: '1px solid', borderColor: 'divider', py: 2 }}>
        <Container maxWidth="lg">
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <Typography
              component="a"
              href="/privacy"
              variant="caption"
              sx={{
                color: 'text.secondary',
                textDecoration: 'underline',
                textUnderlineOffset: 2,
                '&:hover': { color: 'primary.main' },
              }}
            >
              Privacy
            </Typography>
            <Typography
              component="a"
              href="/about"
              variant="caption"
              sx={{
                color: 'text.secondary',
                textDecoration: 'underline',
                textUnderlineOffset: 2,
                '&:hover': { color: 'primary.main' },
              }}
            >
              About
            </Typography>
            <Box sx={{ flex: 1 }} />
            <StatusLink color={theme.palette.text.secondary} />
          </Box>
        </Container>
      </Box>
    </Box>
  );
}

export default App;
