import { Avatar, Box, Card, Chip, Skeleton, Stack, Typography } from '@mui/material';
import { keyframes } from '@mui/system';
import { alpha, type Theme } from '@mui/material/styles';
import VerifiedIcon from '@mui/icons-material/Verified';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import VerifiedBadge from '../../Utils/VerifiedBadge';
import { useProductName } from '../../States/BrandingState';
import type { Lawyer } from './LawyerCard';
import { lawyerLocation } from './lawyerLocation';

const AVATAR = 56;
const BAND = 48;
const TILE_BAND = 44;
const MAX_AREAS = 2;

const enter = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const band = (t: Theme) =>
  `linear-gradient(120deg, ${t.palette.brand?.sidebar ?? t.palette.primary.dark}, ${t.palette.primary.main})`;

const shellSx = {
  height: '100%',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 3,
  bgcolor: 'brand.card',
} as const;

/** Landing-grid card, laid out for its larger size: a brand-coloured band with the photo over
 *  it, then name, verification and place, a short bio, and the practice areas pinned to the
 *  bottom so cards in a row line up. A listing only: booking needs a sign-in. */
export function LawyerProfileCard({
  lawyer,
  index = 0,
  bioLines = 3,
  layout = 'tall',
}: {
  lawyer: Lawyer;
  index?: number;
  bioLines?: number;
  /** `tile` is the phone version: a small centred card for a two-column gallery. */
  layout?: 'tall' | 'tile';
}) {
  const productName = useProductName();
  const areas = lawyer.specialization ?? [];
  const location = lawyerLocation(lawyer);

  const photo = (size: number) => (
    <VerifiedBadge verified avatarSize={size}>
      <Avatar
        src={lawyer.image || undefined}
        alt=""
        sx={{
          width: size,
          height: size,
          fontSize: size >= 56 ? '1.3rem' : '1.15rem',
          bgcolor: 'brand.band',
          color: 'primary.main',
          // A ring in the card colour lifts the photo off the band.
          border: '3px solid',
          borderColor: 'brand.card',
        }}
      >
        {lawyer.name.charAt(0).toUpperCase()}
      </Avatar>
    </VerifiedBadge>
  );

  const heading = (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        component="h3"
        sx={{ fontSize: '1rem', fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere', display: 'flex', alignItems: 'center', gap: 0.5 }}
      >
        {lawyer.name}
        {lawyer.hasBadge && (
          <Box component="img" src="/badges/badge.svg" alt={`Certified by ${productName}`} sx={{ width: 20, height: 20, flexShrink: 0 }} />
        )}
      </Typography>
      <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', columnGap: 1.25, rowGap: 0.25, mt: 0.25 }}>
        {lawyer.hasBadge && (
          <Typography variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'primary.main', fontWeight: 600 }}>
            <VerifiedIcon sx={{ fontSize: '0.9rem' }} aria-hidden />
            Verified lawyer
          </Typography>
        )}
        {location && (
          <Typography variant="caption" color="text.secondary" noWrap sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.25, minWidth: 0 }}>
            <PlaceOutlinedIcon sx={{ fontSize: '0.95rem' }} aria-hidden />
            {location}
          </Typography>
        )}
      </Stack>
    </Box>
  );

  const bio = lawyer.about ? (
    <Typography
      variant="body2"
      color="text.secondary"
      sx={{ display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: bioLines, overflow: 'hidden', lineHeight: 1.5 }}
    >
      {lawyer.about}
    </Typography>
  ) : null;

  const chips =
    areas.length > 0 ? (
      <Stack direction="row" useFlexGap sx={{ flexWrap: 'wrap', gap: 0.75 }}>
        {areas.slice(0, MAX_AREAS).map((a) => (
          <Chip key={a} label={a} size="small" sx={{ bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'text.primary', fontWeight: 500 }} />
        ))}
        {areas.length > MAX_AREAS && (
          <Chip label={`+${areas.length - MAX_AREAS}`} size="small" variant="outlined" aria-label={`${areas.length - MAX_AREAS} more practice areas`} />
        )}
      </Stack>
    ) : null;

  const cardSx = {
    ...shellSx,
    position: 'relative',
    transition: 'box-shadow 180ms ease, border-color 180ms ease',
    '&:hover, &:focus-within': { boxShadow: 4, borderColor: 'primary.main' },
    animation: `${enter} 260ms ease-out both`,
    animationDelay: `${Math.min(index, 8) * 50}ms`,
    '@media (prefers-reduced-motion: reduce)': { animation: 'none', transition: 'none' },
  } as const;

  if (layout === 'tile') {
    // Phone gallery tile: band, centred photo over its edge, then name, verification and one
    // practice area, all centred. Two of these fit a phone row.
    const size = 64;
    return (
      <Card elevation={0} component="article" aria-label={lawyer.name} sx={cardSx}>
        <Box aria-hidden sx={{ height: TILE_BAND, background: band }} />
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: `-${size / 2}px` }}>{photo(size)}</Box>
        <Box sx={{ px: 1.5, pt: 1, pb: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 0.75, textAlign: 'center', flexGrow: 1, minWidth: 0 }}>
          <Typography
            component="h3"
            sx={{
              fontSize: '1rem',
              fontWeight: 700,
              lineHeight: 1.25,
              overflowWrap: 'anywhere',
              display: '-webkit-box',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
              overflow: 'hidden',
            }}
          >
            {lawyer.name}
          </Typography>
          {lawyer.hasBadge && (
            <Typography variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.4, color: 'primary.main', fontWeight: 600 }}>
              <VerifiedIcon sx={{ fontSize: '0.85rem' }} aria-hidden />
              Verified
            </Typography>
          )}
          {areas.length > 0 && (
            <Chip
              label={areas[0]}
              size="small"
              sx={{ mt: 'auto', maxWidth: '100%', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'text.primary', fontWeight: 500 }}
            />
          )}
        </Box>
      </Card>
    );
  }

  return (
    <Card elevation={0} component="article" aria-label={lawyer.name} sx={cardSx}>
      <Box aria-hidden sx={{ height: BAND, flexShrink: 0, background: band }} />
      {/* Flex, not a text line: an inline-flex photo would sit on the text baseline and drop
          a few pixels below the band's edge. Half the photo overlaps the band. */}
      <Box sx={{ px: 2, mt: `-${AVATAR / 2}px`, display: 'flex' }}>{photo(AVATAR)}</Box>
      <Box sx={{ px: 2, pt: 1, pb: 2, display: 'flex', flexDirection: 'column', gap: 0.75, flexGrow: 1, minWidth: 0, minHeight: 0 }}>
        {heading}
        {bio}
        {chips && <Box sx={{ mt: 'auto', pt: 0.5 }}>{chips}</Box>}
      </Box>
    </Card>
  );
}

export function LawyerProfileCardSkeleton({ layout = 'tall' }: { layout?: 'tall' | 'tile' }) {
  if (layout === 'tile') {
    return (
      <Card elevation={0} aria-hidden sx={shellSx}>
        <Skeleton variant="rectangular" height={TILE_BAND} />
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: '-32px' }}>
          <Skeleton variant="circular" width={64} height={64} />
        </Box>
        <Box sx={{ px: 1.25, pt: 0.75, pb: 1.5, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Skeleton variant="text" width="80%" height={22} />
          <Skeleton variant="text" width="50%" />
          <Skeleton variant="rounded" width="60%" height={22} sx={{ mt: 0.5 }} />
        </Box>
      </Card>
    );
  }
  return (
    <Card elevation={0} aria-hidden sx={shellSx}>
      <Skeleton variant="rectangular" height={BAND} />
      <Box sx={{ px: 2, mt: `-${AVATAR / 2}px`, display: 'flex' }}>
        <Skeleton variant="circular" width={AVATAR} height={AVATAR} />
      </Box>
      <Box sx={{ px: 2, pt: 1, pb: 2 }}>
        <Skeleton variant="text" width="60%" height={28} />
        <Skeleton variant="text" width="40%" />
        <Skeleton variant="text" width="95%" />
        <Skeleton variant="text" width="80%" />
      </Box>
    </Card>
  );
}
