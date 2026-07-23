import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Container,
  Typography,
  Card,
  CardContent,
  Button,
  AppBar,
  Toolbar,
  Avatar,
  IconButton,
  Drawer,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Divider,
  Skeleton,
  Alert,
  Tooltip,
  LinearProgress,
  useTheme,
  useMediaQuery,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import NotificationsIcon from '@mui/icons-material/Notifications';
import BalanceIcon from '@mui/icons-material/Balance';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import { SimplePool, nip19 } from 'nostr-tools';
import * as geohash from 'ngeohash';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { useGeolocation } from '../Utils/useGeolocation';
import { DEFAULT_RELAYS } from '../Utils/NostrUtilsGlobal';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';
import { clearChatCache } from '../Utils/chatCache';
import { clearMlsStateCache } from '../Utils/mlsStateCache';
import { resetSharedMlsEngine } from '../Utils/mlsEngineShared';

// ── Types (Client View data contracts) ────────────────────────────────────
// Practice-area filtering is UI-only for now — the backend has no per-lawyer
// area field (same gap flagged for Stage 1's landing carousel), so only "All"
// is functional; other chips render disabled until the backend supplies it.
type PracticeArea = 'all' | 'corporate' | 'litigation' | 'family' | 'realestate' | 'labor' | 'immigration' | 'criminal';

// Real lawyer record — mirrors Client/Lawyers/lawyers.tsx's shape (the only
// fields actually backed by `/db_api/lawyers` + Nostr kind-0 enrichment).
// No area/tags/years/rate/next-opening: those were mockup-only fields and are
// intentionally not fabricated for real, named attorneys.
interface Lawyer {
  id: string;
  name: string;
  image: string;
  about?: string;
  npub?: string;
  address?: string;
  geohash?: string;
  distance?: number;
}

interface Consultation {
  id: string;
  lawyerId: string;
  lawyerName: string;
  date: string;
  time: string;
  duration: number;
  status: 'ready' | 'upcoming' | 'completed';
  matter?: string;
}

const PRACTICE_AREAS: { label: string; value: PracticeArea }[] = [
  { label: 'All Attorneys', value: 'all' },
  { label: 'Corporate & M&A', value: 'corporate' },
  { label: 'Litigation', value: 'litigation' },
  { label: 'Family & Estate', value: 'family' },
  { label: 'Real Estate', value: 'realestate' },
  { label: 'Labor & Employment', value: 'labor' },
  { label: 'Immigration', value: 'immigration' },
  { label: 'Criminal Defense', value: 'criminal' },
];

/** Haversine distance (km) between two geohashes — same formula as lawyers.tsx. */
function getDistanceBetweenGeohashes(h1: string, h2: string): number {
  try {
    const c1 = geohash.decode(h1);
    const c2 = geohash.decode(h2);
    const R = 6371;
    const dLat = (c2.latitude - c1.latitude) * Math.PI / 180;
    const dLon = (c2.longitude - c1.longitude) * Math.PI / 180;
    const lat1 = c1.latitude * Math.PI / 180;
    const lat2 = c2.latitude * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.sin(dLon / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  } catch {
    return Infinity;
  }
}


// Session-scoped roster cache (sessionStorage, not localStorage — attorney
// listings shouldn't be served stale across days) — same technique the old
// Home.tsx used for its relay cache. Lets the Dashboard show the roster
// instantly when navigating back to it instead of re-running the fetch +
// Nostr enrichment + skeleton loading state on every remount.
const LAWYERS_CACHE_KEY = 'clientDashboardLawyers';

function loadCachedLawyers(): Lawyer[] {
  try {
    const raw = sessionStorage.getItem(LAWYERS_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function persistCachedLawyers(lawyers: Lawyer[]) {
  try {
    // JSON has no representation for Infinity — it silently serializes to
    // null, which would later pass a naive `!== undefined` check and crash
    // `.toFixed()` on read. Strip non-finite distances before caching so a
    // lawyer with no geohash round-trips as "no distance" (undefined), not null.
    const safe = lawyers.map(l =>
      typeof l.distance === 'number' && !isFinite(l.distance)
        ? { ...l, distance: undefined }
        : l
    );
    sessionStorage.setItem(LAWYERS_CACHE_KEY, JSON.stringify(safe));
  } catch {
    // sessionStorage unavailable/full — cache is a pure optimization, safe to skip
  }
}

const SEED_CONSULTATIONS: Consultation[] = [
  {
    id: 'cons-1',
    lawyerId: 'law-1',
    lawyerName: 'Sarah Martinez',
    date: '2026-07-22',
    time: '11:30 AM',
    duration: 45,
    status: 'ready',
    matter: 'Contract Review',
  },
  {
    id: 'cons-2',
    lawyerId: 'law-3',
    lawyerName: 'Michelle Williams',
    date: '2026-07-23',
    time: '2:00 PM',
    duration: 30,
    status: 'upcoming',
    matter: 'Custody Agreement',
  },
];

// ── Placeholder Components (unstyled, structure only) ───────────────────────

/** Upcoming consultation ribbon — fixed teal brand bar, doesn't invert in dark mode (matches the top bar). */
function UpcomingRibbon() {
  if (!SEED_CONSULTATIONS.length || SEED_CONSULTATIONS[0].status !== 'ready') {
    return null;
  }
  const cons = SEED_CONSULTATIONS[0];
  return (
    <Box
      data-testid="upcoming-ribbon"
      sx={{
        mb: 4,
        p: 2.5,
        borderRadius: 2,
        bgcolor: '#102D37',
        color: '#FBF3EA',
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        flexWrap: 'wrap',
      }}
    >
      <Box
        sx={{
          width: 10,
          height: 10,
          borderRadius: '50%',
          bgcolor: 'primary.main',
          flexShrink: 0,
          '@keyframes ribbonPulse': {
            '0%': { boxShadow: '0 0 0 0 rgba(140,92,70,0.6)' },
            '70%': { boxShadow: '0 0 0 8px rgba(140,92,70,0)' },
            '100%': { boxShadow: '0 0 0 0 rgba(140,92,70,0)' },
          },
          animation: 'ribbonPulse 1.8s ease-out infinite',
        }}
      />
      <Box sx={{ flex: 1, minWidth: 200 }}>
        <Typography variant="overline" sx={{ color: 'rgba(251,243,234,0.7)', letterSpacing: '0.12em' }}>
          Upcoming video conference
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Avatar sx={{ width: 36, height: 36, bgcolor: 'primary.main', fontSize: '0.85rem' }}>
            {cons.lawyerName.split(' ').map(n => n[0]).join('')}
          </Avatar>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>{cons.lawyerName}</Typography>
        </Box>
        <Typography variant="body2" sx={{ color: 'rgba(251,243,234,0.8)', mt: 0.5 }}>
          Virtual · {cons.date} · {cons.time}
        </Typography>
      </Box>
      <Button variant="contained" color="primary" sx={{ textTransform: 'none', fontWeight: 600, px: 3 }}>
        Join now
      </Button>
    </Box>
  );
}

/**
 * Lawyer card — real fields only (name, photo, location, distance, bio).
 * No fabricated practice area/tags/years/rate: those aren't backed by any
 * data source for real attorneys, so they're not shown (see Phase B decision).
 */
function LawyerCard({ lawyer }: { lawyer: Lawyer }) {
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Avatar src={lawyer.image || undefined} sx={{ mb: 1, width: 56, height: 56 }}>
          {lawyer.name.charAt(0).toUpperCase()}
        </Avatar>
        <Typography variant="h6">{lawyer.name}</Typography>
        {lawyer.address && (
          <Typography variant="caption" color="textSecondary" sx={{ display: 'block' }}>
            {lawyer.address}
          </Typography>
        )}
        {typeof lawyer.distance === 'number' && isFinite(lawyer.distance) && (
          <Typography variant="caption" color="success.main" sx={{ display: 'block', fontWeight: 600 }}>
            {lawyer.distance.toFixed(1)} km away
          </Typography>
        )}
        {lawyer.about && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{
              mt: 1,
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
              overflow: 'hidden',
            }}
          >
            {lawyer.about}
          </Typography>
        )}
        <Button variant="contained" fullWidth sx={{ mt: 2 }}>
          Book Consultation
        </Button>
      </CardContent>
    </Card>
  );
}

// Status → accent color + label (ready pulses terracotta, upcoming is sage, completed is muted).
const STATUS_META: Record<Consultation['status'], { label: string; color: 'primary' | 'success' | 'default' }> = {
  ready: { label: 'Ready to join', color: 'primary' },
  upcoming: { label: 'Upcoming', color: 'success' },
  completed: { label: 'Completed', color: 'default' },
};

/** Consultation card — solid accent top-bar keyed to status, status chip, avatar medallion. */
function ConsultationCard({ consultation }: { consultation: Consultation }) {
  const meta = STATUS_META[consultation.status];
  const accentSx = meta.color === 'default'
    ? { borderTopColor: 'text.disabled' }
    : { borderTopColor: `${meta.color}.main` };

  return (
    <Card sx={{ mb: 2, borderTop: '4px solid', ...accentSx }}>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.75,
              px: 1.25,
              py: 0.25,
              borderRadius: 999,
              fontSize: '0.72rem',
              fontWeight: 600,
              ...(meta.color === 'default'
                ? { bgcolor: 'action.hover', color: 'text.secondary' }
                : { bgcolor: `${meta.color}.light`, color: `${meta.color}.dark` }),
            }}
          >
            {consultation.status === 'ready' && (
              <Box
                sx={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  bgcolor: 'primary.main',
                  '@keyframes cardPulse': {
                    '0%': { opacity: 1 },
                    '50%': { opacity: 0.3 },
                    '100%': { opacity: 1 },
                  },
                  animation: 'cardPulse 1.4s ease-in-out infinite',
                }}
              />
            )}
            {meta.label}
          </Box>
          <Typography variant="caption" color="text.secondary">{consultation.date}</Typography>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 1 }}>
          <Avatar sx={{ width: 40, height: 40, fontSize: '0.85rem' }}>
            {consultation.lawyerName.split(' ').map(n => n[0]).join('')}
          </Avatar>
          <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>{consultation.lawyerName}</Typography>
        </Box>

        {consultation.matter && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            § {consultation.matter}
          </Typography>
        )}

        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 2 }}>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Time · Duration</Typography>
            <Typography variant="body2">{consultation.time} · {consultation.duration}m</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>Channel</Typography>
            <Typography variant="body2">Virtual Room</Typography>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="contained"
            size="small"
            disabled={consultation.status === 'upcoming'}
            sx={{ textTransform: 'none', fontWeight: 600 }}
          >
            {consultation.status === 'ready' && 'Join now'}
            {consultation.status === 'upcoming' && 'Not yet time'}
            {consultation.status === 'completed' && 'View summary'}
          </Button>
          <Button variant="outlined" size="small" sx={{ textTransform: 'none' }}>
            {consultation.status === 'completed' ? 'Receipt' : 'Reschedule'}
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}

/**
 * Filter bar — pill chips. Only "All" is functional: the backend has no
 * per-lawyer practice-area field, so specific-area chips are disabled (with
 * an explanatory tooltip) rather than silently returning empty results.
 */
function FilterBar({ selectedArea, onAreaChange }: { selectedArea: PracticeArea; onAreaChange: (area: PracticeArea) => void }) {
  return (
    <Box sx={{ mb: 3, display: 'flex', gap: 1, overflowX: 'auto', pb: 1 }}>
      {PRACTICE_AREAS.map(({ label, value }) => {
        const isActive = selectedArea === value;
        const isDisabled = value !== 'all';
        const button = (
          <Button
            key={value}
            disabled={isDisabled}
            onClick={() => onAreaChange(value)}
            sx={{
              whiteSpace: 'nowrap',
              borderRadius: 999,
              textTransform: 'none',
              fontWeight: 600,
              px: 2,
              border: '1px solid',
              borderColor: isActive ? 'transparent' : 'divider',
              color: isActive ? 'common.white' : 'text.primary',
              bgcolor: isActive ? 'primary.main' : 'transparent',
              '&:hover': { bgcolor: isActive ? 'primary.dark' : 'action.hover' },
              '&.Mui-disabled': { color: 'text.disabled', borderColor: 'divider' },
            }}
          >
            {label}
          </Button>
        );
        return isDisabled ? (
          <Tooltip key={value} title="Practice-area filtering is coming soon">
            <span>{button}</span>
          </Tooltip>
        ) : button;
      })}
    </Box>
  );
}

// ── Main Component ────────────────────────────────────────────────────────

/**
 * Client View Dashboard.
 * Shows upcoming consultations, real lawyer roster (geolocation-sorted), and
 * "My Consultations" preview.
 */
function CHome() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedArea, setSelectedArea] = useState<PracticeArea>('all');
  const [displayName, setDisplayName] = useState('');
  // Seed from the session cache so returning to the Dashboard (or a fast
  // reload) shows the roster instantly instead of a fresh skeleton/fetch.
  const [lawyers, setLawyers] = useState<Lawyer[]>(() => loadCachedLawyers());
  const [isLawyersLoading, setIsLawyersLoading] = useState(() => loadCachedLawyers().length === 0);
  const [lawyersError, setLawyersError] = useState<string | null>(null);

  // Only a location area hash is requested — raw coordinates never leave
  // useGeolocation's callback scope and are never stored/sent to the server.
  const { status: locationStatus, geohash: clientGeohash } = useGeolocation();

  // Fetch user display name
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

  // Fetch real lawyer roster: /db_api/lawyers, then enrich with Nostr kind-0
  // metadata (name/image/about/address/geohash) — same pattern as lawyers.tsx
  // and Stage 1's CounselCarousel. If the session cache already had a roster,
  // this runs as a silent background refresh — no skeleton, no error banner
  // (the cached, possibly-slightly-stale roster stays visible on failure).
  useEffect(() => {
    let cancelled = false;
    const hadCache = lawyers.length > 0;

    const fetchLawyers = async () => {
      if (!hadCache) {
        setIsLawyersLoading(true);
        setLawyersError(null);
      }
      try {
        const resp = await api.get('/db_api/lawyers');
        if (cancelled) return;
        const raw: { id: number; npub: string }[] = resp.data ?? [];

        const initial: Lawyer[] = raw.map(l => ({
          id: String(l.id),
          npub: l.npub,
          name: l.npub.length > 12 ? `${l.npub.slice(0, 8)}…${l.npub.slice(-5)}` : l.npub,
          image: '',
        }));
        setLawyers(initial);
        setIsLawyersLoading(false);

        const authors = initial
          .map(l => {
            try {
              const { type, data } = nip19.decode(l.npub!);
              return type === 'npub' ? (data as string) : null;
            } catch {
              return null;
            }
          })
          .filter((pk): pk is string => pk !== null);

        if (authors.length === 0) return;

        const pool = new SimplePool();
        const sub = pool.subscribeMany(
          DEFAULT_RELAYS,
          { kinds: [0], authors },
          {
            onevent: event => {
              if (cancelled) return;
              try {
                const meta = JSON.parse(event.content);
                setLawyers(prev =>
                  prev.map(l => {
                    try {
                      if ((nip19.decode(l.npub!).data as string) !== event.pubkey) return l;
                    } catch {
                      return l;
                    }
                    return {
                      ...l,
                      name: meta.displayName || meta.name || meta.username || l.name,
                      image: meta.picture || meta.profileUrl || l.image,
                      about: meta.about || meta.bio || l.about,
                      address: meta.address || l.address,
                      geohash: meta.geohash || l.geohash,
                    };
                  })
                );
              } catch {
                // malformed metadata — skip
              }
            },
            oneose: () => sub.close(),
          }
        );
        setTimeout(() => {
          sub.close();
          pool.close(DEFAULT_RELAYS);
        }, 8000);
      } catch {
        if (!cancelled) {
          if (!hadCache) {
            setLawyersError('Could not load lawyers. Please try again.');
          }
          setIsLawyersLoading(false);
        }
      }
    };

    fetchLawyers();
    return () => {
      cancelled = true;
    };
    // hadCache intentionally captures only the mount-time snapshot; this
    // effect must still run once per mount, not whenever lawyers changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the session cache in sync with every roster update (initial fetch,
  // each Nostr enrichment event, and the distance re-sort below) so the next
  // mount of this page can render instantly from cache. Cached data is the
  // lawyer's own public Nostr profile fields — no tokens, no client identity.
  useEffect(() => {
    if (lawyers.length > 0) {
      persistCachedLawyers(lawyers);
    }
  }, [lawyers]);

  // Re-sort the roster by distance whenever geolocation resolves — nearest
  // first. Falls back to fetch order if location is denied/unavailable.
  useEffect(() => {
    if (!clientGeohash) return;
    setLawyers(prev => {
      const sorted = [...prev]
        .map(l => ({
          ...l,
          distance: l.geohash ? getDistanceBetweenGeohashes(clientGeohash, l.geohash) : Infinity,
        }))
        .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
      return sorted;
    });
  }, [clientGeohash]);

  // Practice-area filtering is UI-only (see FilterBar) — "all" is the only
  // functional value, so the distance sort above always governs the full list.
  const filteredLawyers = selectedArea === 'all' ? lawyers : [];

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

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Top Bar (stub) */}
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

      {/* Mobile Drawer (stub) */}
      <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <List sx={{ width: 250 }}>
          <ListItem>
            <ListItemText primary={`Hi, ${displayName}`} />
          </ListItem>
          <Divider />
          <ListItemButton onClick={() => navigate('/consultations')}>
            <ListItemText primary="My Consultations" />
          </ListItemButton>
          <ListItemButton onClick={() => navigate('/profile')}>
            <ListItemText primary="Profile" />
          </ListItemButton>
          <ListItemButton onClick={handleLogout}>
            <ListItemText primary="Logout" />
          </ListItemButton>
        </List>
      </Drawer>

      {/* Main Content */}
      <Container maxWidth="lg" sx={{ py: 4, flex: 1 }}>
        {/* Upcoming Consultation Ribbon */}
        <UpcomingRibbon />

        {/* Section: Choose your Counsel */}
        <Typography variant="h5" sx={{ mb: 1 }}>Choose your counsel</Typography>
        <Typography variant="body2" sx={{ mb: 3, color: 'textSecondary' }}>
          {isLawyersLoading ? 'Loading…' : `${filteredLawyers.length} available`}
        </Typography>

        {/* Same permission-request UX as the former booking page (lawyers.tsx):
            show why location is being requested before the roster reorders. */}
        {locationStatus === 'requesting' && (
          <Alert severity="info" icon={<MyLocationIcon fontSize="small" />} sx={{ mb: 2, borderRadius: 2 }}>
            <Typography variant="body2" sx={{ mb: 0.5 }}>
              Detecting your location to find nearby lawyers…
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
              Only a location area hash is used — your exact coordinates are never stored or transmitted.
            </Typography>
            <LinearProgress sx={{ borderRadius: 1 }} />
          </Alert>
        )}

        {locationStatus === 'denied' && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Location access denied — showing lawyers in default order. Enable location to see nearest first.
          </Alert>
        )}

        {/* Filter Bar */}
        <FilterBar selectedArea={selectedArea} onAreaChange={setSelectedArea} />

        {/* Lawyer Roster (carousel stub — will be replaced with Glide.js) */}
        <Box data-testid="lawyer-roster" sx={{ mb: 4, p: 2, bgcolor: 'action.hover', borderRadius: 1, textAlign: 'center' }}>
          {isLawyersLoading && (
            <Box sx={{ display: 'flex', gap: 2, justifyContent: 'center' }}>
              {[1, 2, 3].map(i => (
                <Skeleton key={i} variant="rounded" width={200} height={180} />
              ))}
            </Box>
          )}
          {!isLawyersLoading && lawyersError && (
            <Alert severity="error">{lawyersError}</Alert>
          )}
          {!isLawyersLoading && !lawyersError && filteredLawyers.length === 0 && (
            <Typography variant="body2" color="textSecondary">No lawyers available right now.</Typography>
          )}
          {!isLawyersLoading && !lawyersError && filteredLawyers.map(lawyer => (
            <LawyerCard key={lawyer.id} lawyer={lawyer} />
          ))}
        </Box>

        {/* Section: My Consultations */}
        <Box sx={{ mb: 4 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
            <Typography variant="h6">My Consultations</Typography>
            <Button onClick={() => navigate('/consultations')}>See all →</Button>
          </Box>
          <Box sx={{ display: 'flex', gap: 2, overflowX: 'auto', pb: 2 }}>
            {SEED_CONSULTATIONS.map(cons => (
              <Box key={cons.id} sx={{ minWidth: 300 }}>
                <ConsultationCard consultation={cons} />
              </Box>
            ))}
            <Box sx={{
              minWidth: 300,
              p: 2,
              border: '2px dashed',
              borderColor: 'divider',
              borderRadius: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
            }}>
              <Typography variant="body2" color="textSecondary">
                See all consultations →
              </Typography>
            </Box>
          </Box>
        </Box>
      </Container>
    </Box>
  );
}

export default CHome;
