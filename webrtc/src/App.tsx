import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Container, Typography, Button, Stack, useTheme } from '@mui/material';
import api from './components/Utils/apiClient';
import LawyerShowcase from './components/Client/Lawyers/LawyerShowcase';
import PublicNav from './components/Misc/PublicNav';
import StatusLink from './components/Status/StatusLink';

/** Landing page: redirects signed-in users by role; otherwise a single screen with the
 *  brand, Log in / Sign up, and the lawyer listings. */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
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
    <Box sx={{ bgcolor: 'brand.desk', minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <PublicNav />

      <Container maxWidth="lg" component="main" sx={{ flex: 1, py: { xs: 5, md: 8 } }}>
        <Box sx={{ textAlign: 'center', maxWidth: 720, mx: 'auto', mb: { xs: 4, md: 6 } }}>
          <Typography
            component="h1"
            sx={{
              fontFamily: 'system-ui, -apple-system, Helvetica, Arial, sans-serif',
              fontWeight: 600,
              letterSpacing: '-0.03em',
              fontSize: 'clamp(2.3rem, 7vw, 4.5rem)',
              lineHeight: 1.05,
              mb: 2,
            }}
          >
            MoreInLaw
          </Typography>
          <Typography
            sx={{
              fontFamily: '"Cormorant Garamond", Georgia, serif',
              fontSize: 'clamp(1.1rem, 2.2vw, 1.5rem)',
              color: 'text.secondary',
              lineHeight: 1.5,
              mb: 3,
            }}
          >
            Verified counsel and court-ready document drafting, in one private workspace.
          </Typography>
          <Stack direction="row" spacing={1.5} sx={{ justifyContent: 'center' }}>
            <Button variant="contained" onClick={() => navigate('/login')} sx={{ borderRadius: 999, px: 4, minHeight: 44, fontWeight: 600 }}>
              Log In
            </Button>
            <Button variant="outlined" onClick={() => navigate('/signup')} sx={{ borderRadius: 999, px: 4, minHeight: 44, fontWeight: 600 }}>
              Sign Up
            </Button>
          </Stack>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 1.5 }}>
          <Typography variant="overline" sx={{ color: 'primary.main' }}>
            Verified lawyers
          </Typography>
          <Button onClick={() => navigate('/lawyers')} sx={{ textTransform: 'none', fontWeight: 600 }}>
            See all lawyers →
          </Button>
        </Box>
        <LawyerShowcase />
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
            <Box sx={{ flex: 1 }} />
            <StatusLink color={theme.palette.text.secondary} />
          </Box>
        </Container>
      </Box>
    </Box>
  );
}

export default App;
