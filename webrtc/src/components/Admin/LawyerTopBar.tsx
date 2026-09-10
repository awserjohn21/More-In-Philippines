import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AppBar,
  Toolbar,
  Box,
  Typography,
  Button,
  IconButton,
  Badge,
  Popover,
  Drawer,
  List,
  ListItemButton,
  ListItemText,
  ListItemIcon,
  Divider,
  Menu,
  MenuItem,
  useTheme,
  useMediaQuery,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import BalanceIcon from '@mui/icons-material/Balance';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import PeopleAltOutlinedIcon from '@mui/icons-material/PeopleAltOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlined';
import ConnectWithoutContactOutlinedIcon from '@mui/icons-material/ConnectWithoutContactOutlined';
import PaidOutlinedIcon from '@mui/icons-material/PaidOutlined';
import NotificationsOutlinedIcon from '@mui/icons-material/NotificationsOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import VerifiedUserOutlinedIcon from '@mui/icons-material/VerifiedUserOutlined';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import LogoutIcon from '@mui/icons-material/Logout';
import api from '../Utils/apiClient';
import { convertToHex, fetchMetadata } from '../Utils/NostrUtilsGlobal';
import { showAlert } from '../Utils/AlertContext';
import { useThemeState } from '../States/ThemeState';
import { useLoginState, useTokenState } from '../States/AuthStates';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';
import { clearChatCache } from '../Utils/chatCache';
import { clearMlsStateCache } from '../Utils/mlsStateCache';
import { resetSharedMlsEngine } from '../Utils/mlsEngineShared';
import { InitialsAvatar } from '../Utils/LawyerPrimitives';
import { useUnreadMessages } from '../../hooks/useUnreadMessages';
import {
  fetchNotifications,
  fetchUnreadCount,
  markNotificationRead,
  parseNotificationBody,
  NotificationItem,
} from '../Utils/notificationsApi';
import NotificationBody from '../Client/NotificationBody';

export type LawyerTab = 'home' | 'schedule' | 'clients' | 'chat' | 'counsel' | 'gain';

/**
 * Route for each tab. Every `LawyerTab` now has a real page (Gain was the
 * last one wired up), so no entry is `null` today — the type stays
 * `string | null` and `goToTab`'s toast fallback stays in place for any
 * future tab added ahead of its page, matching the brief's "inert tabs fire
 * a toast" spec rather than a dead link.
 */
const TAB_ROUTES: Record<LawyerTab, string | null> = {
  home: '/admin/dashboard',
  schedule: '/admin/calendar',
  clients: '/admin/clients',
  chat: '/admin/messages',
  counsel: '/admin/counsel',
  gain: '/admin/gain',
};

const TAB_ITEMS: { tab: LawyerTab; label: string; icon: React.ReactNode }[] = [
  { tab: 'home', label: 'Dashboard', icon: <HomeOutlinedIcon sx={{ fontSize: 20 }} /> },
  { tab: 'schedule', label: 'Schedule', icon: <CalendarMonthOutlinedIcon sx={{ fontSize: 20 }} /> },
  { tab: 'clients', label: 'Clients', icon: <PeopleAltOutlinedIcon sx={{ fontSize: 20 }} /> },
  { tab: 'chat', label: 'Chat', icon: <ChatBubbleOutlineIcon sx={{ fontSize: 20 }} /> },
  { tab: 'counsel', label: 'Counsel', icon: <ConnectWithoutContactOutlinedIcon sx={{ fontSize: 20 }} /> },
  { tab: 'gain', label: 'Gain', icon: <PaidOutlinedIcon sx={{ fontSize: 20 }} /> },
];

/**
 * Per-tab page background ("PAGE_THEME" in the brief) — Chat sits on
 * background.paper (a slightly raised surface for the two-pane layout);
 * every other tab sits on the plain page ground. Exported so each tab's
 * page component can read its own background from one place, not hunt.
 */
export const LAWYER_PAGE_THEME: Record<LawyerTab, 'background.default' | 'background.paper'> = {
  home: 'background.default',
  schedule: 'background.default',
  clients: 'background.default',
  chat: 'background.paper',
  counsel: 'background.default',
  gain: 'background.default',
};

/**
 * Shared shell for every Lawyer View (Attorney Portal) tab — 74px fixed-teal
 * bar (does not invert in dark mode, same brand color as Client View's own
 * top bar/ribbon), folder-style tabs (active tab's background matches the
 * page ground below it, per LAWYER_PAGE_THEME), notifications bell, avatar,
 * and a theme-toggle FAB wired to the existing persisted useThemeState store
 * (not a new toggle mechanism — Account.tsx already uses the same store).
 *
 * Kept as its own component rather than sharing Client/AppTopBar.tsx: the
 * two specs genuinely diverge (folder vs underline tabs, 74 vs 64px, no
 * "Hi, {name}" greeting text here, theme FAB + notifications popover only
 * here) — forcing both through one component would mean either regressing
 * AppTopBar's tested Client View behavior or a conditional-heavy component
 * for two distinct designs. See plan doc for a list of lower-risk Client
 * View consolidation opportunities deferred to after Lawyer View ships.
 *
 * Per the brief's own "known gaps" list: the top bar's decorative search
 * pill is intentionally omitted rather than shipped non-functional — no
 * confirmed client-search endpoint to wire it to yet.
 */
export default function LawyerTopBar({ activeTab }: { activeTab: LawyerTab | null }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [notifAnchor, setNotifAnchor] = useState<HTMLElement | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [avatarAnchor, setAvatarAnchor] = useState<HTMLElement | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [pendingScreenings, setPendingScreenings] = useState(0);
  const { unread: unreadMessages, clearUnread } = useUnreadMessages('lawyer_unread_messages');
  const mode = useThemeState((s) => s.mode);
  const toggleMode = useThemeState((s) => s.toggleMode);

  // Sliding active-tab indicator — same approach as Client/AppTopBar.tsx.
  // activeTab can be null (Profile isn't one of the folder tabs), in which
  // case no button is measured and the indicator simply doesn't render.
  const tabRefs = useRef<Partial<Record<LawyerTab, HTMLButtonElement | null>>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = activeTab ? tabRefs.current[activeTab] : null;
      setIndicator(el ? { left: el.offsetLeft, width: el.offsetWidth } : null);
    };
    measure();
    const rafId = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', measure);
    };
  }, [activeTab]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await api.get('/db_api/user');
        const npub = res.data.user?.npub;
        if (npub) {
          const meta = await fetchMetadata(convertToHex(npub) as string).catch(() => null);
          const name = (meta as { display_name?: string; name?: string } | null)?.display_name
            || (meta as { display_name?: string; name?: string } | null)?.name
            || npub;
          if (mounted) setDisplayName(name);
        }
      } catch {
        if (mounted) setDisplayName('Attorney');
      }
    })();
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    let mounted = true;
    const fetchPendingScreenings = async () => {
      try {
        const resp = await api.get('/screening/submissions', { params: { role: 'lawyer', status: 'pending' } });
        const list = Array.isArray(resp.data) ? resp.data : [];
        if (mounted) setPendingScreenings(list.length);
      } catch (err) {
        console.warn('Could not fetch pending screenings count', err);
      }
    };
    fetchPendingScreenings();
    const interval = setInterval(fetchPendingScreenings, 30000);
    return () => { mounted = false; clearInterval(interval); };
  }, []);


  useEffect(() => {
    let mounted = true;
    const fetchPendingApprovals = async () => {
      try {
        const resp = await api.get('/db_api/approvals');
        const list = Array.isArray(resp.data) ? resp.data : resp.data?.approvals || [];
        const count = list.filter((a: { status?: string }) => a.status !== 'approved' && a.status !== 'rejected').length;
        if (mounted) setPendingApprovals(count);
      } catch (err) {
        console.warn('Could not fetch approvals count', err);
      }
    };
    fetchPendingApprovals();
    const interval = setInterval(fetchPendingApprovals, 30000);
    return () => { mounted = false; clearInterval(interval); };
  }, []);

  // Real notifications (booking_cancelled, refund_pending, reschedule_requested, etc.) —
  // same /api/notifications* endpoints and polling cadence as Client/AppTopBar.tsx. This
  // bell used to be permanently empty (hardcoded badgeContent={0}), so a lawyer had no way
  // to learn a client had cancelled a paid booking and a refund was owed.
  useEffect(() => {
    let mounted = true;
    const pollUnreadCount = async () => {
      try {
        const count = await fetchUnreadCount();
        if (mounted) setUnreadNotifications(count);
      } catch (err) {
        console.warn('Could not fetch unread notification count', err);
      }
    };
    pollUnreadCount();
    const interval = setInterval(pollUnreadCount, 30000);
    return () => { mounted = false; clearInterval(interval); };
  }, []);

  const openNotifications = async (e: React.MouseEvent<HTMLElement>) => {
    setNotifAnchor(e.currentTarget);
    try {
      const list = await fetchNotifications();
      setNotifications(list);
    } catch (err) {
      console.warn('Could not fetch notifications', err);
    }
  };

  const handleNotificationClick = async (n: NotificationItem) => {
    if (!n.read_at) {
      setNotifications((prev) => prev.map((item) => (item.id === n.id ? { ...item, read_at: new Date().toISOString() } : item)));
      setUnreadNotifications((prev) => Math.max(0, prev - 1));
      try {
        await markNotificationRead(n.id);
      } catch (err) {
        console.warn('Could not mark notification read', err);
      }
    }
    switch (n.notif_type) {
      case 'reschedule_requested':
      case 'booking_cancelled':
      case 'booking_created':
        // All three land on the Home tab's Requests rail / reschedule-requests rail.
        setNotifAnchor(null);
        navigate('/admin');
        break;
      case 'refund_pending': {
        // The client's cancellation message (with their Lightning address, if any) lands
        // in this same conversation — see CancelBookingDialog's auto-message — so refunds
        // route to Messages instead of the Home tab the other booking events use.
        setNotifAnchor(null);
        const peerNpub = parseNotificationBody(n.body)?.client_npub;
        navigate(peerNpub ? `/admin/messages?peer=${encodeURIComponent(peerNpub)}` : '/admin/messages');
        break;
      }
    }
  };

  const handleLogout = async () => {
    const npub = useTokenState.getState().npub;
    try {
      await api.post('/api/logout', {}, { withCredentials: true });
    } catch (error) {
      console.error('Logout failed:', error);
    } finally {
      useLoginState.getState().clearFormData();
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo('lawyer');
      localStorage.removeItem('accountInfo');
      if (npub) void clearChatCache(npub);
      if (npub) void clearMlsStateCache(npub);
      resetSharedMlsEngine();
      navigate('/admin');
    }
  };

  const goToTab = (tab: LawyerTab) => {
    const route = TAB_ROUTES[tab];
    if (route) {
      if (tab === 'chat') clearUnread();
      navigate(route);
    } else {
      const label = TAB_ITEMS.find((t) => t.tab === tab)?.label ?? tab;
      showAlert(`${label} isn't built yet.`, 'info');
    }
    setDrawerOpen(false);
  };

  return (
    <>
      <AppBar
        position="sticky"
        sx={{ bgcolor: '#102D37', color: '#F7EDE4', height: 74, justifyContent: 'center', zIndex: (t) => t.zIndex.drawer + 1 }}
      >
        <Toolbar sx={{ height: 74, minHeight: '74px !important', gap: 1.5 }}>
          <BalanceIcon sx={{ fontSize: 22, flexShrink: 0 }} />
          <Box sx={{ flexShrink: 0, lineHeight: 1 }}>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontWeight: 500, fontSize: '1.05rem', letterSpacing: '0.12em' }}>
              main-dev LAW
            </Typography>
            <Typography sx={{ fontSize: '0.58rem', letterSpacing: '0.22em', color: 'rgba(247,237,228,0.55)', mt: 0.3 }}>
              ATTORNEY PORTAL
            </Typography>
          </Box>

          {!isMobile && (
            <Box sx={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'flex-end', gap: 0.5, height: '100%', overflowX: 'auto', ml: 2 }}>
              {/* Sliding active-tab pill — see Client/AppTopBar.tsx for the
                  rationale. Background matches the destination tab's own
                  page ground (LAWYER_PAGE_THEME) so the slide visually
                  "arrives" at the same color the page will be. */}
              {indicator && activeTab && (
                <Box
                  sx={{
                    position: 'absolute',
                    bottom: 0,
                    left: indicator.left,
                    width: indicator.width,
                    height: '100%',
                    bgcolor: LAWYER_PAGE_THEME[activeTab],
                    borderRadius: '14px 14px 0 0',
                    transition: 'left 260ms cubic-bezier(0.4,0,0.2,1), width 260ms cubic-bezier(0.4,0,0.2,1)',
                    zIndex: 0,
                  }}
                />
              )}
              {TAB_ITEMS.map(({ tab, label, icon }) => {
                const isActive = activeTab === tab;
                return (
                  <Button
                    key={tab}
                    ref={(el: HTMLButtonElement | null) => { tabRefs.current[tab] = el; }}
                    onClick={() => goToTab(tab)}
                    sx={{
                      position: 'relative',
                      zIndex: 1,
                      flexDirection: 'column',
                      gap: 0.5,
                      minWidth: 0,
                      px: 1.5,
                      py: 1.4,
                      borderRadius: '14px 14px 0 0',
                      fontSize: '0.72rem',
                      letterSpacing: '0.05em',
                      textTransform: 'none',
                      whiteSpace: 'nowrap',
                      color: isActive ? 'text.primary' : 'rgba(247,237,228,0.72)',
                      bgcolor: 'transparent',
                      '&:hover': { color: '#F7EDE4', bgcolor: isActive ? 'transparent' : 'rgba(255,255,255,0.06)' },
                    }}
                  >
                    {tab === 'chat' && unreadMessages > 0 ? (
                      <Badge badgeContent={unreadMessages} color="error">
                        {icon}
                      </Badge>
                    ) : icon}
                    {label}
                  </Button>
                );
              })}
            </Box>
          )}
          {isMobile && <Box sx={{ flex: 1 }} />}

          {isMobile && (
            <IconButton sx={{ color: '#F7EDE4' }} onClick={() => setDrawerOpen(true)}>
              <MenuIcon />
            </IconButton>
          )}

          {!isMobile && (
            <>
              <IconButton
                sx={{ color: '#F7EDE4', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '10px' }}
                onClick={() => navigate('/admin/approvals')}
                aria-label="Approvals"
              >
                <Badge badgeContent={pendingApprovals > 0 ? pendingApprovals : null} color="error">
                  <FactCheckOutlinedIcon sx={{ fontSize: 20 }} />
                </Badge>
              </IconButton>
              <IconButton
                sx={{ color: '#F7EDE4', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '10px' }}
                onClick={() => navigate('/lawyer/screening')}
                aria-label="Certificate Screening"
              >
                <Badge badgeContent={pendingScreenings > 0 ? pendingScreenings : null} color="error">
                  <VerifiedUserOutlinedIcon sx={{ fontSize: 20 }} />
                </Badge>
              </IconButton>
            </>
          )}

          <IconButton
            sx={{ color: '#F7EDE4', border: '1px solid rgba(255,255,255,0.2)', borderRadius: '10px' }}
            onClick={openNotifications}
            aria-label="Notifications"
          >
            <Badge badgeContent={unreadNotifications > 0 ? unreadNotifications : null} color="primary">
              <NotificationsOutlinedIcon sx={{ fontSize: 20 }} />
            </Badge>
          </IconButton>

          <IconButton onClick={(e) => setAvatarAnchor(e.currentTarget)} sx={{ p: 0 }} aria-label={displayName || 'Attorney'}>
            <InitialsAvatar
              name={displayName || 'Attorney'}
              size={36}
              sx={{ fontSize: '0.9rem', border: '1px solid rgba(255,255,255,0.2)' }}
            />
          </IconButton>

          <Menu anchorEl={avatarAnchor} open={Boolean(avatarAnchor)} onClose={() => setAvatarAnchor(null)}>
            <MenuItem onClick={() => { setAvatarAnchor(null); navigate('/admin/profile'); }}>
              <ListItemIcon><PersonOutlineIcon fontSize="small" /></ListItemIcon>
              Profile
            </MenuItem>
            <MenuItem onClick={() => { setAvatarAnchor(null); handleLogout(); }}>
              <ListItemIcon><LogoutIcon fontSize="small" /></ListItemIcon>
              Logout
            </MenuItem>
          </Menu>
        </Toolbar>
      </AppBar>

      <Popover
        open={Boolean(notifAnchor)}
        anchorEl={notifAnchor}
        onClose={() => setNotifAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ width: 340, maxHeight: 420, overflowY: 'auto' }}>
          <Box sx={{ px: 2, py: 1.75, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography variant="h6" sx={{ fontWeight: 500 }}>Activity</Typography>
          </Box>
          {notifications.length === 0 ? (
            <Box sx={{ p: 4, textAlign: 'center' }}>
              <Typography variant="caption" color="text.secondary">No activity yet.</Typography>
            </Box>
          ) : (
            <List disablePadding>
              {notifications.map((n) => (
                <ListItemButton
                  key={n.id}
                  onClick={() => handleNotificationClick(n)}
                  sx={{
                    px: 2,
                    py: 1.25,
                    alignItems: 'flex-start',
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    bgcolor: n.read_at ? 'transparent' : 'action.hover',
                  }}
                >
                  <Box sx={{ width: '100%', minWidth: 0 }}>
                    <Typography
                      variant="body2"
                      sx={{ fontWeight: n.read_at ? 600 : 700, overflowWrap: 'anywhere' }}
                    >
                      {n.title}
                    </Typography>
                    <NotificationBody n={n} copied={false} />
                  </Box>
                </ListItemButton>
              ))}
            </List>
          )}
        </Box>
      </Popover>

      <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <List sx={{ width: 250 }}>
          <Box sx={{ px: 2, py: 1.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{displayName || 'Attorney'}</Typography>
          </Box>
          <Divider />
          {TAB_ITEMS.map(({ tab, label }) => (
            <ListItemButton key={tab} selected={activeTab === tab} onClick={() => goToTab(tab)}>
              <ListItemText primary={label} />
            </ListItemButton>
          ))}
        </List>
      </Drawer>

      {/* Theme toggle FAB — reuses the same persisted mode/toggleMode store
          Account.tsx already drives; not a second theme mechanism. */}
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
