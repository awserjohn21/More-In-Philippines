// The body of the Organizations page: counts of listed and verified organizations, the ones this
// firm verified as featured cards with a gold seal, a three-step note on what verified means, and
// the other organizations as a grid. Each block says what will appear when it is empty.
// This runs when someone opens Organizations. It goes wrong as a warning that the organizations
// could not load, a missing "Visit portal" button for an organization, or a count that does not
// match the cards below it.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Avatar, Box, Button, Card, Chip, Skeleton, Typography } from '@mui/material';
import { keyframes } from '@mui/system';
import { alpha, type Theme } from '@mui/material/styles';
import VerifiedIcon from '@mui/icons-material/Verified';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import BusinessOutlinedIcon from '@mui/icons-material/BusinessOutlined';
import api, { extractApiError } from '../Utils/apiClient';
import { useProductName } from '../States/BrandingState';
import {
  byVerificationsThenName, safeHttpUrl, siteHost,
  type FederationSummary, type SummaryOrg,
} from './orgDirectory';

const CARD_W = 248;
const BAND = 44;
const AVATAR = 56;
const FEATURED_AVATAR = 76;
const GOLD = '#E8B730';
const GOLD_INK = '#3B2A00';

const enter = keyframes`
  from { opacity: 0; transform: translateY(8px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const band = (t: Theme) =>
  `linear-gradient(120deg, ${t.palette.brand?.sidebar ?? t.palette.primary.dark}, ${t.palette.primary.main})`;

/** The /organizations page body: a stat strip, the organizations this firm verified as large
 *  featured cards with a gold seal, a numbered note on what "verified" means, then the other
 *  organizations this instance knows, from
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
  const total = verified.length + others.length;
  const vouched = [...verified, ...others].filter((o) => o.verified_by_count > 0).length;

  return (
    <>
    <StatStrip loading={loading} stats={[['Listed', total], ['Verified by us', verified.length], ['Vouched for by a firm', vouched]]} />
    <Box
      sx={{
        display: 'grid',
        gap: 4,
        mt: 4,
        alignItems: 'start',
        gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 1fr) 300px' },
        gridTemplateAreas: { xs: '"featured" "explainer" "all"', md: '"featured explainer" "all explainer"' },
      }}
    >
      <Box sx={{ gridArea: 'featured' }}>
        <FeaturedBlock
          title={`Verified by ${firm}`}
          orgs={verified}
          loading={loading}
          empty={`${firm} has not verified any organization yet.`}
          hint="Organizations this firm verifies appear here."
        />
      </Box>
      <Box component="aside" aria-labelledby="org-verified-meaning" sx={{ gridArea: 'explainer', position: { md: 'sticky' }, top: { md: 88 } }}>
        <Box sx={{ ...tintSx, p: 2.5 }}>
          <Typography id="org-verified-meaning" component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.4rem', mb: 1.5 }}>
            What does verified mean?
          </Typography>
          <Box component="ol" role="list" aria-label="How verification works" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1.75 }}>
            {STEPS.map((text, i) => (
              <Box component="li" key={text} sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
                <Box aria-hidden sx={{ flexShrink: 0, width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 700, fontSize: '0.85rem', bgcolor: GOLD, color: GOLD_INK }}>
                  {i + 1}
                </Box>
                <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.65 }}>{text}</Typography>
              </Box>
            ))}
          </Box>
        </Box>
      </Box>
      <Box sx={{ gridArea: 'all' }}>
        <Section
          title="All organizations"
          orgs={others}
          loading={loading}
          empty="No organizations are listed yet."
          hint="Organizations appear here once they register on their own portal."
        />
      </Box>
    </Box>
    </>
  );
}

const STEPS = [
  'Each firm keeps its own list of MoreInLaw organizations and compares notes with the others.',
  'A firm verifies an organization when it vouches for it.',
  'This page shows how many firms have verified each organization, never which firms.',
];

function StatStrip({ stats, loading }: { stats: [string, number][]; loading: boolean }) {
  return (
    <Box
      role="group"
      aria-label="Directory summary"
      sx={{
        display: 'grid',
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        gap: { xs: 1, sm: 2 },
        position: 'relative',
        zIndex: 1,
      }}
    >
      {stats.map(([label, value]) => (
        <Box
          key={label}
          sx={{
            ...cardSx, height: 'auto', textAlign: 'center', px: 1.5, py: { xs: 1.5, sm: 2.25 },
            boxShadow: '0 8px 24px rgba(0,0,0,0.10)',
          }}
        >
          {loading ? (
            <Skeleton variant="text" width={40} sx={{ mx: 'auto', fontSize: '2rem' }} />
          ) : (
            <Typography component="span" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: { xs: '1.9rem', sm: '2.4rem' }, fontWeight: 600, lineHeight: 1.1, color: 'primary.main' }}>
              {value}
            </Typography>
          )}
          <Typography component="span" variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: 0.3 }}>
            {label}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

function EmptyState({ message, hint, icon }: { message: string; hint: string; icon: ReactNode }) {
  return (
    <Box sx={{ textAlign: 'center', py: 4, px: 2, border: '1.5px dashed', borderColor: 'divider', borderRadius: 3 }}>
      <Box
        aria-hidden
        sx={{ width: 56, height: 56, mx: 'auto', mb: 1.5, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main' }}
      >
        {icon}
      </Box>
      <Typography sx={{ fontWeight: 600 }}>{message}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>{hint}</Typography>
    </Box>
  );
}

function FeaturedBlock({ title, orgs, loading, empty, hint }: { title: string; orgs: SummaryOrg[]; loading: boolean; empty: string; hint: string }) {
  return (
    <Box component="section" aria-label={title} sx={{ ...tintSx, p: { xs: 2, md: 3 } }}>
      <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.6rem', mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
        <VerifiedIcon aria-hidden sx={{ color: GOLD }} />
        {title}
      </Typography>
      {!loading && orgs.length === 0 ? (
        <EmptyState message={empty} hint={hint} icon={<VerifiedOutlinedIcon fontSize="large" />} />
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
    <Card elevation={0} component="article" aria-label={org.name} sx={{ ...cardSx, ...liftSx }}>
      <Box aria-hidden sx={{ height: 64, background: band }} />
      <Box sx={{ display: 'flex', px: 2.5, mt: `-${FEATURED_AVATAR / 2}px`, position: 'relative' }}>
        <Avatar
          src={safeHttpUrl(org.picture) || undefined}
          alt=""
          slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
          sx={{
            width: FEATURED_AVATAR, height: FEATURED_AVATAR, fontSize: '1.8rem',
            bgcolor: 'brand.band', color: 'primary.main', border: '4px solid', borderColor: 'brand.card',
          }}
        >
          {org.name.charAt(0).toUpperCase()}
        </Avatar>
        <Box
          role="img"
          aria-label="Verified seal"
          sx={{
            position: 'absolute', left: `calc(${FEATURED_AVATAR}px + 4px)`, top: FEATURED_AVATAR - 30,
            width: 28, height: 28, borderRadius: '50%', display: 'grid', placeItems: 'center',
            bgcolor: GOLD, color: GOLD_INK, border: '2px solid', borderColor: 'brand.card',
            boxShadow: '0 2px 6px rgba(0,0,0,0.25)',
          }}
        >
          <VerifiedIcon sx={{ fontSize: 18 }} />
        </Box>
      </Box>
      <Box sx={{ p: 2.5, pt: 1.25, display: 'flex', flexDirection: 'column', gap: 1, flexGrow: 1, minWidth: 0 }}>
        <Typography component="h3" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.45rem', fontWeight: 600, lineHeight: 1.25, overflowWrap: 'anywhere' }}>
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
      </Box>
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

function Section({ title, orgs, loading, empty, hint }: { title: string; orgs: SummaryOrg[]; loading: boolean; empty: string; hint: string }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h2" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: '1.6rem', mb: 1.5 }}>
        {title}
      </Typography>
      {!loading && orgs.length === 0 ? (
        <EmptyState message={empty} hint={hint} icon={<BusinessOutlinedIcon fontSize="large" />} />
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
        ...liftSx,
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

const liftSx = {
  transition: 'transform 160ms ease, box-shadow 160ms ease',
  '&:hover': { transform: 'translateY(-3px)', boxShadow: '0 10px 28px rgba(0,0,0,0.12)' },
  '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
} as const;
