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
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import Logomark from './Logomark';
import { goToAnchor } from './anchorNav';
import { useTokenState } from '../States/AuthStates';
import { ROLE_HOME } from '../Auth/loginPolicy';

const NAV_LINKS = [
  { label: 'Counsel', anchor: '#counsel' },
  { label: 'Principles', anchor: '#product' },
  { label: 'How It Works', anchor: '#how' },
];

/**
 * The landing page's own sticky nav (App.tsx), lifted out so other public
 * pages reached directly from it — `/lawyers` — can carry the exact same
 * bar instead of inventing separate chrome. Section links (Counsel/
 * Principles/How It Works) resolve via `goToAnchor`, which scrolls in
 * place on the landing page itself or navigates to `/` first from
 * anywhere else.
 */
export default function PublicNav() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Subscribed, not read once: a sign-in that lands while this bar is on
  // screen (MIL - Offline's bridge signs in on `/lawyers`) must swap Log In
  // for the account at once, or a signed-in user is told to log in.
  const accessToken = useTokenState((s) => s.accessToken);
  const authContext = useTokenState((s) => s.authContext);
  const accountHome = accessToken && authContext ? ROLE_HOME[authContext] : null;

  const goAnchor = (anchor: string) => {
    setDrawerOpen(false);
    goToAnchor(navigate, anchor);
  };

  return (
    <>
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
                  </>
                )}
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
                  For Organizations
                </Button>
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
                <ListItemText primary="For Organizations" />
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
          </Box>
        </Box>
      </Drawer>
    </>
  );
}
