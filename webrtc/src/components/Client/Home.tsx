// The client's Dashboard: the next consultation, a carousel of lawyers sorted nearest first with
// a practice-area filter, and a preview of My Consultations with a Join now button when a session
// is about to start.
//
// This runs when a client signs in or opens the Dashboard. It goes wrong as: "Could not load
// lawyers. Please try again." or "No lawyers available right now." when lawyers exist, the lawyers
// in the wrong order, a lawyer shown as offline (no "Join conference") while their app is open (online status
// refreshes every 15 seconds and counts a lawyer who pinged in the last 150 seconds), "Location access denied — showing lawyers in default order." after the
// location prompt is refused, or a consultation card with the wrong status (Ready, Upcoming,
// Completed, Cancelled).

import { useState, useEffect, useMemo, useRef } from 'react';
import { useEmbedSheet } from '../Routes/EmbedSheet';
import { useAppNavigate } from '../../hooks/useAppNavigate';
import {
  Box,
  Container,
  Typography,
  Card,
  CardContent,
  Button,
  ButtonBase,
  Avatar,
  Skeleton,
  Alert,
  LinearProgress,
  IconButton,
  useMediaQuery,
  Chip,
  TextField,
  MenuItem,
} from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import MyLocationIcon from '@mui/icons-material/MyLocation';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import * as geohash from 'ngeohash';
import api from '../Utils/apiClient';
import { usePracticeAreas } from '../Utils/practiceAreas';
import { useGeolocation } from '../Utils/useGeolocation';
import { convertToHex, fetchMetadataMany, sanitizeBio } from '../Utils/NostrUtilsGlobal';
import { displayNameFromMetadata, directoryLawyerName, legalNameOf } from '../Utils/npubDisplay';
import JoinSessionPreview from '../Video/JoinSessionPreview';
import { useMyConsultations } from './useMyConsultations';
import RescheduleDialog from './Calendar/RescheduleDialog';
import CancelBookingDialog from './Calendar/CancelBookingDialog';

// ── Types (Client View data contracts) ────────────────────────────────────
// Practice-area filtering is backed by GET /db_api/lawyers?specialization=...,
// which matches against the `lawyer_practice_areas` table (see
// src-rust/.../database_query.rs::get_lawyers). An area is its own name -- exactly the
// string the DB stores and `?specialization=` matches -- and the list of areas comes from
// GET /db_api/practice_areas (see Utils/practiceAreas.ts). 'all' is the "no filter" sentinel.
type PracticeArea = string;
const ALL_AREAS = 'all';

// Real lawyer record — mirrors the former lawyers directory's shape (the only
// fields actually backed by `/db_api/lawyers` + Nostr kind-0 enrichment).
// No area/tags/years/rate/next-opening: those were mockup-only fields and are
// intentionally not fabricated for real, named attorneys.
interface Lawyer {
  id: string;
  name: string;
  /** Legal name from the directory; kept over any relay profile name. */
  legalName?: string;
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

/** Consultation cards the dashboard previews before deferring to the Consultations page.
 *  One full row at `lg`, so the strip never needs its own scrollbar. */
const DASHBOARD_CONSULTATIONS = 3;

/** Haversine distance (km) between two geohashes. */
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
  const theme = useTheme();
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
          // Derived, not hardcoded: the dot itself is primary.main, so a fixed terracotta
          // ring became a brown halo round a blue dot the moment the dark primary changed.
          '@keyframes ribbonPulse': {
            '0%': { boxShadow: `0 0 0 0 ${alpha(theme.palette.primary.main, 0.6)}` },
            '70%': { boxShadow: `0 0 0 8px ${alpha(theme.palette.primary.main, 0)}` },
            '100%': { boxShadow: `0 0 0 0 ${alpha(theme.palette.primary.main, 0)}` },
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

/** Capped by the three-up layout: 3 * 360 + gutters ≈ 1120, inside the `lg`
 *  Container's ~1152px of usable width. Wider than this and the outer cards clip. */
const CAROUSEL_CARD_WIDTH = 360;

/**
 * Lawyer card — real fields only (name, photo, location, distance, bio).
 * No fabricated practice area/tags/years/rate: those aren't backed by any
 * data source for real attorneys, so they're not shown (see Phase B decision).
 */
function LawyerCard({
  lawyer,
  onBook,
  onJoin,
  roomActive = false,
  variant = 'carousel',
}: {
  lawyer: Lawyer;
  onBook: (lawyer: Lawyer) => void;
  /** Opens the same real, pre-booking chat drawer BookingPage.tsx now carries
   *  (no booking required on the backend) — lets a client ask a question
   *  before committing to a slot. */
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
            backgroundColor: 'success.dark',
            color: 'common.white',
            borderColor: 'success.dark',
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
              alt="Certified MoreInLawyer"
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
              fullWidth
              // Deep ink rather than a palette colour: the live dot on this button is green,
              // and it only reads as "live" against a dark ground. `brand.sidebar`/`onDark`
              // are chrome tokens that stay dark in both modes, so the pairing holds either way.
              sx={{
                bgcolor: 'brand.sidebar',
                color: 'brand.onDark',
                '&:hover': { bgcolor: 'brand.thead' },
              }}
              startIcon={
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: 'success.main',
                    // Stock MUI green (76,175,80) before — a different green from the dot
                    // it was meant to be haloing.
                    '@keyframes lawyerCardLive': {
                      '0%': { boxShadow: (theme) => `0 0 0 0 ${alpha(theme.palette.success.main, 0.6)}` },
                      '70%': { boxShadow: (theme) => `0 0 0 6px ${alpha(theme.palette.success.main, 0)}` },
                      '100%': { boxShadow: (theme) => `0 0 0 0 ${alpha(theme.palette.success.main, 0)}` },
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
              variant={roomActive ? 'outlined' : noHover ? 'contained' : 'outlined'}
              fullWidth
              className="lawyer-card-cta"
              // Deep green rather than primary: it sits directly under the live-room dot,
              // so the CTA and that glow now read as one signal instead of two colours
              // competing. Dark enough to carry light text in either mode.
              sx={{
                transition: 'background-color 200ms ease, color 200ms ease, border-color 200ms ease',
                borderColor: 'success.dark',
                color: noHover ? 'common.white' : 'success.dark',
                ...(noHover && !roomActive ? { backgroundColor: 'success.dark' } : {}),
              }}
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
// Shows one consultation with its status label and the action that fits it, such as Join now when
// the session is ready. A wrong or missing label means the booking's times or status were read
// wrongly.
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

        {/* A finished consultation gets no actions. "View summary" is not in the disabled
            list, so it renders live and does nothing, and `canManage` already keeps
            Reschedule and Cancel off a completed booking — so the row would hold one dead
            control and nothing else. The card still carries the date, lawyer and matter,
            which is the whole record there is. */}
        <Box sx={{ display: consultation.status === 'completed' ? 'none' : 'flex', gap: 1, flexWrap: 'wrap' }}>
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
          onCancelled={() => onChanged?.()}
        />
      )}
    </Card>
  );
}

/**
 * Filter — backed by GET /db_api/lawyers?specialization=.
 *
 * A select on phones: eight wrapped chips took three or four ragged rows and pushed the
 * attorney list off-screen. Chips from `sm` up, where they fit and staying visible is worth
 * the space. Not a scroll strip — that clipped "Criminal Defense" and put a scrollbar
 * mid-page.
 */
export function FilterBar({ areas, selectedArea, onAreaChange }: { areas: string[]; selectedArea: PracticeArea; onAreaChange: (area: PracticeArea) => void }) {
  const theme = useTheme();
  const options = [{ label: 'All Attorneys', value: ALL_AREAS }, ...areas.map((name) => ({ label: name, value: name }))];
  const isPhone = useMediaQuery(theme.breakpoints.down('sm'));

  if (isPhone) {
    return (
      <TextField
        select
        fullWidth
        size="small"
        label="Practice area"
        value={selectedArea}
        onChange={(e) => onAreaChange(e.target.value)}
        sx={{ mb: 3 }}
      >
        {options.map(({ label, value }) => (
          <MenuItem key={value} value={value}>
            {label}
          </MenuItem>
        ))}
      </TextField>
    );
  }

  return (
    <Box sx={{ mb: 3, display: 'flex', gap: 1, flexWrap: 'wrap', pb: 1 }}>
      {options.map(({ label, value }) => {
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
              color: isActive ? 'primary.contrastText' : 'text.primary',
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
// Shows the client's Dashboard. Lawyers are fetched again when the practice-area filter
// changes; a failed fetch shows "Could not load lawyers. Please try again."
function CHome() {
  const navigate = useAppNavigate();
  const sheet = useEmbedSheet();
  const theme = useTheme();
  // Mobile pass: tighter spacing + fewer visible neighbors so peeking cards
  // don't overflow a phone-width viewport (the stage now clips via
  // overflow: hidden below, but the offsets themselves should shrink too).
  // Wide enough for three 340px cards plus gutters (1060px) inside the `lg` Container.
  const isWideCarousel = useMediaQuery(theme.breakpoints.up('md'));
  // Side by side, not stacked: one card's full width plus a gutter, so a neighbour sits
  // beside the active card rather than behind it. The old 220 against a 340 card overlapped
  // them by 120px, which is what made it read as a pile.
  const carouselSpacing = CAROUSEL_CARD_WIDTH + 20;
  // Three up where they fit, otherwise exactly one. A partially-visible neighbour below `md`
  // has nowhere to go but under the arrows, which is what was swallowing them on phones.
  const carouselVisibleRange = isWideCarousel ? 1 : 0;
  const [activeCardIndex, setActiveCardIndex] = useState(0);
  // Index-driven, transform-based carousel — no real DOM scrolling, so there's no native
  // scroll-snap boundary/animation fight to get stuck on. Wraparound is pure
  // modulo math over activeCardIndex; it always reaches the first/last card.
  const advanceCard = (dir: 1 | -1) => {
    const count = filteredLawyers.length;
    if (!count) return;
    setActiveCardIndex((i) => ((i + dir) % count + count) % count);
  };

  // Swipe, because below `md` the arrows move off the cards and onto the indicator row —
  // and dragging is the gesture people already expect from a card carousel anyway. Tracked
  // on a ref rather than state so a partial drag never triggers a re-render.
  const swipeStartXRef = useRef<number | null>(null);
  /** Shorter than a deliberate drag, long enough that a tap on a card's button never counts. */
  const SWIPE_THRESHOLD_PX = 45;
  const handleCarouselTouchStart = (e: React.TouchEvent) => {
    swipeStartXRef.current = e.touches[0]?.clientX ?? null;
  };
  const handleCarouselTouchEnd = (e: React.TouchEvent) => {
    const start = swipeStartXRef.current;
    swipeStartXRef.current = null;
    if (start === null) return;
    const dx = (e.changedTouches[0]?.clientX ?? start) - start;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    // Drag left = advance forward, matching how the cards move under the finger.
    advanceCard(dx < 0 ? 1 : -1);
  };
  const [selectedArea, setSelectedArea] = useState<PracticeArea>(ALL_AREAS);
  const { areas: practiceAreas } = usePracticeAreas();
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
  // metadata (name/image/about/address/geohash) — same pattern as the landing carousel. On first mount, if the session cache already
  // had a roster, this runs as a silent background refresh — no skeleton, no
  // error banner. Re-runs whenever the practice-area filter changes, since
  // that's a fresh scoped query to the backend, not a background refresh.
  const isFirstFetchRef = useRef(true);
  // Which practice-area filter the CURRENT `lawyers` array was actually fetched for -- set
  // from this fetch's own closured `selectedArea`, never from live state read later. Needed
  // because clicking "All" after a filter flips `selectedArea` on the same render `lawyers`
  // still holds the filtered list from before the refetch resolves; the cache-write effect
  // below used to read live `selectedArea` and raced exactly that window, persisting the
  // filtered subset as if it were the full roster (P12). Starts 'all' to match what
  // loadCachedLawyers() seeds `lawyers` with on mount -- the cache is always the unfiltered
  // roster by the same invariant this ref now enforces.
  const lawyersFetchedForRef = useRef<PracticeArea>(ALL_AREAS);
  useEffect(() => {
    let cancelled = false;
    const hadCache = isFirstFetchRef.current && selectedArea === ALL_AREAS && lawyers.length > 0;
    isFirstFetchRef.current = false;

    const fetchLawyers = async () => {
      if (!hadCache) {
        setIsLawyersLoading(true);
        setLawyersError(null);
      }
      try {
        const params = selectedArea === ALL_AREAS ? {} : { specialization: selectedArea };
        const resp = await api.get('/db_api/lawyers', { params });
        if (cancelled) return;
        const raw: { id: number; npub: string; has_badge?: boolean; nostr_display_name?: string | null; verified_name?: string | null }[] = resp.data ?? [];

        const initial: Lawyer[] = raw.map(l => ({
          id: String(l.id),
          npub: l.npub,
          name: directoryLawyerName(l),
          legalName: legalNameOf(l),
          image: '',
          hasBadge: l.has_badge,
        }));
        setLawyers(initial);
        setIsLawyersLoading(false);
        lawyersFetchedForRef.current = selectedArea;

        // Resolved through the shared cached reader rather than a pool opened here.
        //
        // Two things that fixes. It read `meta.displayName || meta.name || meta.username` and
        // never `display_name`/`DisplayName`, so any lawyer who published through a Nostr
        // extension stayed a raw npub — on the first screen every client sees. And it queried
        // DEFAULT_RELAYS directly, bypassing the profile cache, so each visit re-resolved
        // names the app already had.
        //
        // Because this is the most-visited surface, routing it through the cache also warms it
        // for everywhere else: booking, the screening picker and chat now start with the names
        // already in hand instead of resolving them again.
        //
        // One batched lookup, not one per lawyer: N simultaneous requests are refused by public
        // relays ("too many concurrent REQs"), which left the refused lawyers as raw npubs.
        try {
          const hexByNpub = new Map<string, string>();
          for (const l of initial) {
            const hex = convertToHex(l.npub!);
            if (hex) hexByNpub.set(l.npub!, hex);
          }
          const profiles = await fetchMetadataMany([...hexByNpub.values()]);
          if (cancelled) return;
          setLawyers(prev =>
            prev.map(entry => {
              const meta = entry.npub ? profiles.get(hexByNpub.get(entry.npub) ?? '') : undefined;
              if (!meta) return entry;
              return {
                ...entry,
                name: entry.legalName ?? displayNameFromMetadata(meta) ?? entry.name,
                image: meta.picture || entry.image,
                about: sanitizeBio(meta.about || entry.about),
                address: meta.address || entry.address,
                geohash: meta.geohash || entry.geohash,
              };
            })
          );
        } catch {
          // Unreachable relays leave the fallback names; that is not a roster failure.
        }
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
  // Guarded on which fetch produced `lawyers` (lawyersFetchedForRef), not on the live
  // `selectedArea` state -- see that ref's own comment for why (P12).
  useEffect(() => {
    if (lawyers.length > 0 && lawyersFetchedForRef.current === ALL_AREAS) {
      persistCachedLawyers(lawyers);
    }
  }, [lawyers]);

  // Real room state per lawyer (/db_api/rooms — bearer-auth only, no role
  // gate, so any logged-in client can read it). Each lawyer's static room id
  // equals their user id (see create_room_for_user in the Rust backend), so
  // matching room_id === lawyer.id gives the real, joinable room — no seed
  // data involved. Polled every 15s; "active" means the lawyer is online (their app
  // pinged within 150s), not that anyone is in the room.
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
            {selectedArea === ALL_AREAS ? 'All Attorneys' : selectedArea}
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

        {/* Same permission-request UX as the former lawyers directory:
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
        <FilterBar areas={practiceAreas} selectedArea={selectedArea} onAreaChange={setSelectedArea} />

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
                    onBook={(l) => sheet.open(`/book/${l.id}`, { lawyer: l })}
                  />
                ))}
              </Box>
            ) : (
              <>
                {filteredLawyers.length > 1 && isWideCarousel && (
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
                <Box
                  onTouchStart={handleCarouselTouchStart}
                  onTouchEnd={handleCarouselTouchEnd}
                  sx={{ position: 'relative', width: '100%', minHeight: 384, overflow: 'hidden' }}
                >
                  {filteredLawyers.map((lawyer, i) => {
                    const n = filteredLawyers.length;
                    // Shortest signed circular distance from the active index
                    // — pure state + transform, no real DOM
                    // scrolling, so there's no scroll-snap boundary/animation
                    // fight that can get stuck short of the first/last card.
                    let offset = i - activeCardIndex;
                    offset = ((offset % n) + n) % n;
                    if (offset > n / 2) offset -= n;

                    const distance = Math.abs(offset);
                    const isActive = offset === 0;
                    const visible = distance <= carouselVisibleRange;
                    // Barely scaled now that neighbours no longer overlap — they are peers
                    // in a row of three, not cards receding into a stack. The dimming alone
                    // is enough to say which one is active.
                    const restScale = isActive ? 1 : 0.95;
                    const restOpacity = visible ? (isActive ? 1 : 0.62) : 0;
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
                          // Every card on screen is usable, not just the middle one. The
                          // neighbours render at 62% opacity and were silently swallowing
                          // clicks, which reads as broken rather than as depth.
                          pointerEvents: visible ? 'auto' : 'none',
                          cursor: isActive ? 'default' : 'pointer',
                          transition: 'transform 500ms cubic-bezier(0.22, 1, 0.36, 1), opacity 500ms cubic-bezier(0.22, 1, 0.36, 1)',
                          '&:hover': isActive ? {
                            transform: `translate(-50%, -50%) translateX(${offset * carouselSpacing}px) translateY(-8px) scale(${restScale})`,
                          } : undefined,
                        }}
                        onClick={(e: React.MouseEvent) => {
                          if (isActive) return;
                          // A click on the card's own button is that button's, not a request
                          // to rotate — otherwise a neighbour's Book/Join could never be
                          // reached, only centred.
                          if ((e.target as HTMLElement).closest('button, a')) return;
                          setActiveCardIndex(i);
                        }}
                      >
                        <LawyerCard
                          lawyer={lawyer}
                          roomActive={!!activeLawyerRooms[lawyer.id]}
                          onJoin={(l) => setPreviewLawyer(l)}
                          onBook={(l) => sheet.open(`/book/${l.id}`, { lawyer: l })}
                        />
                      </Box>
                    );
                  })}
                </Box>
                {/* Below `md` the arrows sit here rather than over the cards. A single card
                    fills the width at that size, so an overlaid arrow has nothing to sit on
                    but the card itself — it covered the content and was awkward to hit.
                    Swiping the cards does the same job; these stay for discoverability. */}
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.5, mt: 1.5 }}>
                  {!isWideCarousel && filteredLawyers.length > 1 && (
                    <IconButton size="small" aria-label="Previous lawyer" onClick={() => advanceCard(-1)}>
                      <ChevronLeftIcon />
                    </IconButton>
                  )}
                  {/* One dot per lawyer is unbounded: a dot's specified size IS its minimum,
                      so the row cannot shrink and crosses a phone viewport at ~23 lawyers.
                      Past that a counter says the same thing in constant width. */}
                  {filteredLawyers.length > DOT_INDICATOR_LIMIT ? (
                    <Typography variant="caption" color="text.secondary">
                      {activeCardIndex + 1} / {filteredLawyers.length}
                    </Typography>
                  ) : (
                    <Box sx={{ display: 'flex', justifyContent: 'center', gap: 0.75 }}>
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
                  {!isWideCarousel && filteredLawyers.length > 1 && (
                    <IconButton size="small" aria-label="Next lawyer" onClick={() => advanceCard(1)}>
                      <ChevronRightIcon />
                    </IconButton>
                  )}
                </Box>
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
          {/* Preview upcoming sessions only — completed and cancelled ones belong on the
              Bookings page's "Past rooms" section, not this "what's next" strip. Same hook
              the ribbon above already uses, so both read one source. */}
          {(() => {
            const upcoming = myConsultations.filter(c => c.status !== 'completed' && c.status !== 'cancelled');
            const shown = upcoming.slice(0, DASHBOARD_CONSULTATIONS);
            const hidden = upcoming.length - shown.length;
            return (
              // Wraps instead of scrolling sideways. The strip used to be a permanent
              // horizontal scroller, so the dashboard carried a scrollbar even with one
              // card in it; anything past what fits here is reached through the
              // Consultations page rather than by dragging this row.
              <Box sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', lg: `repeat(${DASHBOARD_CONSULTATIONS}, 1fr)` },
                gap: 2,
              }}>
                {shown.map(cons => (
                  <ConsultationCard key={cons.id} consultation={cons} onChanged={refetchConsultations} />
                ))}
                {/* Only when there is genuinely a remainder. With an empty list the tile
                    was inviting you to "See all consultations" with nothing behind it. */}
                {hidden > 0 && (
                  <ButtonBase
                    onClick={() => navigate('/consultations')}
                    sx={{
                      p: 2,
                      minHeight: 140,
                      border: '2px dashed',
                      borderColor: 'divider',
                      borderRadius: 1,
                      textAlign: 'center',
                    }}
                  >
                    <Typography variant="body2" color="textSecondary">
                      {`${hidden} more consultation${hidden === 1 ? '' : 's'} →`}
                    </Typography>
                  </ButtonBase>
                )}
              </Box>
            );
          })()}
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
        {sheet.element}
      </Container>
    </Box>
  );
}

export default CHome;
