import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Toolbar,
  Typography,
  Button,
  Avatar,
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
import NotificationsIcon from '@mui/icons-material/Notifications';
import BalanceIcon from '@mui/icons-material/Balance';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';
import { clearChatCache } from '../Utils/chatCache';
import { clearMlsStateCache } from '../Utils/mlsStateCache';
import { resetSharedMlsEngine } from '../Utils/mlsEngineShared';
import { useThemeState } from '../States/ThemeState';

export type ClientTab = 'home' | 'consultations' | 'profile';

const TAB_ROUTES: Record<ClientTab, string> = {
  home: '/home',
  consultations: '/consultations',
  profile: '/profile',
};

/**
 * Persistent top bar shared by every logged-in Client View screen (Dashboard,
 * Bookings, Profile) — fixed teal brand color, doesn't invert in dark mode,
 * per the Client-View-Lawyer-List-Handoff design brief. Owns display-name
 * fetch and logout so pages using it don't duplicate that logic.
 */
export default function AppTopBar({ activeTab }: { activeTab: ClientTab }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const mode = useThemeState((s) => s.mode);
  const toggleMode = useThemeState((s) => s.toggleMode);

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const res = await api.get('/db_api/user');
        const name = res.data.user?.display_name || res.data.user?.npub?.slice(0, 8) || 'User';
        setDisplayName(name);
      } catch {
        setDisplayName('User');
      }
    };
    fetchUser();
  }, []);

  // Logout clears server session, local auth state, and the client-side encrypted
  // chat/MLS caches — this must run even if the API call fails, so a user can never
  // get stuck signed in locally after clicking logout.
  const handleLogout = async () => {
    const npub = useTokenState.getState().npub;
    const cleanup = () => {
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo('client');
      localStorage.removeItem('accountInfo');
      if (npub) void clearChatCache(npub);
      if (npub) void clearMlsStateCache(npub);
      resetSharedMlsEngine();
      navigate('/login');
    };
    try {
      await api.post('/api/logout', {}, { withCredentials: true });
      cleanup();
    } catch (e) {
      console.error('Logout failed:', e);
      cleanup();
    }
  };

  const navItems: { label: string; tab: ClientTab }[] = [
    { label: 'Dashboard', tab: 'home' },
    { label: 'My Consultations', tab: 'consultations' },
    { label: 'Profile', tab: 'profile' },
  ];

  return (
    <>
      <AppBar position="static" sx={{ bgcolor: '#102D37', color: '#FBF3EA' }}>
        <Toolbar>
          <BalanceIcon sx={{ mr: 2 }} />
          <Typography variant="h6" sx={{ flex: 1 }}>main-dev Law</Typography>
          {isMobile && (
            <IconButton color="inherit" onClick={() => setDrawerOpen(true)}>
              <MenuIcon />
            </IconButton>
          )}
          {!isMobile && (
            <>
              {navItems.map(({ label, tab }) => (
                <Button
                  key={tab}
                  color="inherit"
                  onClick={() => navigate(TAB_ROUTES[tab])}
                  sx={{
                    textTransform: 'none',
                    fontWeight: activeTab === tab ? 700 : 500,
                    borderBottom: activeTab === tab ? '2px solid' : '2px solid transparent',
                    borderRadius: 0,
                    mx: 0.5,
                  }}
                >
                  {label}
                </Button>
              ))}
              <IconButton color="inherit"><NotificationsIcon /></IconButton>
              <Button
                color="inherit"
                onClick={() => navigate('/profile')}
                sx={{ ml: 2, mr: 2, textTransform: 'none' }}
                startIcon={<Avatar data-testid="user-avatar" sx={{ width: 32, height: 32 }}>{displayName[0]}</Avatar>}
              >
                Hi, {displayName}
              </Button>
              <Button color="inherit" onClick={handleLogout}>Logout</Button>
            </>
          )}
        </Toolbar>
      </AppBar>

      <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <List sx={{ width: 250 }}>
          <ListItem>
            <ListItemText primary={`Hi, ${displayName}`} />
          </ListItem>
          <Divider />
          {navItems.map(({ label, tab }) => (
            <ListItemButton
              key={tab}
              selected={activeTab === tab}
              onClick={() => {
                setDrawerOpen(false);
                navigate(TAB_ROUTES[tab]);
              }}
            >
              <ListItemText primary={label} />
            </ListItemButton>
          ))}
          <ListItemButton onClick={handleLogout}>
            <ListItemText primary="Logout" />
          </ListItemButton>
        </List>
      </Drawer>

      {/* Theme toggle FAB — same persisted mode/toggleMode store the Lawyer
          View shell and Account.tsx's settings switch both already drive,
          not a second theme mechanism. Bottom-right is clear here since the
          global "Report an issue" FAB (EscalationWidget) lives bottom-left. */}
      <IconButton
        onClick={toggleMode}
        aria-label={mode === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        sx={{
          position: 'fixed',
          bottom: 24,
          right: 24,
          zIndex: (t) => t.zIndex.speedDial,
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          boxShadow: (t) => t.shadows[6],
          px: 2,
          py: 1,
          borderRadius: 999,
          gap: 1,
          '&:hover': { borderColor: 'primary.main', color: 'primary.dark' },
        }}
      >
        {mode === 'dark' ? <LightModeOutlinedIcon sx={{ fontSize: 18 }} /> : <DarkModeOutlinedIcon sx={{ fontSize: 18 }} />}
        <Typography variant="caption" sx={{ fontWeight: 600 }}>{mode === 'dark' ? 'Light' : 'Dark'}</Typography>
      </IconButton>
    </>
  );
}
