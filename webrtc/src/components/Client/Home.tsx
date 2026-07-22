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
  useTheme,
  useMediaQuery,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import NotificationsIcon from '@mui/icons-material/Notifications';
import BalanceIcon from '@mui/icons-material/Balance';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';
import { clearChatCache } from '../Utils/chatCache';
import { clearMlsStateCache } from '../Utils/mlsStateCache';
import { resetSharedMlsEngine } from '../Utils/mlsEngineShared';

// ── Types (Client View data contracts) ────────────────────────────────────
type PracticeArea = 'all' | 'corporate' | 'litigation' | 'family' | 'realestate' | 'labor' | 'immigration' | 'criminal';

interface Lawyer {
  id: string;
  name: string;
  title: string;
  area: Exclude<PracticeArea, 'all'>;
  tags: string[];
  rate: number;
  years: number;
  next: string;
  city: string;
  rating?: number;
  reviews?: number;
  image?: string;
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

// ── Seed Data ─────────────────────────────────────────────────────────────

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

const SEED_LAWYERS: Lawyer[] = [
  {
    id: 'law-1',
    name: 'Sarah Martinez',
    title: 'Corporate & M&A Attorney',
    area: 'corporate',
    tags: ['Securities', 'Mergers'],
    rate: 14000,
    years: 12,
    next: 'Tomorrow, 2pm',
    city: 'San Francisco, CA',
    rating: 4.8,
    reviews: 24,
  },
  {
    id: 'law-2',
    name: 'James Chen',
    title: 'Litigation Specialist',
    area: 'litigation',
    tags: ['Civil', 'Appeals'],
    rate: 18000,
    years: 15,
    next: 'Same week',
    city: 'New York, NY',
    rating: 4.9,
    reviews: 31,
  },
  {
    id: 'law-3',
    name: 'Michelle Williams',
    title: 'Family Law Attorney',
    area: 'family',
    tags: ['Divorce', 'Custody'],
    rate: 12000,
    years: 8,
    next: 'Today, 4pm',
    city: 'Los Angeles, CA',
    rating: 4.7,
    reviews: 19,
  },
  {
    id: 'law-4',
    name: 'Robert Johnson',
    title: 'Real Estate Counsel',
    area: 'realestate',
    tags: ['Commercial', 'Leasing'],
    rate: 15000,
    years: 10,
    next: 'Tomorrow, 10am',
    city: 'Chicago, IL',
    rating: 4.6,
    reviews: 22,
  },
];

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

/** Upcoming consultation ribbon (stub) */
function UpcomingRibbon() {
  if (!SEED_CONSULTATIONS.length || SEED_CONSULTATIONS[0].status !== 'ready') {
    return null;
  }
  const cons = SEED_CONSULTATIONS[0];
  return (
    <Box sx={{ mb: 4, p: 2, bgcolor: 'info.light', borderRadius: 1 }}>
      <Typography variant="overline">Upcoming video conference</Typography>
      <Typography variant="h6">{cons.lawyerName}</Typography>
      <Typography variant="body2">{cons.date} · {cons.time}</Typography>
      <Button variant="contained" color="primary">Join now</Button>
    </Box>
  );
}

/** Lawyer card (stub) */
function LawyerCard({ lawyer }: { lawyer: Lawyer }) {
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Avatar sx={{ mb: 1, width: 56, height: 56 }}>
          {lawyer.name.split(' ').map(n => n[0]).join('')}
        </Avatar>
        <Typography variant="h6">{lawyer.name}</Typography>
        <Typography variant="body2" color="textSecondary">{lawyer.title}</Typography>
        <Typography variant="caption">{lawyer.city}</Typography>
        <Button variant="contained" fullWidth sx={{ mt: 2 }}>
          Book Consultation
        </Button>
      </CardContent>
    </Card>
  );
}

/** Consultation card (stub) */
function ConsultationCard({ consultation }: { consultation: Consultation }) {
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent>
        <Typography variant="h6">{consultation.lawyerName}</Typography>
        <Typography variant="body2">{consultation.status}</Typography>
        <Typography variant="caption">{consultation.date} {consultation.time}</Typography>
        <Box sx={{ mt: 2, display: 'flex', gap: 1 }}>
          <Button variant="contained" size="small">Join</Button>
          <Button variant="outlined" size="small">Reschedule</Button>
        </Box>
      </CardContent>
    </Card>
  );
}

/** Filter bar (stub) */
function FilterBar({ selectedArea, onAreaChange }: { selectedArea: PracticeArea; onAreaChange: (area: PracticeArea) => void }) {
  return (
    <Box sx={{ mb: 3, display: 'flex', gap: 1, overflowX: 'auto', pb: 1 }}>
      {PRACTICE_AREAS.map(({ label, value }) => (
        <Button
          key={value}
          variant={selectedArea === value ? 'contained' : 'outlined'}
          onClick={() => onAreaChange(value)}
          sx={{ whiteSpace: 'nowrap' }}
        >
          {label}
        </Button>
      ))}
    </Box>
  );
}

// ── Main Component ────────────────────────────────────────────────────────

/**
 * Client View Dashboard (Phase A — unstyled structure only)
 * Shows upcoming consultations, lawyer roster (carousel stub), and "My Consultations" preview.
 */
function CHome() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedArea, setSelectedArea] = useState<PracticeArea>('all');
  const [displayName, setDisplayName] = useState('');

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

  // Filter lawyers by selected area
  const filteredLawyers = selectedArea === 'all'
    ? SEED_LAWYERS
    : SEED_LAWYERS.filter(l => l.area === selectedArea);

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
          {filteredLawyers.length} available
        </Typography>

        {/* Filter Bar */}
        <FilterBar selectedArea={selectedArea} onAreaChange={setSelectedArea} />

        {/* Lawyer Roster (carousel stub — will be replaced with Glide.js) */}
        <Box data-testid="lawyer-roster" sx={{ mb: 4, p: 2, bgcolor: 'action.hover', borderRadius: 1, textAlign: 'center' }}>
          <Typography variant="body2" color="textSecondary">
            [Carousel/Grid: {filteredLawyers.length} lawyers]
          </Typography>
          {filteredLawyers.map(lawyer => (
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
