import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Toolbar,
  Box,
  Container,
  Button,
  Stack,
  IconButton,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Divider,
  useTheme,
  useMediaQuery,
  alpha,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import AndroidIcon from '@mui/icons-material/Android';
import Logomark from './Logomark';
import { ANDROID_APP_URL } from '../../config/androidApp';
import { useTokenState } from '../States/AuthStates';
import { ROLE_HOME } from '../Auth/loginPolicy';
import { useBrandingState } from '../States/BrandingState';
import { topBarBackground } from '../Landing/landingHero';

// Android's own brand green, so the badge reads as "Android" before the words do.
const ANDROID_GREEN = '#3DDC84';

/** Store-style download badge; black on any bar colour, like the official store badges. */
function AndroidBadge({ fullWidth = false }: { fullWidth?: boolean }) {
  return (
    <Button
      component="a"
      href={ANDROID_APP_URL}
      // Drive answers a request carrying a Referer with its "too large to scan for viruses"
      // page instead of the file; without one the download starts at once.
      referrerPolicy="no-referrer"
      data-testid="android-app-badge"
      fullWidth={fullWidth}
      sx={{
        minHeight: 40,
        pl: 1.25,
        pr: 1.75,
        py: 0.5,
        gap: 1,
        justifyContent: fullWidth ? 'flex-start' : 'center',
        borderRadius: '10px',
        textTransform: 'none',
        textAlign: 'left',
        color: '#fff',
        bgcolor: '#000',
        border: `1px solid ${alpha('#fff', 0.28)}`,
        transition: 'border-color 160ms ease',
        '&:hover': { bgcolor: '#000', borderColor: ANDROID_GREEN },
        '&.Mui-focusVisible': { outline: `2px solid ${ANDROID_GREEN}`, outlineOffset: 2 },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      }}
    >
      <AndroidIcon sx={{ fontSize: 24, color: ANDROID_GREEN }} />
      <Box component="span" sx={{ display: 'flex', flexDirection: 'column', gap: '1px' }}>
        <Box component="span" sx={{ fontSize: '0.58rem', fontWeight: 500, lineHeight: 1, letterSpacing: '0.1em', textTransform: 'uppercase', opacity: 0.8 }}>
          Get the
        </Box>{' '}
        <Box component="span" sx={{ fontSize: '0.92rem', fontWeight: 600, lineHeight: 1.1 }}>
          Android app
        </Box>
      </Box>
    </Button>
  );
}

/**
 * The landing page's own sticky nav (App.tsx), lifted out so other public
 * pages reached directly from it — `/organizations` — can carry the exact same
 * bar instead of inventing separate chrome.
 */
export default function PublicNav() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Subscribed, not read once: a sign-in that lands while this bar is on
  // screen (MoreInLaw - Offline's bridge can sign in on any public page) must swap Log In
  // for the account at once, or a signed-in user is told to log in.
  const accessToken = useTokenState((s) => s.accessToken);
  const authContext = useTokenState((s) => s.authContext);
  const accountHome = accessToken && authContext ? ROLE_HOME[authContext] : null;

  const bannerImage = useBrandingState((s) => s.branding.banner_image_data_url);
  // Over the Host's image the bar is dark, so its text and buttons switch to the on-dark colour.
  // `brand` is absent under a bare MUI theme (some tests); the image path then falls back to white.
  const onDark = theme.palette.brand?.onDark ?? '#fff';
  const ink = bannerImage ? onDark : theme.palette.text.primary;
  const linkInk = bannerImage ? alpha(onDark, 0.85) : 'text.secondary';
  const outlinedSx = bannerImage ? { color: onDark, borderColor: alpha(onDark, 0.7), '&:hover': { borderColor: onDark, bgcolor: alpha(onDark, 0.12) } } : {};

  return (
    <>
      <AppBar
        position="sticky"
        elevation={0}
        data-testid="public-nav"
        sx={
          bannerImage
            ? { background: topBarBackground(theme, bannerImage), color: onDark, borderBottom: '1px solid', borderColor: alpha(onDark, 0.18) }
            : {
                bgcolor: (t) => alpha(t.palette.background.default, 0.86),
                backdropFilter: 'blur(8px)',
                borderBottom: '1px solid',
                borderColor: 'divider',
              }
        }
      >
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ justifyContent: 'space-between', minHeight: { xs: 60, md: 68 } }}>
            <Box sx={{ cursor: 'pointer' }} onClick={() => navigate('/')}>
              <Logomark color={ink} />
            </Box>

            {isMobile ? (
              // Keep the Log In pill visible in the bar; hamburger opens the nav links.
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                {accountHome ? (
                  <Button
                    variant="contained"
                    onClick={() => navigate(accountHome)}
                    sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.72rem', letterSpacing: '0.06em', borderRadius: 999, px: 2, minHeight: 40 }}
                  >
                    My account
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outlined"
                      onClick={() => navigate('/signup')}
                      sx={{ ...outlinedSx, textTransform: 'uppercase', fontWeight: 600, fontSize: '0.72rem', letterSpacing: '0.06em', borderRadius: 999, px: 2, minHeight: 40 }}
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
                  </>
                )}
                <IconButton aria-label="Open menu" onClick={() => setDrawerOpen(true)} sx={{ color: ink }}>
                  <MenuIcon />
                </IconButton>
              </Stack>
            ) : (
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Button onClick={() => navigate('/organizations')} sx={{ color: linkInk, textTransform: 'uppercase', fontWeight: 500, fontSize: '0.78rem', letterSpacing: '0.08em' }}>
                  Organizations
                </Button>
                <AndroidBadge />
                {accountHome ? (
                  <Button
                    variant="contained"
                    onClick={() => navigate(accountHome)}
                    sx={{ textTransform: 'uppercase', fontWeight: 600, fontSize: '0.78rem', letterSpacing: '0.08em', borderRadius: 999, px: 2.5 }}
                  >
                    My account
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outlined"
                      onClick={() => navigate('/signup')}
                      sx={{ ...outlinedSx, textTransform: 'uppercase', fontWeight: 600, fontSize: '0.78rem', letterSpacing: '0.08em', borderRadius: 999, px: 2.5 }}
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
                  </>
                )}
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
            <ListItem disablePadding>
              <ListItemButton onClick={() => { setDrawerOpen(false); navigate('/organizations'); }}>
                <ListItemText primary="Organizations" />
              </ListItemButton>
            </ListItem>
            <ListItem disablePadding>
              <ListItemButton onClick={() => { setDrawerOpen(false); navigate('/about'); }}>
                <ListItemText primary="About" />
              </ListItemButton>
            </ListItem>
          </List>
          <Box sx={{ px: 2, pt: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
            {accountHome ? (
              <Button fullWidth variant="contained" onClick={() => { setDrawerOpen(false); navigate(accountHome); }} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 999 }}>
                My account
              </Button>
            ) : (
              <>
                <Button fullWidth variant="outlined" onClick={() => { setDrawerOpen(false); navigate('/signup'); }} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 999 }}>
                  Sign Up
                </Button>
                <Button fullWidth variant="contained" onClick={() => { setDrawerOpen(false); navigate('/login'); }} sx={{ textTransform: 'none', fontWeight: 600, borderRadius: 999 }}>
                  Log In
                </Button>
              </>
            )}
            <AndroidBadge fullWidth />
          </Box>
        </Box>
      </Drawer>
    </>
  );
}
