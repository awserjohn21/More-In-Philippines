import { useEffect, useMemo, useState } from 'react';
import { Alert, Avatar, Box, Button, Card, Chip, Skeleton, Typography } from '@mui/material';
import { keyframes } from '@mui/system';
import { alpha, type Theme } from '@mui/material/styles';
import VerifiedIcon from '@mui/icons-material/Verified';
import api, { extractApiError } from '../Utils/apiClient';
import { useProductName } from '../States/BrandingState';
import {
  byVerificationsThenName, safeHttpUrl, siteHost,
  type FederationSummary, type SummaryOrg,
} from './orgDirectory';

const CARD_W = 248;
const BAND = 44;
const AVATAR = 56;
const FEATURED_AVATAR = 72;

const enter = keyframes`
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const band = (t: Theme) =>
  `linear-gradient(120deg, ${t.palette.brand?.sidebar ?? t.palette.primary.dark}, ${t.palette.primary.main})`;

/** The /organizations page body: the organizations this firm verified as large featured cards,
 *  a short note on what "verified" means, then the other organizations this instance knows, from
 *  `GET /api/federation/summary`. Names and logos are third-party data, shown as plain text and
 *  images only. */
export default function OrganizationShowcase() {
  const productName = useProductName();
  const [summary, setSummary] = useState<FederationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<FederationSummary>('/api/federation/summary')
      .then(({ data }) => { if (!cancelled) setSummary(data); })
      .catch((err) => { if (!cancelled) setError(extractApiError(err)); });
    return () => { cancelled = true; };
  }, []);

  const firm = summary?.host.name || productName;
  const { verified, others } = useMemo(() => {
    const sorted = [...(summary?.orgs ?? [])].sort(byVerificationsThenName);
    return { verified: sorted.filter((o) => o.verified_by_us), others: sorted.filter((o) => !o.verified_by_us) };
  }, [summary]);

  if (error) return <Alert severity="warning">{error}</Alert>;
  const loading = summary === null;

  return (
    <Box
      sx={{
        display: 'grid',
        gap: 4,
        alignItems: 'start',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 300px' },
        gridTemplateAreas: { xs: '"featured" "explainer" "all"', md: '"featured explainer" "all explainer"' },
      }}
    >
      <Box sx={{ gridArea: 'featured' }}>
        <FeaturedBlock title={`Verified by ${firm}`} orgs={verified} loading={loading} empty={`${firm} has not verified any organization yet.`} />
      </Box>
      <Box component="aside" aria-labelledby="org-verified-meaning" sx={{ gridArea: 'explainer', position: { md: 'sticky' }, top: { md: 88 } }}>
        <Box sx={{ ...tintSx, p: 2.5 }}>
          <Typography id="org-verified-meaning" component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.4rem', mb: 1 }}>
            What does verified mean?
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
            Each firm keeps its own list of MoreInLaw organizations and compares notes with the others. A firm verifies an
            organization when it vouches for it. This page shows how many firms have verified each organization, never which firms.
          </Typography>
        </Box>
      </Box>
      <Box sx={{ gridArea: 'all' }}>
        <Section title="All organizations" orgs={others} loading={loading} empty="No organizations are listed yet." />
      </Box>
    </Box>
  );
}

function FeaturedBlock({ title, orgs, loading, empty }: { title: string; orgs: SummaryOrg[]; loading: boolean; empty: string }) {
  return (
    <Box component="section" aria-label={title} sx={{ ...tintSx, p: { xs: 2, md: 3 } }}>
      <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.6rem', mb: 1.5 }}>
        {title}
      </Typography>
      {!loading && orgs.length === 0 ? (
        <Typography color="text.secondary">{empty}</Typography>
      ) : (
        <Box
          role="list"
          aria-label={title}
          aria-busy={loading}
          sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(auto-fill, minmax(300px, 1fr))' }, gap: 2 }}
        >
          {(loading ? Array.from({ length: 2 }, () => null) : orgs).map((o, i) => (
            <Box key={o?.coord ?? `sk-${i}`} role={o ? 'listitem' : undefined} sx={{ minWidth: 0 }}>
              {o ? <FeaturedCard org={o} /> : <FeaturedSkeleton />}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

function FeaturedCard({ org }: { org: SummaryOrg }) {
  const href = safeHttpUrl(org.url);
  const n = org.verified_by_count;
  return (
    <Card elevation={0} component="article" aria-label={org.name} sx={{ ...cardSx, p: 2.5, gap: 1, flexDirection: 'column' }}>
      <Avatar
        src={safeHttpUrl(org.picture) || undefined}
        alt=""
        slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
        sx={{ width: FEATURED_AVATAR, height: FEATURED_AVATAR, fontSize: '1.8rem', bgcolor: 'brand.band', color: 'primary.main' }}
      >
        {org.name.charAt(0).toUpperCase()}
      </Avatar>
      <Typography component="h3" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.4rem', fontWeight: 600, lineHeight: 1.25, overflowWrap: 'anywhere' }}>
        {org.name}
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
        {siteHost(org.url)}
      </Typography>
      {n > 0 && (
        <Chip
          label={`✓ Verified by ${n} ${n === 1 ? 'firm' : 'firms'}`}
          size="small"
          sx={{ alignSelf: 'flex-start', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'text.primary', fontWeight: 600 }}
        />
      )}
      {href && (
        <Button
          component="a"
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          variant="contained"
          size="small"
          sx={{ mt: 'auto', alignSelf: 'flex-start', minHeight: 44, textTransform: 'none', fontWeight: 600 }}
        >
          Visit portal →
        </Button>
      )}
    </Card>
  );
}

function FeaturedSkeleton() {
  return (
    <Card elevation={0} aria-hidden sx={{ ...cardSx, p: 2.5, gap: 1 }}>
      <Skeleton variant="circular" width={FEATURED_AVATAR} height={FEATURED_AVATAR} />
      <Skeleton variant="text" width="70%" height={32} />
      <Skeleton variant="text" width="40%" />
      <Skeleton variant="rounded" width={120} height={44} />
    </Card>
  );
}

function Section({ title, orgs, loading, empty }: { title: string; orgs: SummaryOrg[]; loading: boolean; empty: string }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.6rem', mb: 1.5 }}>
        {title}
      </Typography>
      {!loading && orgs.length === 0 ? (
        <Typography color="text.secondary">{empty}</Typography>
      ) : (
        <Box
          role="list"
          aria-label={title}
          aria-busy={loading}
          sx={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_W}px, 1fr))`, gap: 2 }}
        >
          {(loading ? Array.from({ length: 4 }, () => null) : orgs).map((o, i) => (
            <Box key={o?.coord ?? `sk-${i}`} role={o ? 'listitem' : undefined} sx={{ minWidth: 0 }}>
              {o ? <OrgCard org={o} index={i} /> : <OrgSkeleton />}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

function OrgCard({ org, index }: { org: SummaryOrg; index: number }) {
  const href = safeHttpUrl(org.url);
  const n = org.verified_by_count;
  return (
    <Card
      elevation={0}
      component="article"
      aria-label={org.name}
      sx={{
        ...cardSx,
        animation: `${enter} 240ms ease-out both`,
        animationDelay: `${Math.min(index, 8) * 40}ms`,
        '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      }}
    >
      <Box aria-hidden sx={{ height: BAND, background: band, position: 'relative' }}>
        {org.verified_by_us && (
          <Chip
            icon={<VerifiedIcon />}
            label="Verified by us"
            size="small"
            sx={{
              position: 'absolute', top: 8, right: 8, fontWeight: 700,
              bgcolor: '#E8B730', color: '#3B2A00',
              '& .MuiChip-icon': { color: '#3B2A00' },
            }}
          />
        )}
      </Box>
      {/* Flex wrapper: an inline-flex avatar would sit on the text baseline. */}
      <Box sx={{ display: 'flex', px: 2, mt: `-${AVATAR / 2}px` }}>
        <Avatar
          src={safeHttpUrl(org.picture) || undefined}
          alt=""
          slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
          sx={{
            width: AVATAR, height: AVATAR, fontSize: '1.3rem',
            bgcolor: 'brand.band', color: 'primary.main',
            border: '3px solid', borderColor: 'brand.card',
          }}
        >
          {org.name.charAt(0).toUpperCase()}
        </Avatar>
      </Box>
      <Box sx={{ px: 2, pt: 1, pb: 2, display: 'flex', flexDirection: 'column', gap: 0.75, flexGrow: 1, minWidth: 0 }}>
        <Typography component="h3" sx={{ fontSize: '1rem', fontWeight: 700, lineHeight: 1.3, overflowWrap: 'anywhere' }}>
          {org.name}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {siteHost(org.url)}
        </Typography>
        {n > 0 && (
          <Chip
            label={`✓ Verified by ${n} ${n === 1 ? 'firm' : 'firms'}`}
            size="small"
            sx={{ alignSelf: 'flex-start', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'text.primary', fontWeight: 600 }}
          />
        )}
        {org.is_self ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 'auto', fontWeight: 600 }}>
            This site
          </Typography>
        ) : (
          href && (
            <Button
              component="a"
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              size="small"
              sx={{ mt: 'auto', alignSelf: 'flex-start', minHeight: 44, textTransform: 'none', fontWeight: 600 }}
            >
              Visit ↗
            </Button>
          )
        )}
      </Box>
    </Card>
  );
}

function OrgSkeleton() {
  return (
    <Card elevation={0} aria-hidden sx={cardSx}>
      <Skeleton variant="rectangular" height={BAND} />
      <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Skeleton variant="text" width="60%" height={28} />
        <Skeleton variant="text" width="40%" />
        <Skeleton variant="rounded" width={72} height={32} />
      </Box>
    </Card>
  );
}

const tintSx = {
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 3,
  bgcolor: (t: Theme) => alpha(t.palette.primary.main, 0.05),
} as const;

const cardSx = {
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 3,
  bgcolor: 'brand.card',
  height: '100%',
} as const;
