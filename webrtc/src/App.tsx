import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Toolbar,
  Box,
  Container,
  Typography,
  Button,
  Stack,
  Card,
  CardContent,
  IconButton,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Divider,
  useTheme,
  useMediaQuery,
} from '@mui/material';
import BalanceIcon from '@mui/icons-material/Balance';
import MenuIcon from '@mui/icons-material/Menu';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import VolunteerActivismOutlinedIcon from '@mui/icons-material/VolunteerActivismOutlined';
import GavelOutlinedIcon from '@mui/icons-material/GavelOutlined';
import api from './components/Utils/apiClient';
import CounselCarousel from './components/Client/Lawyers/CounselCarousel';

const NAV_LINKS = [
  { label: 'Counsel', anchor: '#counsel' },
  { label: 'Principles', anchor: '#product' },
  { label: 'How It Works', anchor: '#how' },
];

const PILLARS = [
  {
    icon: FactCheckOutlinedIcon,
    accent: 'info' as const,
    title: 'Truth',
    body: "Drafts assemble from your firm's own vetted templates and matter data — no invented facts, every source traceable.",
  },
  {
    icon: VolunteerActivismOutlinedIcon,
    accent: 'gold' as const,
    title: 'Fairness',
    body: 'The application is free forever. Clients collaborate, review, and sign — no paywall between them and their counsel.',
  },
  {
    icon: GavelOutlinedIcon,
    accent: 'success' as const,
    title: 'Justice',
    body: 'Affidavits, pleadings, and filings generated to court-ready format — reviewed by counsel before anything leaves the office.',
  },
];

const STEPS = [
  {
    n: '01',
    title: 'Intake',
    body: 'The client submits matter details through a guided, plain-language intake — no legalese required.',
  },
  {
    n: '02',
    title: 'Auto-draft',
    body: "MIL - Online assembles affidavits, pleadings, and filings from your firm's templates — in minutes, not days.",
  },
  {
    n: '03',
    title: 'Review & file',
    body: 'Counsel reviews, refines, and files — with the client collaborating in one shared, privileged workspace.',
  },
];

// ── Type scale (I/O-inspired "Bold" preset) ───────────────────────────────
// Oversized display hero, tight leading. Tunable: to dial back to the
// "moderate bump" preset, shrink HERO_H1 to clamp(2.4rem,5vw,4rem)/lh 1.08,
// SECTION_H2 to clamp(1.8rem,4vw,2.6rem), and HERO min-height to ~72vh.
// Fluid via clamp(): mobile floor matches the mobile-context doc (H1 2.3rem,
// subhead ~1.05rem, H2 2rem at ≤640px), desktop stays the Bold I/O scale.
const HERO_H1_SIZE = 'clamp(2.3rem, 8vw, 6rem)';
const HERO_SUB_SIZE = 'clamp(1.05rem, 2.2vw, 1.6rem)';
const SECTION_H2_SIZE = 'clamp(2rem, 4vw, 3.2rem)';

/** Landing page: auto-redirects logged-in users by role; otherwise shows the
 *  public "choose your counsel" marketing storefront (main-dev Law brand). */
function App() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [checking, setChecking] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const checkSession = async () => {
      try {
        const resp = await api.get('/api/verify_bearer');
        const role = resp?.data?.role;
        if (role === 'lawyer') navigate('/admin/dashboard');
        else navigate('/home');
      } catch {
        // no valid session — stay on landing page
      } finally {
        setChecking(false);
      }
    };
    checkSession();
  }, [navigate]);

  if (checking) return null;

  const goAnchor = (anchor: string) => {
    setDrawerOpen(false);
    document.querySelector(anchor)?.scrollIntoView({ behavior: 'smooth' });
  };

  const onDark = theme.palette.background.default; // cream, for text on ink surfaces
  const onDarkDim = 'rgba(247,237,228,0.66)';
  const heroGradient =
    `radial-gradient(140% 120% at 20% 0%, ${theme.palette.practiceAreas.litigation} 0%, ${theme.palette.text.primary} 55%, #0B2530 100%)`;

  const Logomark = ({ color }: { color: string }) => (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <BalanceIcon sx={{ color, fontSize: 28 }} />
      <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '1.25rem', color, letterSpacing: '0.02em' }}>
        AUTO DRAFTER
      </Typography>
    </Box>
  );

  return (
    <Box sx={{ bgcolor: 'brand.desk', minHeight: '100vh' }}>
      {/* ── Sticky nav ─────────────────────────────────────────────── */}
      <AppBar
        position="sticky"
        elevation={0}
        sx={{
          bgcolor: 'rgba(247,237,228,0.86)',
          backdropFilter: 'blur(8px)',
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ justifyContent: 'space-between', minHeight: { xs: 60, md: 68 } }}>
            <Box sx={{ cursor: 'pointer' }} onClick={() => goAnchor('#counsel')}>
              <Logomark color={theme.palette.text.primary} />
            </Box>

            {isMobile ? (
              // Keep the Log In pill visible in the bar; hamburger opens the nav links.
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Button
                  variant="outlined"
                  onClick={() => navigate('/signup')}
                  sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.72rem', letterSpacing: '0.06em', borderRadius: 999, px: 2, minHeight: 40 }}
                >
                  Sign Up
                </Button>
                <Button
                  variant="contained"
                  onClick={() => navigate('/login')}
                  sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.72rem', letterSpacing: '0.06em', borderRadius: 999, px: 2, minHeight: 40 }}
                >
                  Log In
                </Button>
                <IconButton aria-label="Open menu" onClick={() => setDrawerOpen(true)} sx={{ color: 'text.primary' }}>
                  <MenuIcon />
                </IconButton>
              </Stack>
            ) : (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                {NAV_LINKS.map((l) => (
                  <Button key={l.label} onClick={() => goAnchor(l.anchor)} sx={{ color: 'text.secondary', textTransform: 'uppercase', fontWeight: 500, fontSize: '0.78rem', letterSpacing: '0.08em' }}>
                    {l.label}
                  </Button>
                ))}
                <Button onClick={() => navigate('/lawyers')} sx={{ color: 'text.secondary', textTransform: 'uppercase', fontWeight: 500, fontSize: '0.78rem', letterSpacing: '0.08em' }}>
                  Browse Attorneys
                </Button>
                <Button onClick={() => navigate('/admin')} sx={{ color: 'text.secondary', textTransform: 'uppercase', fontWeight: 500, fontSize: '0.78rem', letterSpacing: '0.08em' }}>
                  For firms
                </Button>
                <Button
                  variant="outlined"
                  onClick={() => navigate('/signup')}
                  sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.78rem', letterSpacing: '0.08em', borderRadius: 999, px: 2.5 }}
                >
                  Sign Up
                </Button>
                <Button
                  variant="contained"
                  onClick={() => navigate('/login')}
                  sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.78rem', letterSpacing: '0.08em', borderRadius: 999, px: 2.5 }}
                >
                  Log In
                </Button>
              </Stack>
            )}
          </Toolbar>
        </Container>
      </AppBar>

      <Drawer anchor="right" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <Box sx={{ width: 260, pt: 2 }} role="presentation">
          <Box sx={{ px: 2, pb: 1 }}>
            <Logomark color={theme.palette.text.primary} />
          </Box>
          <Divider />
          <List>
            {NAV_LINKS.map((l) => (
              <ListItem key={l.label} disablePadding>
                <ListItemButton onClick={() => goAnchor(l.anchor)}>
                  <ListItemText primary={l.label} />
                </ListItemButton>
              </ListItem>
            ))}
            <ListItem disablePadding>
              <ListItemButton onClick={() => { setDrawerOpen(false); navigate('/lawyers'); }}>
                <ListItemText primary="Browse Attorneys" />
              </ListItemButton>
            </ListItem>
            <ListItem disablePadding>
              <ListItemButton onClick={() => { setDrawerOpen(false); navigate('/admin'); }}>
                <ListItemText primary="For firms" />
              </ListItemButton>
            </ListItem>
          </List>
          <Box sx={{ px: 2, pt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Button fullWidth variant="outlined" onClick={() => { setDrawerOpen(false); navigate('/signup'); }} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 999 }}>
              Sign Up
            </Button>
            <Button fullWidth variant="contained" onClick={() => { setDrawerOpen(false); navigate('/login'); }} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 999 }}>
              Log In
            </Button>
          </Box>
        </Box>
      </Drawer>

      {/* ── Hero / counsel storefront (full-height, oversized display) ── */}
      <Box
        id="counsel"
        sx={{
          background: heroGradient,
          color: onDark,
          minHeight: { xs: 'auto', md: '92vh' },
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          pt: { xs: 8, md: 6 },
          pb: { xs: 7, md: 8 },
        }}
      >
        <Container maxWidth="lg">
          <Box sx={{ textAlign: 'center', maxWidth: 860, mx: 'auto', mb: { xs: 6, md: 9 } }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 2, mb: { xs: 2, md: 3 } }}>
              <Box sx={{ height: '1px', width: { xs: 24, md: 40 }, bgcolor: 'rgba(231,184,79,0.5)' }} />
              <Typography
                variant="overline"
                sx={{ color: 'brand.goldBright', fontSize: { xs: '0.8rem', md: '0.95rem' }, letterSpacing: '0.3em' }}
              >
                Justice · Truth · Fairness
              </Typography>
              <Box sx={{ height: '1px', width: { xs: 24, md: 40 }, bgcolor: 'rgba(231,184,79,0.5)' }} />
            </Box>
            <Typography
              component="h1"
              sx={{
                fontFamily: 'system-ui, -apple-system, Helvetica, Arial, sans-serif',
                fontWeight: 600,
                letterSpacing: '-0.03em',
                fontSize: HERO_H1_SIZE,
                lineHeight: 1.0,
                mb: { xs: 3, md: 4 },
              }}
            >
              Choose your counsel.
            </Typography>
            <Typography
              sx={{
                fontFamily: '"Cormorant Garamond", Georgia, serif',
                fontSize: HERO_SUB_SIZE,
                color: onDarkDim,
                lineHeight: 1.5,
                maxWidth: 640,
                mx: 'auto',
              }}
            >
              Book a virtual consultation with main-dev Law counsel — pick a specialist below,
              settle in Bitcoin, and get court-ready drafts in minutes.
            </Typography>
            <Button
              onClick={() => navigate('/lawyers')}
              sx={{ mt: { xs: 3, md: 4 }, color: onDark, textTransform: 'none', fontWeight: 600, borderRadius: 999, border: '1px solid', borderColor: 'rgba(247,237,228,0.4)', px: 3, minHeight: 44 }}
            >
              View all →
            </Button>
          </Box>

          <CounselCarousel />
        </Container>
      </Box>

      {/* ── Pillars ────────────────────────────────────────────────── */}
      <Box id="product" sx={{ bgcolor: 'brand.band', py: { xs: 8, md: 13 } }}>
        <Container maxWidth="lg">
          <Box sx={{ textAlign: 'center', mb: { xs: 5, md: 8 } }}>
            <Typography variant="overline" sx={{ color: 'primary.main', display: 'block', mb: 1.5 }}>
              What we stand on
            </Typography>
            <Typography variant="h2" sx={{ fontWeight: 600, fontSize: SECTION_H2_SIZE, lineHeight: 1.1 }}>
              Three principles, in every draft.
            </Typography>
          </Box>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
            {PILLARS.map(({ icon: Icon, accent, title, body }) => {
              const accentColor =
                accent === 'gold' ? theme.palette.brand.gold : theme.palette[accent].main;
              return (
                <Card key={title} elevation={0} sx={{ flex: 1, bgcolor: 'brand.card', borderRadius: 4 }}>
                  <CardContent sx={{ p: 4 }}>
                    <Box
                      sx={{
                        width: 48,
                        height: 48,
                        borderRadius: 2,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        bgcolor: `${accentColor}1F`,
                        mb: 2,
                      }}
                    >
                      <Icon sx={{ color: accentColor, fontSize: 26 }} />
                    </Box>
                    <Typography variant="h5" sx={{ fontWeight: 600, mb: 1 }}>
                      {title}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      {body}
                    </Typography>
                  </CardContent>
                </Card>
              );
            })}
          </Stack>
        </Container>
      </Box>

      {/* ── How it works ───────────────────────────────────────────── */}
      <Box id="how" sx={{ bgcolor: 'background.default', py: { xs: 8, md: 13 } }}>
        <Container maxWidth="lg">
          <Box sx={{ textAlign: 'center', mb: { xs: 5, md: 8 } }}>
            <Typography variant="overline" sx={{ color: 'primary.main', display: 'block', mb: 1.5 }}>
              How it works
            </Typography>
            <Typography variant="h2" sx={{ fontWeight: 600, fontSize: SECTION_H2_SIZE, lineHeight: 1.1 }}>
              From intake to filing, in three steps.
            </Typography>
          </Box>
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={3}>
            {STEPS.map((s) => (
              <Box key={s.n} sx={{ flex: 1 }}>
                <Typography
                  sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 700, fontSize: '2.8rem', color: 'primary.main', lineHeight: 1, mb: 1 }}
                >
                  {s.n}
                </Typography>
                <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
                  {s.title}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                  {s.body}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Container>
      </Box>

      {/* ── Footer ─────────────────────────────────────────────────── */}
      <Box sx={{ bgcolor: 'text.primary', color: onDark, py: { xs: 6, md: 8 } }}>
        <Container maxWidth="lg">
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={4} sx={{ justifyContent: 'space-between' }}>
            <Box sx={{ maxWidth: 320 }}>
              <Logomark color={onDark} />
              <Typography variant="body2" sx={{ color: onDarkDim, mt: 2, lineHeight: 1.7 }}>
                Document automation built for law firms. Free forever, built on NOSTR, paid over Lightning.
              </Typography>
            </Box>
            <Stack direction="row" spacing={6} sx={{ flexWrap: 'wrap' }}>
              <Box>
                <Typography variant="overline" sx={{ color: 'brand.goldBright', display: 'block', mb: 1.5 }}>
                  Explore
                </Typography>
                <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
                  <Button onClick={() => goAnchor('#product')} sx={{ color: onDarkDim, textTransform: 'none', p: 0, minWidth: 0 }}>Principles</Button>
                  <Button onClick={() => goAnchor('#counsel')} sx={{ color: onDarkDim, textTransform: 'none', p: 0, minWidth: 0 }}>Counsel</Button>
                  <Button onClick={() => goAnchor('#how')} sx={{ color: onDarkDim, textTransform: 'none', p: 0, minWidth: 0 }}>How It Works</Button>
                </Stack>
              </Box>
              <Box>
                <Typography variant="overline" sx={{ color: 'brand.goldBright', display: 'block', mb: 1.5 }}>
                  Access
                </Typography>
                <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
                  <Button onClick={() => navigate('/login')} sx={{ color: onDarkDim, textTransform: 'none', p: 0, minWidth: 0 }}>Log In</Button>
                  <Button onClick={() => navigate('/admin')} sx={{ color: onDarkDim, textTransform: 'none', p: 0, minWidth: 0 }}>For Firms</Button>
                </Stack>
              </Box>
            </Stack>
          </Stack>
          <Divider sx={{ my: 4, borderColor: 'rgba(247,237,228,0.14)' }} />
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <IconButton
              aria-label=""
              onClick={() => navigate('/misc')}
              size="small"
              sx={{ color: onDarkDim, p: 0.5, '&:hover': { color: 'brand.goldBright' } }}
            >
              <BalanceIcon fontSize="small" />
            </IconButton>
            <Typography variant="caption" sx={{ color: onDarkDim }}>
              © All rights reserved
            </Typography>
          </Box>
        </Container>
      </Box>
    </Box>
  );
}

export default App;
