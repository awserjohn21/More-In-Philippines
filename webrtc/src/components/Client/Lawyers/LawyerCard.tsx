import {
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  Skeleton,
  Stack,
  Typography,
  type Theme,
} from '@mui/material';
import { keyframes } from '@mui/system';
import VerifiedIcon from '@mui/icons-material/Verified';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import VerifiedBadge from '../../Utils/VerifiedBadge';
import { useProductName } from '../../States/BrandingState';
import { lawyerLocation } from './lawyerLocation';

export interface Lawyer {
  id: string;
  name: string;
  image: string;
  /** Legal name from the directory; kept over any relay profile name. */
  legalName?: string;
  about?: string;
  npub?: string;
  address?: string;
  label?: {
    country?: string;
    region?: string;
    sub_region?: string;
    municipality?: string;
    neighborhood?: string;
    street?: string;
  };
  geohash?: string;
  distance?: number;
  specialization?: string[];
  /** Year admitted to the bar, from the lawyer's own profile; absent when they never set it. */
  practicingSince?: number;
  /** Active (non-revoked) verified-lawyer badge (`account_badges`). */
  hasBadge?: boolean;
}

const enter = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const MAX_AREAS = 3;
const MAX_AREAS_COMPACT = 2;

const cardSx = {
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 3,
  bgcolor: 'brand.card',
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  transition: 'box-shadow 180ms ease, transform 180ms ease, border-color 180ms ease',
  '&:hover, &:focus-within': {
    boxShadow: 6,
    borderColor: 'primary.main',
    transform: 'translateY(-2px)',
  },
} as const;

// A listing-only card is not clickable, so no lift; a thin accent strip carries the brand instead.
const listingSx = {
  position: 'relative',
  '&::before': {
    content: '""',
    position: 'absolute',
    inset: '0 0 auto 0',
    height: 3,
    background: (t: Theme) => `linear-gradient(90deg, ${t.palette.primary.main}, ${t.palette.brand?.goldBright ?? t.palette.secondary.main})`,
  },
  '&:hover, &:focus-within': { boxShadow: 3, borderColor: 'primary.main', transform: 'none' },
} as const;

/** Shared by the landing showcase (`compact`: no bio, so the landing page fits one
 *  screen) and anywhere a bookable card is wanted. Only approved lawyers are listed, so the avatar check
 *  is unconditional. */
export function LawyerCard({
  lawyer,
  onBook,
  index = 0,
  compact = false,
}: {
  lawyer: Lawyer;
  /** Omitted on the landing page: the card is a listing only, booking needs a sign-in. */
  onBook?: (lawyer: Lawyer) => void;
  index?: number;
  compact?: boolean;
}) {
  const productName = useProductName();
  const areas = lawyer.specialization ?? [];
  const maxAreas = compact ? MAX_AREAS_COMPACT : MAX_AREAS;
  const avatar = compact ? 48 : 64;
  const location = lawyerLocation(lawyer);
  const hasDistance = lawyer.distance !== undefined && isFinite(lawyer.distance) && lawyer.distance < 50;

  return (
    <Card
      elevation={0}
      sx={{
        ...cardSx,
        ...(onBook ? {} : listingSx),
        animation: `${enter} 260ms ease-out both`,
        animationDelay: `${index * 60}ms`,
        '@media (prefers-reduced-motion: reduce)': {
          animation: 'none',
          transition: 'none',
          '&:hover, &:focus-within': { transform: 'none' },
        },
      }}
    >
      <CardContent sx={{ p: compact ? 2 : 2.5, display: 'flex', flexDirection: 'column', gap: compact ? 1.25 : 1.5, flexGrow: 1 }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <VerifiedBadge verified avatarSize={avatar}>
            <Avatar
              src={lawyer.image || undefined}
              alt=""
              sx={{ width: avatar, height: avatar, bgcolor: 'brand.band', color: 'primary.main', fontSize: compact ? '1.2rem' : '1.5rem' }}
            >
              {lawyer.name.charAt(0).toUpperCase()}
            </Avatar>
          </VerifiedBadge>
          <Box sx={{ minWidth: 0 }}>
            {/* Body face, not the display serif: names must stay legible at card size. */}
            <Typography
              component="h3"
              sx={{ fontSize: compact ? '1rem' : '1.1rem', fontWeight: 700, lineHeight: 1.3, wordBreak: 'break-word', display: 'flex', alignItems: 'center', gap: 0.5 }}
            >
              {lawyer.name}
              {lawyer.hasBadge && (
                <Box component="img" src="/badges/badge.svg" alt={`Certified by ${productName}`} sx={{ width: 20, height: 20, flexShrink: 0 }} />
              )}
            </Typography>
            {lawyer.hasBadge && !compact && (
              <Typography variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'primary.main', fontWeight: 600 }}>
                <VerifiedIcon sx={{ fontSize: '0.9rem' }} aria-hidden />
                Verified lawyer
              </Typography>
            )}
            {hasDistance && (
              <Chip label={`${lawyer.distance!.toFixed(1)} km away`} size="small" color="success" variant="outlined" sx={{ mt: 0.5 }} />
            )}
          </Box>
        </Stack>

        {areas.length > 0 && (
          <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 0.75 }}>
            {areas.slice(0, maxAreas).map((a) => (
              <Chip key={a} label={a} size="small" variant="outlined" sx={{ color: 'text.primary' }} />
            ))}
            {areas.length > maxAreas && (
              <Chip label={`+${areas.length - maxAreas}`} size="small" aria-label={`${areas.length - maxAreas} more practice areas`} />
            )}
          </Stack>
        )}

        {!compact && lawyer.about && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden', lineHeight: 1.6 }}
          >
            {lawyer.about}
          </Typography>
        )}

        {location && (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', minWidth: 0 }}>
            <PlaceOutlinedIcon sx={{ fontSize: '0.95rem', color: 'text.secondary', flexShrink: 0 }} />
            <Typography variant="caption" color="text.secondary" noWrap sx={{ lineHeight: 1.5 }}>
              {location}
            </Typography>
          </Stack>
        )}

        {onBook && (
          <Box sx={{ mt: 'auto', pt: 1 }}>
            <Button
              variant="contained"
              fullWidth
              onClick={() => onBook(lawyer)}
              aria-label={`Book appointment with ${lawyer.name}`}
              sx={{ borderRadius: 999, letterSpacing: '0.02em', fontWeight: 700, minHeight: 44 }}
            >
              {compact ? 'Book' : 'Book appointment'}
            </Button>
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

export function LawyerCardSkeleton({ compact = false, bookable = true }: { compact?: boolean; bookable?: boolean }) {
  const avatar = compact ? 48 : 64;
  return (
    <Card elevation={0} aria-hidden sx={{ ...cardSx, '&:hover, &:focus-within': { transform: 'none' } }}>
      <CardContent sx={{ p: compact ? 2 : 2.5, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center' }}>
          <Skeleton variant="circular" width={avatar} height={avatar} sx={{ flexShrink: 0 }} />
          <Skeleton variant="text" width="55%" height={30} />
        </Stack>
        <Skeleton variant="text" width="90%" />
        <Skeleton variant="text" width="70%" />
        {bookable && <Skeleton variant="rounded" width="100%" height={44} sx={{ mt: 1 }} />}
      </CardContent>
    </Card>
  );
}
