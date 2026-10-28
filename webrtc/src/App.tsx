import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Container, Typography, Button, Stack, useTheme, alpha, darken } from '@mui/material';
import api from './components/Utils/apiClient';
import LawyerShowcase from './components/Client/Lawyers/LawyerShowcase';
import PublicNav from './components/Misc/PublicNav';
import Logomark from './components/Misc/Logomark';
import StatusLink from './components/Status/StatusLink';
import AndroidIcon from '@mui/icons-material/Android';
import { ANDROID_APP_URL } from './config/androidApp';

// Android's own brand green, so the badge reads as "Android" before the words do.
const ANDROID_GREEN = '#3DDC84';
import { useBrandingState, useProductName } from './components/States/BrandingState';

// Below this height the page scrolls rather than squeezing the lawyer row.
const ONE_SCREEN = '@media (min-height: 600px) and (min-width: 600px)';

/** Landing page: redirects signed-in users by role; otherwise one screen, no scroll. Three bands:
 *  a hero in the Host's sidebar/accent colours, the lawyer listings, and a dark footer. */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
  const productName = useProductName();
  const welcomeLine = useBrandingState((s) => s.branding.welcome_line);
  const logo = useBrandingState((s) => s.branding.logo_data_url);
  const [checking, setChecking] = useState(true);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        // `replace`: a signed-in user only passes through this page. Pushed,
        // it stays one step back, and stepping back onto it redirects forward
        // again, so back could never leave the portal. Inside MoreInLaw - Offline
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

  const { brand, primary } = theme.palette;
  const onDark = brand.onDark;
  const dim = alpha(onDark, 0.72);
  // Every stop derives from the Host's sidebar/accent tokens, so a rebrand restyles the page.
  const deepest = darken(brand.sidebar, 0.35);
  const heroBg = [
    `radial-gradient(120% 110% at 18% 0%, ${alpha(primary.main, 0.38)} 0%, transparent 60%)`,
    `radial-gradient(140% 120% at 20% 0%, ${brand.sidebar} 0%, ${darken(brand.sidebar, 0.12)} 55%, ${deepest} 100%)`,
  ].join(', ');
  const focusOnDark = { outline: `2px solid ${onDark}`, outlineOffset: 2 };
  const footerLink = {
    color: dim,
    textDecoration: 'underline',
    textUnderlineOffset: 3,
    display: 'inline-flex',
    alignItems: 'center',
    minHeight: 44,
    px: 0.5,
    fontSize: '0.8rem',
    '&:hover': { color: brand.goldBright },
    '&:focus-visible': { ...focusOnDark, color: brand.goldBright },
  };
  const ctaBase = {
    borderRadius: 999,
    px: 4,
    minHeight: 44,
    fontWeight: 600,
    transition: 'transform 160ms ease, box-shadow 160ms ease, background-color 160ms ease',
    '&:hover': { transform: 'translateY(-1px)' },
    '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
  };

  return (
    <Box
      sx={{
        bgcolor: 'brand.desk',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        // Collapsed: exactly one screen. Expanded: the page may grow and scroll.
        [ONE_SCREEN]: expanded ? {} : { height: '100dvh', overflow: 'hidden' },
      }}
    >
      <Box component="header">
        <PublicNav />
      </Box>

      <Box component="main" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        <Box
          data-testid="landing-hero"
          sx={{
            flex: '1 1 auto',
            minHeight: 0,
            background: heroBg,
            color: onDark,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            textAlign: 'center',
            px: 2,
            py: { xs: 4, md: 2 },
            // Last resort on short screens: the hero scrolls, the other bands are never clipped.
            overflowY: 'auto',
            position: 'relative',
            // Faint dot texture, faded toward the edges; decorative only.
            '&::before': {
              content: '""',
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              backgroundImage: `radial-gradient(${alpha(onDark, 0.09)} 1px, transparent 1px)`,
              backgroundSize: '22px 22px',
              maskImage: 'radial-gradient(70% 70% at 50% 45%, #000 0%, transparent 100%)',
              WebkitMaskImage: 'radial-gradient(70% 70% at 50% 45%, #000 0%, transparent 100%)',
            },
          }}
        >
          <Box sx={{ maxWidth: 720, mx: 'auto', position: 'relative' }}>
            {logo && (
              <Box
                component="img"
                src={logo}
                alt=""
                sx={{ display: 'block', mx: 'auto', mb: 1.5, maxHeight: { xs: 44, md: 52 }, maxWidth: 240, objectFit: 'contain' }}
              />
            )}
            <Typography
              variant="h1"
              sx={{ fontSize: 'clamp(2.2rem, 5.5vw, 3.6rem)', lineHeight: 1.05, letterSpacing: '-0.01em', color: onDark, mb: 1.25 }}
            >
              {productName}
            </Typography>
            <Box
              aria-hidden
              sx={{
                width: 72,
                height: 3,
                mx: 'auto',
                mb: 1.5,
                borderRadius: 2,
                background: `linear-gradient(90deg, transparent, ${brand.goldBright}, transparent)`,
              }}
            />
            {welcomeLine && (
              <Typography sx={{ fontSize: 'clamp(1.05rem, 2vw, 1.25rem)', color: dim, lineHeight: 1.5, mb: 2 }}>
                {welcomeLine}
              </Typography>
            )}
            <Stack direction="row" spacing={1.5} sx={{ justifyContent: 'center' }}>
              <Button
                variant="contained"
                onClick={() => navigate('/login')}
                sx={{
                  ...ctaBase,
                  bgcolor: brand.goldBright,
                  color: theme.palette.getContrastText(brand.goldBright),
                  boxShadow: `0 6px 20px ${alpha(brand.goldBright, 0.28)}`,
                  '&:hover': { bgcolor: alpha(brand.goldBright, 0.88), transform: 'translateY(-1px)', boxShadow: `0 8px 24px ${alpha(brand.goldBright, 0.36)}` },
                  '&.Mui-focusVisible': focusOnDark,
                }}
              >
                Log In
              </Button>
              <Button
                variant="outlined"
                onClick={() => navigate('/signup')}
                sx={{
                  ...ctaBase,
                  color: onDark,
                  borderColor: alpha(onDark, 0.7),
                  '&:hover': { borderColor: onDark, bgcolor: alpha(onDark, 0.1), transform: 'translateY(-1px)' },
                  '&.Mui-focusVisible': focusOnDark,
                }}
              >
                Sign Up
              </Button>
            </Stack>
          </Box>
        </Box>

        <Box
          component="section"
          aria-labelledby="landing-lawyers"
          sx={{
            flex: '0 0 auto',
            bgcolor: 'brand.band',
            borderBottom: '1px solid',
            borderColor: 'divider',
            // Soft shadow where the hero ends, so the band reads as a separate layer.
            boxShadow: `inset 0 8px 12px -10px ${alpha(theme.palette.common.black, 0.25)}`,
            py: { xs: 2, md: 1.5 },
          }}
        >
          <Container maxWidth="lg">
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 0.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1.5, borderLeft: '3px solid', borderColor: 'brand.gold', pl: 1 }}>
                <Typography
                  id="landing-lawyers"
                  component="h2"
                  variant="overline"
                  sx={{ color: 'primary.main', fontSize: '0.8rem', lineHeight: 1.6 }}
                >
                  Verified lawyers
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Log in to book a consultation
                </Typography>
              </Box>
              <Button
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                aria-controls="landing-lawyer-list"
                sx={{ textTransform: 'none', fontWeight: 600, minHeight: 44 }}
              >
                {expanded ? 'Show fewer' : 'Show all lawyers'}
              </Button>
            </Box>
            <LawyerShowcase expanded={expanded} id="landing-lawyer-list" />
          </Container>
        </Box>
      </Box>

      <Box component="footer" sx={{ bgcolor: deepest, color: dim, flex: '0 0 auto', pt: { xs: 2.5, md: 1.25 }, pb: { xs: 1, md: 1.25 } }}>
        <Container maxWidth="lg">
          <Box
            sx={{
              display: 'grid',
              alignItems: 'center',
              // Phones stack brand, badge and links; from md the badge sits centred between them,
              // and the equal outer columns keep it centred whatever the brand and links measure.
              gridTemplateColumns: { xs: '1fr', md: '1fr auto 1fr' },
              rowGap: 2,
              columnGap: 3,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
              <Logomark color={onDark} />
              <Typography variant="caption" sx={{ color: dim }}>
                © All rights reserved
              </Typography>
            </Box>
            <Box
              sx={{
                justifySelf: { xs: 'start', md: 'center' },
                display: 'flex',
                flexDirection: 'column',
                alignItems: { xs: 'flex-start', md: 'center' },
                gap: 0.75,
              }}
            >
            <Button
              component="a"
              href={ANDROID_APP_URL}
              aria-describedby="android-download-note"
              // Drive answers a request carrying a Referer with its "too large to scan for viruses"
              // page instead of the file; without one the download starts at once.
              referrerPolicy="no-referrer"
              // The outline marks focus; the pulsing focus ripple turns the black badge a muddy grey.
              disableFocusRipple
              sx={{
                minHeight: { xs: 52, md: 46 },
                pl: 1.75,
                pr: 2.25,
                py: 0.5,
                gap: 1.25,
                borderRadius: '14px',
                textTransform: 'none',
                textAlign: 'left',
                color: '#fff',
                bgcolor: '#000',
                // The footer is nearly black itself; a lighter edge keeps the badge from sinking into it.
                border: `1px solid ${alpha(onDark, 0.4)}`,
                transition: 'transform 160ms ease, border-color 160ms ease',
                '&:hover': { bgcolor: '#000', borderColor: ANDROID_GREEN, transform: 'translateY(-1px)' },
                '&.Mui-focusVisible': focusOnDark,
                '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
              }}
            >
              <AndroidIcon sx={{ fontSize: { xs: 30, md: 26 }, color: ANDROID_GREEN }} />
              <Box component="span" sx={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <Box
                  component="span"
                  sx={{ fontSize: '0.62rem', fontWeight: 500, lineHeight: 1, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.8 }}
                >
                  Get the
                </Box>{' '}
                <Box component="span" sx={{ fontSize: { xs: '1.125rem', md: '1rem' }, fontWeight: 600, lineHeight: 1.1, letterSpacing: '-0.005em' }}>
                  Android app
                </Box>
              </Box>
            </Button>
            {/* Chrome asks before saving any APK and no site can turn that off; saying so keeps its
                "File might be harmful" prompt from looking like a failure. */}
            <Typography id="android-download-note" variant="caption" sx={{ color: dim, fontSize: '0.72rem', lineHeight: 1.3 }}>
              {'Your browser may ask you to confirm. Tap "Download anyway".'}
            </Typography>
            </Box>
            <Box
              component="nav"
              aria-label="Footer"
              sx={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: { xs: 'flex-start', md: 'flex-end' },
                gap: 1.5,
                flexWrap: 'wrap',
                // Each link is a 44px touch target with its text centred in it. Pulling the row out to the
                // text edges lines it up with the logo, and on phones pulling it up evens the gap below
                // the badge with the gap above it.
                mx: -0.5,
                mt: { xs: -1.5, md: 0 },
              }}
            >
              <Typography component="a" href="/about" sx={footerLink}>
                About
              </Typography>
              <Typography component="a" href="/privacy" sx={footerLink}>
                Privacy
              </Typography>
              <Box
                sx={{
                  '& button': { minHeight: 44, px: 0.5, fontSize: '0.8rem', textDecoration: 'underline', textUnderlineOffset: '3px' },
                  '& button:hover': { color: `${brand.goldBright} !important` },
                  '& button.Mui-focusVisible': { ...focusOnDark, color: brand.goldBright },
                }}
              >
                <StatusLink color={dim} />
              </Box>
            </Box>
          </Box>
        </Container>
      </Box>
    </Box>
  );
}

export default App;
