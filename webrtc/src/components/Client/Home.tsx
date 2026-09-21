import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Container,
  Typography,
  Card,
  CardContent,
  Button,
  Avatar,
  Skeleton,
  Alert,
  LinearProgress,
  IconButton,
  useMediaQuery,
  Chip,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutlined';
import { SimplePool, nip19 } from 'nostr-tools';
import * as geohash from 'ngeohash';
import api from '../Utils/apiClient';
import { useGeolocation } from '../Utils/useGeolocation';
import { DEFAULT_RELAYS, sanitizeBio } from '../Utils/NostrUtilsGlobal';
import { rankRelays } from '../Utils/relayScoring';
import JoinSessionPreview from '../Video/JoinSessionPreview';
import { useMyConsultations } from './useMyConsultations';
import RescheduleDialog from './Calendar/RescheduleDialog';
import CancelBookingDialog from './Calendar/CancelBookingDialog';

// ── Types (Client View data contracts) ────────────────────────────────────
// Practice-area filtering is backed by GET /db_api/lawyers?specialization=...,
// which matches against the `lawyer_practice_areas` table (see
// src-rust/.../database_query.rs::get_lawyers). PRACTICE_AREA_LABELS below
// maps each slug to the canonical label string the backend/DB actually store.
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
  /** Whether this lawyer has an active (non-revoked) verified-lawyer badge (`account_badges`). */
  hasBadge?: boolean;
}

export interface Consultation {
  id: string;
  /** The real lawyer_time_slots.id — needed for reschedule/cancel calls. */
  slotId: number;
  lawyerId: string;
  lawyerNpub: string | null;
  lawyerName: string;
  date: string;
  time: string;
  duration: number;
  status: 'pending_verification' | 'ready' | 'upcoming' | 'completed' | 'cancelled';
  matter?: string;
  /** Real /session/:room id — same conferencing connection the old Home.tsx used. */
  room?: string;
  /** A pending reschedule request against this booking, if any. */
  pendingReschedule?: { id: number; requestedStartTime: string; requestedEndTime: string };
  /** An open (non-cancelled) refund record against this booking, if any. */
  pendingRefund?: { id: number; status: string; amountSats: number; originalRail: string };
}

/** Above this many lawyers the carousel shows a counter instead of one dot each —
 *  20 dots plus gaps is already ~290px, and the row cannot shrink. */
const DOT_INDICATOR_LIMIT = 12;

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

// Maps each slug to the exact `practice_area` string stored in Postgres
// (constants/practiceAreas.ts) so the ?specialization= query param matches.
const PRACTICE_AREA_LABELS: Record<Exclude<PracticeArea, 'all'>, string> = {
  corporate: 'Corporate & M&A',
  litigation: 'Litigation',
  family: 'Family & Estate',
  realestate: 'Real Estate',
  labor: 'Labor & Employment',
  immigration: 'Immigration',
  criminal: 'Criminal Defense',
};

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
    // Strip the computed 'distance' field — it's location-specific and must
    // recalculate on every mount based on the current user's geohash. Caching
    // stale distances breaks sorting for users who travel or reload the page.
    const safe = lawyers.map(l => {
      const copy = { ...l };
      delete copy.distance;
      return copy;
    });
    sessionStorage.setItem(LAWYERS_CACHE_KEY, JSON.stringify(safe));
  } catch {
    // sessionStorage unavailable/full — cache is a pure optimization, safe to skip
  }
}

// Cosmetic display only — navigation always uses the real room id as-is.
// Matches the app's own SAL-XXXX-XX room-code convention (see genRoom())
// for seed rows whose id is a bare number.
const formatRoomCode = (room: string) =>
  /^\d+$/.test(room) ? `SAL-${room.padStart(4, '0')}-AX` : room;

// ── Placeholder Components (unstyled, structure only) ───────────────────────

/** Upcoming consultation ribbon — fixed teal brand bar, doesn't invert in dark mode (matches the top bar).
 *  Shows only when the client has a real booking that's ready to join right now (started, or starting
 *  within a few minutes, and not yet ended) — never a booking that's merely scheduled for some later day.
 *  `consultation` is already the single soonest-ready one; CHome computes that from the shared
 *  useMyConsultations hook, same real data source as the full Consultations page. */
function UpcomingRibbon({ consultation }: { consultation: Consultation | null }) {
  const [previewOpen, setPreviewOpen] = useState(false);
  if (!consultation) {
    return null;
  }
  const cons = consultation;
  return (
    <Box
      data-testid="upcoming-ribbon"
      sx={{
        mb: 4,
        p: 2.5,
        borderRadius: 2,
        background: 'linear-gradient(100deg, #0B2530, #102D37 55%, #17414F)',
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
          Virtual · {cons.date} · {cons.time}{cons.room && ` · Room ${formatRoomCode(cons.room)}`}
        </Typography>
      </Box>
      <Button
        variant="contained"
        color="primary"
        sx={{ fontWeight: 600, px: 3, borderRadius: 999 }}
        onClick={() => {
          if (!cons.room) return;
          setPreviewOpen(true);
        }}
        disabled={!cons.room}
      >
        Join now
      </Button>
      {cons.room && (
        <JoinSessionPreview
          open={previewOpen}
          room={cons.room}
          counterpartName={cons.lawyerName}
          date={cons.date}
          time={cons.time}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </Box>
  );
}

const CAROUSEL_CARD_WIDTH = 340;

/**
 * Lawyer card — real fields only (name, photo, location, distance, bio).
 * No fabricated practice area/tags/years/rate: those aren't backed by any
 * data source for real attorneys, so they're not shown (see Phase B decision).
 */
function LawyerCard({
  lawyer,
  onBook,
  onInquire,
  onJoin,
  roomActive = false,
  variant = 'carousel',
}: {
  lawyer: Lawyer;
  onBook: (lawyer: Lawyer) => void;
  /** Opens the same real, pre-booking chat drawer BookingPage.tsx now carries
   *  (no booking required on the backend) — lets a client ask a question
   *  before committing to a slot. */
  onInquire: (lawyer: Lawyer) => void;
  /** Real room-join handler — only rendered when roomActive is true. */
  onJoin?: (lawyer: Lawyer) => void;
  /** Whether this lawyer's real static room (/db_api/rooms) is currently active. */
  roomActive?: boolean;
  /** 'carousel': fixed-width scroll-snap item. 'grid': fills its grid cell (View all). */
  variant?: 'carousel' | 'grid';
}) {
  // Touch devices have no hover, so the CTA would never reach its filled
  // "primary" state if it only swapped on hover — default it to primary here.
  const noHover = useMediaQuery('(hover: none)');
  return (
    <Card
      onClick={() => onBook(lawyer)}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 4,
        border: '1px solid',
        borderColor: 'divider',
        overflow: 'hidden',
        cursor: 'pointer',
        transition: 'transform 200ms ease, box-shadow 200ms ease, border-color 200ms ease',
        ...(variant === 'carousel'
          // 312 + ~44px reserved for the optional "Join conference" row (only
          // rendered when roomActive) — without this, that extra button
          // pushed the fixed-height card's content past its own boundary,
          // clipping "Book Consultation" underneath it (Card has
          // overflow: hidden). Fixed uniformly so every carousel card is
          // still the same height regardless of any one lawyer's room state.
          ? { height: { xs: 'auto', sm: 356 }, minHeight: { xs: 356, sm: 'auto' } }
          : { minHeight: 312 }),
        '&:hover': {
          transform: 'translateY(-4px)',
          boxShadow: (theme) => `0 18px 40px ${alpha(theme.palette.primary.main, 0.3)}`,
          borderColor: (theme) => alpha(theme.palette.text.primary, 0.2),
          '& .lawyer-card-cta': {
            backgroundColor: 'primary.main',
            color: 'primary.contrastText',
            borderColor: 'primary.main',
          },
        },
        ...(variant === 'carousel'
          // maxWidth caps it below the fixed width on phones narrower than
          // ~386px — this stopped being a native scroll-snap item once the
          // carousel became transform-driven, so scrollSnapAlign is gone too.
          ? { width: CAROUSEL_CARD_WIDTH, maxWidth: '88vw', flex: '0 0 auto' }
          : { width: '100%' }),
      }}
    >
      <Box
        sx={{
          height: 5,
          flexShrink: 0,
          background: (theme) => `linear-gradient(90deg, ${theme.palette.primary.main}, ${alpha(theme.palette.primary.main, 0.45)})`,
        }}
      />
      <CardContent sx={{ display: 'flex', flexDirection: 'column', flexGrow: 1 }}>
        <Box
          sx={{
            width: 64,
            height: 64,
            borderRadius: 2,
            overflow: 'hidden',
            border: '1px solid',
            borderColor: 'divider',
            mb: 1.5,
          }}
        >
          <Avatar
            src={lawyer.image || undefined}
            variant="square"
            sx={{ width: '100%', height: '100%', bgcolor: 'primary.main', color: 'primary.contrastText', fontSize: '1.5rem' }}
          >
            {lawyer.name.charAt(0).toUpperCase()}
          </Avatar>
        </Box>
        <Typography
          variant="h6"
          noWrap
          sx={{ overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: 0.5 }}
        >
          Atty. {lawyer.name}
          {lawyer.hasBadge && (
            <Box
              component="img"
              src="/badges/badge.svg"
              alt="Certified miLawyer"
              sx={{ width: 20, height: 20, flexShrink: 0 }}
            />
          )}
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5, minHeight: 20, minWidth: 0 }}>
          <PlaceOutlinedIcon sx={{ fontSize: 16, color: 'text.secondary', flexShrink: 0 }} />
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            {lawyer.address || 'Location not listed'}
          </Typography>
        </Box>
        <Box sx={{ minHeight: 28, mt: 1, display: 'flex', alignItems: 'center' }}>
          {typeof lawyer.distance === 'number' && isFinite(lawyer.distance) && (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                px: 1.25,
                py: 0.25,
                borderRadius: 999,
                fontSize: '0.72rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
                bgcolor: 'success.light',
                color: 'success.dark',
              }}
            >
              {lawyer.distance.toFixed(1)} km away
            </Box>
          )}
        </Box>
        <Box sx={{ borderTop: '1px solid', borderColor: 'divider', my: 1 }} />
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
        <Box sx={{ mt: 'auto', pt: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
          {roomActive && onJoin && (
            <Button
              variant="contained"
              color="primary"
              fullWidth
              startIcon={
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: 'success.main',
                    '@keyframes lawyerCardLive': {
                      '0%': { boxShadow: '0 0 0 0 rgba(76,175,80,0.6)' },
                      '70%': { boxShadow: '0 0 0 6px rgba(76,175,80,0)' },
                      '100%': { boxShadow: '0 0 0 0 rgba(76,175,80,0)' },
                    },
                    animation: 'lawyerCardLive 1.8s ease-out infinite',
                  }}
                />
              }
              onClick={(e) => {
                e.stopPropagation();
                onJoin(lawyer);
              }}
            >
              Join conference
            </Button>
          )}
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              variant="outlined"
              startIcon={<ChatBubbleOutlineIcon fontSize="small" />}
              sx={{ flexShrink: 0 }}
              onClick={(e) => {
                e.stopPropagation();
                onInquire(lawyer);
              }}
            >
              Inquiry
            </Button>
            <Button
              variant={roomActive ? 'outlined' : noHover ? 'contained' : 'outlined'}
              fullWidth
              className="lawyer-card-cta"
              sx={{ transition: 'background-color 200ms ease, color 200ms ease, border-color 200ms ease' }}
              onClick={(e) => {
                e.stopPropagation();
                onBook(lawyer);
              }}
            >
              Book Consultation
            </Button>
          </Box>
        </Box>
      </CardContent>
    </Card>
  );
}

// Status → accent color + label (ready pulses terracotta, upcoming is sage, completed is muted).
export const STATUS_META: Record<Consultation['status'], { label: string; color: 'primary' | 'success' | 'warning' | 'default' }> = {
  pending_verification: { label: 'Pending verification', color: 'warning' },
  ready: { label: 'Ready to join', color: 'primary' },
  upcoming: { label: 'Upcoming', color: 'success' },
  completed: { label: 'Completed', color: 'default' },
  cancelled: { label: 'Cancelled', color: 'default' },
};

/** Consultation card — solid accent top-bar keyed to status, status chip, avatar medallion.
 *  `onChanged` is called after a reschedule request or cancellation succeeds, so the caller
 *  can refetch the real list (see useMyConsultations' `refetch`). */
export function ConsultationCard({
  consultation,
  onChanged,
}: {
  consultation: Consultation;
  onChanged?: () => void;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const meta = STATUS_META[consultation.status];
  const canManage = consultation.status === 'ready' || consultation.status === 'upcoming';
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

        {(consultation.pendingReschedule || consultation.pendingRefund) && (
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', mb: 1.5 }}>
            {consultation.pendingReschedule && (
              <Chip size="small" color="warning" label="Reschedule requested" />
            )}
            {consultation.pendingRefund && (
              <Chip size="small" color="info" label="Refund pending" />
            )}
          </Box>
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

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            variant="contained"
            size="small"
            disabled={consultation.status === 'upcoming' || consultation.status === 'pending_verification' || consultation.status === 'cancelled' || (consultation.status === 'ready' && !consultation.room)}
            sx={{ textTransform: 'none', fontWeight: 600 }}
            onClick={() => {
              if (consultation.status === 'ready' && consultation.room) {
                setPreviewOpen(true);
              }
            }}
          >
            {consultation.status === 'ready' && 'Join now'}
            {consultation.status === 'upcoming' && 'Not yet time'}
            {consultation.status === 'pending_verification' && 'Awaiting confirmation'}
            {consultation.status === 'completed' && 'View summary'}
            {consultation.status === 'cancelled' && 'Cancelled'}
          </Button>
          {canManage && (
            <>
              <Button
                variant="outlined"
                size="small"
                sx={{ textTransform: 'none' }}
                disabled={!!consultation.pendingReschedule}
                onClick={() => setRescheduleOpen(true)}
              >
                {consultation.pendingReschedule ? 'Reschedule pending' : 'Reschedule'}
              </Button>
              <Button
                variant="outlined"
                color="error"
                size="small"
                sx={{ textTransform: 'none' }}
                onClick={() => setCancelOpen(true)}
              >
                Cancel
              </Button>
            </>
          )}
        </Box>
      </CardContent>
      {consultation.room && (
        <JoinSessionPreview
          open={previewOpen}
          room={consultation.room}
          counterpartName={consultation.lawyerName}
          date={consultation.date}
          time={consultation.time}
          onClose={() => setPreviewOpen(false)}
        />
      )}
      {rescheduleOpen && (
        <RescheduleDialog
          open={rescheduleOpen}
          onClose={() => setRescheduleOpen(false)}
          slotId={consultation.slotId}
          lawyerId={Number(consultation.lawyerId)}
          onSubmitted={() => onChanged?.()}
        />
      )}
      {cancelOpen && (
        <CancelBookingDialog
          open={cancelOpen}
          onClose={() => setCancelOpen(false)}
          slotId={consultation.slotId}
          lawyerNpub={consultation.lawyerNpub}
          dateDisplay={consultation.date}
          timeDisplay={consultation.time}
          onCancelled={() => onChanged?.()}
        />
      )}
    </Card>
  );
}

/** Filter bar — pill chips, backed by GET /db_api/lawyers?specialization=. */
function FilterBar({ selectedArea, onAreaChange }: { selectedArea: PracticeArea; onAreaChange: (area: PracticeArea) => void }) {
  return (
    <Box sx={{ mb: 3, display: 'flex', gap: 1, overflowX: 'auto', pb: 1 }}>
      {PRACTICE_AREAS.map(({ label, value }) => {
        const isActive = selectedArea === value;
        return (
          <Button
            key={value}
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
            }}
          >
            {label}
          </Button>
        );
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
  // Mobile pass: tighter spacing + fewer visible neighbors so peeking cards
  // don't overflow a phone-width viewport (the stage now clips via
  // overflow: hidden below, but the offsets themselves should shrink too).
  const isMobileCarousel = useMediaQuery(theme.breakpoints.down('sm'));
  const carouselSpacing = isMobileCarousel ? 160 : 220;
  const carouselVisibleRange = isMobileCarousel ? 1 : 2;
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  // Index-driven, transform-based carousel (same mechanism as the landing
  // page's CounselCarousel) — no real DOM scrolling, so there's no native
  // scroll-snap boundary/animation fight to get stuck on. Wraparound is pure
  // modulo math over activeCardIndex; it always reaches the first/last card.
  const advanceCard = (dir: 1 | -1) => {
    const count = filteredLawyers.length;
    if (!count) return;
    setActiveCardIndex((i) => ((i + dir) % count + count) % count);
  };
  const [selectedArea, setSelectedArea] = useState<PracticeArea>('all');
  // "View all" toggles an in-place static grid of every lawyer, vs the default
  // carousel — matches the design brief (§3: "View all swaps to a static
  // 3-per-row grid... Show carousel toggle"), not a navigation to another page.
  const [showAllGrid, setShowAllGrid] = useState(false);
  // Seed from the session cache so returning to the Dashboard (or a fast
  // reload) shows the roster instantly instead of a fresh skeleton/fetch.
  const [lawyers, setLawyers] = useState<Lawyer[]>(() => loadCachedLawyers());
  const [isLawyersLoading, setIsLawyersLoading] = useState(() => loadCachedLawyers().length === 0);
  const [lawyersError, setLawyersError] = useState<string | null>(null);
  // Real per-lawyer room state, keyed by room_id (= lawyer.id, per the backend's
  // create_room_for_user convention). Powers the "Join conference" action on
  // each real LawyerCard — no fabricated room, only actual /db_api/rooms data.
  const [activeLawyerRooms, setActiveLawyerRooms] = useState<Record<string, boolean>>({});
  // Track which lawyer room is being joined for preview dialog
  const [previewLawyer, setPreviewLawyer] = useState<Lawyer | null>(null);

  // Real bookings for the ribbon below — same source and shape the full
  // Consultations page uses, so "ready to join" agrees in both places.
  const { consultations: myConsultations, refetch: refetchConsultations } = useMyConsultations();
  const upNextConsultation = useMemo(
    () => myConsultations.find((c) => c.status === 'ready') ?? null,
    [myConsultations]
  );

  // Only a location area hash is requested — raw coordinates never leave
  // useGeolocation's callback scope and are never stored/sent to the server.
  const { status: locationStatus, geohash: clientGeohash } = useGeolocation();

  // Fetch real lawyer roster: /db_api/lawyers, then enrich with Nostr kind-0
  // metadata (name/image/about/address/geohash) — same pattern as lawyers.tsx
  // and Stage 1's CounselCarousel. On first mount, if the session cache already
  // had a roster, this runs as a silent background refresh — no skeleton, no
  // error banner. Re-runs whenever the practice-area filter changes, since
  // that's a fresh scoped query to the backend, not a background refresh.
  const isFirstFetchRef = useRef(true);
  useEffect(() => {
    let cancelled = false;
    const hadCache = isFirstFetchRef.current && selectedArea === 'all' && lawyers.length > 0;
    isFirstFetchRef.current = false;

    const fetchLawyers = async () => {
      if (!hadCache) {
        setIsLawyersLoading(true);
        setLawyersError(null);
      }
      try {
        const params = selectedArea === 'all' ? {} : { specialization: PRACTICE_AREA_LABELS[selectedArea] };
        const resp = await api.get('/db_api/lawyers', { params });
        if (cancelled) return;
        const raw: { id: number; npub: string; has_badge?: boolean }[] = resp.data ?? [];

        const initial: Lawyer[] = raw.map(l => ({
          id: String(l.id),
          npub: l.npub,
          name: l.npub.length > 12 ? `${l.npub.slice(0, 8)}…${l.npub.slice(-5)}` : l.npub,
          image: '',
          hasBadge: l.has_badge,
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
        const relays = await rankRelays(pool, DEFAULT_RELAYS);
        const sub = pool.subscribeMany(
          relays,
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
                      about: sanitizeBio(meta.about || meta.bio || l.about),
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
          pool.close(relays);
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
    // hadCache and isFirstFetchRef intentionally read a snapshot rather than
    // being listed as deps — only `selectedArea` should retrigger this fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedArea]);

  // Keep the session cache in sync with every roster update (initial fetch,
  // each Nostr enrichment event, and the distance re-sort below) so the next
  // mount of this page can render instantly from cache. Cached data is the
  // lawyer's own public Nostr profile fields — no tokens, no client identity.
  // Only the unfiltered ("all") roster is cached — a specialty-scoped fetch
  // must never be replayed as if it were the full roster on the next mount.
  useEffect(() => {
    if (lawyers.length > 0 && selectedArea === 'all') {
      persistCachedLawyers(lawyers);
    }
  }, [lawyers, selectedArea]);

  // Real room state per lawyer (/db_api/rooms — bearer-auth only, no role
  // gate, so any logged-in client can read it). Each lawyer's static room id
  // equals their user id (see create_room_for_user in the Rust backend), so
  // matching room_id === lawyer.id gives the real, joinable room — no seed
  // data involved. Polled every 15s so "active" reflects the lawyer actually
  // being in-room right now, not a stale snapshot.
  useEffect(() => {
    let cancelled = false;
    const fetchRooms = async () => {
      try {
        const resp = await api.get('/db_api/rooms');
        if (cancelled) return;
        const rows: { room_id: number; active: boolean }[] = resp.data ?? [];
        const map: Record<string, boolean> = {};
        rows.forEach(r => { map[String(r.room_id)] = r.active; });
        setActiveLawyerRooms(map);
      } catch {
        // Non-fatal: Join actions simply stay hidden if this fails.
      }
    };
    fetchRooms();
    const interval = setInterval(fetchRooms, 15000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Sort the roster by distance once geolocation resolves — nearest first.
  // Derived (not written back into `lawyers` state) so it also reacts to
  // Nostr profile events that arrive after geolocation resolves: geohashes
  // trickle in per-lawyer over the relay subscription, so a sort effect keyed
  // only on clientGeohash could run once while every lawyer's geohash was
  // still unknown and never get a second chance — every distance would stay
  // pinned at Infinity. Falls back to fetch order if location is
  // denied/unavailable.
  const sortedLawyers = useMemo(() => {
    if (!clientGeohash) return lawyers;
    return [...lawyers]
      .map(l => ({
        ...l,
        distance: l.geohash ? getDistanceBetweenGeohashes(clientGeohash, l.geohash) : Infinity,
      }))
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity));
  }, [lawyers, clientGeohash]);

  // Practice-area filtering already happened server-side (the fetch above is
  // re-run with ?specialization= whenever selectedArea changes), so `lawyers`
  // is already scoped — this is just the distance-sorted view of it.
  const filteredLawyers = sortedLawyers;

  // Keep the carousel anchored at the first lawyer — re-sorting (geolocation)
  // or filtering shouldn't leave it scrolled to the middle of the previous set.
  useEffect(() => {
    setActiveCardIndex(0);
  }, [selectedArea, lawyers]);

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Main Content */}
      <Container maxWidth="lg" sx={{ py: 4, flex: 1 }}>
        {/* Upcoming Consultation Ribbon */}
        <UpcomingRibbon consultation={upNextConsultation} />

        {/* Section: Choose your Counsel */}
        {/* Wraps on narrow screens. Every item here used to be unshrinkable — both
            Typographies `nowrap`, the Button `flexShrink: 0` — in a row that could not
            wrap, so the minimum width ran to roughly 580px and a phone viewport simply
            overflowed. Nothing clips horizontal overflow globally, so the whole page
            scrolled sideways and "View all" sat off-screen until you dragged to it. */}
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, mb: 3, flexWrap: 'wrap' }}>
          <Typography variant="h5" sx={{ whiteSpace: 'nowrap' }}>Choose your counsel</Typography>
          {/* Allowed to wrap: it is the longest item and the least important to keep on
              one line. */}
          <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0 }}>
            {isLawyersLoading ? 'Loading…' : `${filteredLawyers.length} attorneys`}
            {' · '}
            {PRACTICE_AREAS.find(a => a.value === selectedArea)?.label ?? 'All Attorneys'}
          </Typography>
          {/* Decorative rule. Hidden once the row wraps, where it would either eat a line
              of its own or sit stranded beside a half-empty one. */}
          <Box
            sx={{
              flex: 1,
              minWidth: 24,
              borderTop: '1px solid',
              borderColor: 'divider',
              display: { xs: 'none', sm: 'block' },
            }}
          />
          <Button
            variant="outlined"
            size="small"
            onClick={() => setShowAllGrid(v => !v)}
            // `ml: auto` keeps it right-aligned on its own line once wrapped, since the
            // divider that used to push it there is hidden at that width.
            sx={{ textTransform: 'none', borderRadius: 999, flexShrink: 0, ml: { xs: 'auto', sm: 0 } }}
          >
            {showAllGrid ? 'Show carousel' : 'View all'}
          </Button>
        </Box>

        {/* Same permission-request UX as the former booking page (lawyers.tsx):
            show why location is being requested before the roster reorders. */}
        {locationStatus === 'requesting' && (
          <Alert
            severity="info"
            variant="filled"
            icon={<MyLocationIcon fontSize="small" />}
            sx={{ mb: 2, borderRadius: 2 }}
          >
            <Typography variant="body2" sx={{ mb: 0.5, fontWeight: 600 }}>
              Detecting your location to find nearby lawyers…
            </Typography>
            <Typography variant="caption" sx={{ display: 'block', mb: 1, opacity: 0.9 }}>
              Only a location area hash is used — your exact coordinates are never stored or transmitted.
            </Typography>
            <LinearProgress
              color="inherit"
              sx={{ borderRadius: 1, bgcolor: 'rgba(255,255,255,0.3)' }}
            />
          </Alert>
        )}

        {locationStatus === 'denied' && (
          <Alert severity="warning" variant="filled" sx={{ mb: 2 }}>
            Location access denied — showing lawyers in default order. Enable location to see nearest first.
          </Alert>
        )}

        {/* Filter Bar */}
        <FilterBar selectedArea={selectedArea} onAreaChange={setSelectedArea} />

        {/* Lawyer Roster — horizontal carousel with arrow navigation */}
        <Box data-testid="lawyer-roster" sx={{ mb: 4, position: 'relative' }}>
          {isLawyersLoading && (
            <Box sx={{ display: 'flex', gap: 2 }}>
              {[1, 2, 3].map(i => (
                <Skeleton key={i} variant="rounded" width={300} height={220} />
              ))}
            </Box>
          )}
          {!isLawyersLoading && lawyersError && (
            <Alert severity="error">{lawyersError}</Alert>
          )}
          {!isLawyersLoading && !lawyersError && filteredLawyers.length === 0 && (
            <Typography variant="body2" color="textSecondary">No lawyers available right now.</Typography>
          )}
          {!isLawyersLoading && !lawyersError && filteredLawyers.length > 0 && (
            showAllGrid ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(3, 1fr)' }, gap: 2.5 }}>
                {filteredLawyers.map(lawyer => (
                  <LawyerCard
                    key={lawyer.id}
                    lawyer={lawyer}
                    variant="grid"
                    roomActive={!!activeLawyerRooms[lawyer.id]}
                    onJoin={(l) => setPreviewLawyer(l)}
                    onBook={(l) => navigate(`/book/${l.id}`, { state: { lawyer: l } })}
                    onInquire={(l) => navigate(`/book/${l.id}`, { state: { lawyer: l, openChat: true } })}
                  />
                ))}
              </Box>
            ) : (
              <>
                {filteredLawyers.length > 1 && (
                  <>
                    <IconButton
                      aria-label="Scroll lawyers left"
                      onClick={() => advanceCard(-1)}
                      sx={{
                        position: 'absolute', left: { xs: -8, sm: -18 }, top: '40%', transform: 'translateY(-50%)', zIndex: 20,
                        bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: 2,
                      }}
                    >
                      <ChevronLeftIcon />
                    </IconButton>
                    <IconButton
                      aria-label="Scroll lawyers right"
                      onClick={() => advanceCard(1)}
                      sx={{
                        position: 'absolute', right: { xs: -8, sm: -18 }, top: '40%', transform: 'translateY(-50%)', zIndex: 20,
                        bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', boxShadow: 2,
                      }}
                    >
                      <ChevronRightIcon />
                    </IconButton>
                  </>
                )}
                <Box sx={{ position: 'relative', width: '100%', minHeight: 384, overflow: 'hidden' }}>
                  {filteredLawyers.map((lawyer, i) => {
                    const n = filteredLawyers.length;
                    // Shortest signed circular distance from the active index
                    // — same wraparound math as the landing page's
                    // CounselCarousel. Pure state + transform, no real DOM
                    // scrolling, so there's no scroll-snap boundary/animation
                    // fight that can get stuck short of the first/last card.
                    let offset = i - activeCardIndex;
                    offset = ((offset % n) + n) % n;
                    if (offset > n / 2) offset -= n;

                    const distance = Math.abs(offset);
                    const isActive = offset === 0;
                    const visible = distance <= carouselVisibleRange;
                    const restScale = Math.max(0.86, 1.05 - distance * 0.08);
                    const restOpacity = visible ? Math.max(0.45, 1 - distance * 0.18) : 0;
                    const baseTransform = `translate(-50%, -50%) translateX(${offset * carouselSpacing}px) scale(${restScale})`;

                    return (
                      <Box
                        key={lawyer.id}
                        sx={{
                          position: 'absolute',
                          top: '50%',
                          left: '50%',
                          transform: baseTransform,
                          opacity: restOpacity,
                          zIndex: 100 - distance,
                          pointerEvents: visible ? (isActive ? 'auto' : 'none') : 'none',
                          transition: 'transform 500ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms cubic-bezier(0.22, 1, 0.36, 1)',
                          '&:hover': isActive ? {
                            transform: `translate(-50%, -50%) translateX(${offset * carouselSpacing}px) translateY(-8px) scale(${restScale})`,
                          } : undefined,
                        }}
                      >
                        <LawyerCard
                          lawyer={lawyer}
                          roomActive={!!activeLawyerRooms[lawyer.id]}
                          onJoin={(l) => setPreviewLawyer(l)}
                          onBook={(l) => navigate(`/book/${l.id}`, { state: { lawyer: l } })}
                          onInquire={(l) => navigate(`/book/${l.id}`, { state: { lawyer: l, openChat: true } })}
                        />
                      </Box>
                    );
                  })}
                </Box>
                {/* One dot per lawyer is unbounded: a dot's specified size IS its minimum,
                    so the row cannot shrink and crosses a phone viewport at ~23 lawyers.
                    Past that a counter says the same thing in constant width. */}
                {filteredLawyers.length > DOT_INDICATOR_LIMIT ? (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: 'block', textAlign: 'center', mt: 1.5 }}
                  >
                    {activeCardIndex + 1} / {filteredLawyers.length}
                  </Typography>
                ) : (
                  <Box sx={{ display: 'flex', justifyContent: 'center', gap: 0.75, mt: 1.5 }}>
                    {filteredLawyers.map((lawyer, i) => (
                      <Box
                        key={lawyer.id}
                        sx={{
                          width: i === activeCardIndex ? 22 : 8,
                          height: 8,
                          borderRadius: 999,
                          bgcolor: i === activeCardIndex ? 'primary.main' : 'divider',
                          transition: 'width 150ms ease, background-color 150ms ease',
                        }}
                      />
                    ))}
                  </Box>
                )}
              </>
            )
          )}
        </Box>

        {/* Section: My Consultations */}
        <Box data-testid="my-consultations-strip" sx={{ mb: 4 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
            <Typography variant="h6">My Consultations</Typography>
            <Button onClick={() => navigate('/consultations')}>See all →</Button>
          </Box>
          <Box sx={{ display: 'flex', gap: 2, overflowX: 'auto', pb: 2 }}>
            {/* Preview upcoming sessions only — past/completed/cancelled ones belong on the
                Bookings page's "Past rooms" section, not this "what's next" strip. */}
            {myConsultations.filter(c => c.status !== 'completed' && c.status !== 'cancelled').map(cons => (
              <Box key={cons.id} sx={{ minWidth: 300 }}>
                <ConsultationCard consultation={cons} onChanged={refetchConsultations} />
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

        {/* Preview dialog for joining available lawyer rooms */}
        {previewLawyer && (
          <JoinSessionPreview
            open={!!previewLawyer}
            room={String(previewLawyer.id)}
            counterpartName={previewLawyer.name}
            onClose={() => setPreviewLawyer(null)}
          />
        )}
      </Container>
    </Box>
  );
}

export default CHome;
