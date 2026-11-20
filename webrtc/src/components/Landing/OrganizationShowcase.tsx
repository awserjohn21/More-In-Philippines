// Lists the organizations this firm has verified, beside a summary of them. It goes wrong as a warning
// that organizations could not load, or counts that do not match the list. This runs when someone
// opens Organizations from the top bar.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Avatar, Box, Button, Skeleton, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import VerifiedIcon from '@mui/icons-material/Verified';
import VerifiedOutlinedIcon from '@mui/icons-material/VerifiedOutlined';
import api, { extractApiError } from '../Utils/apiClient';
import { useOrgName, useProductName } from '../States/BrandingState';
import {
  byVerificationsThenName, safeHttpUrl, siteHost,
  type FederationSummary, type SummaryOrg,
} from './orgDirectory';

const GOLD = '#E8B730';
const GOLD_INK = '#3B2A00';

/** Extra width becomes more columns, not wider cards: a 4K screen shows a longer row, not giants. */
export const WIDE = '@media (min-width: 2400px)';

const serif = '"Cormorant Garamond", serif';

export default function OrganizationShowcase() {
  const orgName = useOrgName();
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

  const hostFirm = summary?.host.name || orgName || productName;
  // Only what this firm verified is shown. The summary carries every proved organization, so this
  // filter is the whole whitelist: an organization appears here once this firm verifies it.
  const verifiedOrgs = useMemo(
    () => [...(summary?.orgs ?? [])].filter((o) => o.verified_by_us).sort(byVerificationsThenName),
    [summary],
  );

  if (error) return <Alert severity="warning">{error}</Alert>;
  const loading = summary === null;
  const vouched = verifiedOrgs.filter((o) => o.verified_by_count > 0).length;

  return (
    <Box
      sx={{
        display: 'grid',
        gap: { xs: 3, md: 4 },
        alignItems: 'start',
        gridTemplateColumns: {
          xs: 'minmax(0, 1fr)',
          md: 'minmax(0, 1fr) 300px',
          xl: 'minmax(0, 1fr) 340px',
        },
        [WIDE]: { gridTemplateColumns: 'minmax(0, 1fr) 380px', gap: 5 },
      }}
    >
      <Box sx={{ display: 'grid', gap: { xs: 3, md: 4 }, minWidth: 0 }}>
        <VerifiedList firm={hostFirm} orgs={verifiedOrgs} loading={loading} />
      </Box>

      <Box
        component="aside"
        aria-label="Directory information"
        sx={{ display: 'grid', gap: 1.5, position: { md: 'sticky' }, top: { md: 88 } }}
      >
        <GlanceCard loading={loading} verified={verifiedOrgs.length} vouched={vouched} />
        <MeaningCard />
      </Box>
    </Box>
  );
}

function SectionHeader({ title, count, icon }: { title: string; count?: ReactNode; icon?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1.5, mb: 1.5 }}>
      <Typography component="h2" sx={{ fontFamily: serif, fontSize: '1.5rem', lineHeight: 1.2, display: 'flex', alignItems: 'center', gap: 1 }}>
        {icon}
        {title}
      </Typography>
      {count}
    </Box>
  );
}

function CountLabel({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
      {children}
    </Typography>
  );
}

function OrgLogo({ org, size, sealed = false }: { org: SummaryOrg; size: number; sealed?: boolean }) {
  return (
    <Box sx={{ position: 'relative', flexShrink: 0 }}>
      <Avatar
        src={safeHttpUrl(org.picture) || undefined}
        alt=""
        variant="rounded"
        slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
        sx={{
          width: size, height: size, borderRadius: 2, fontSize: size * 0.42, fontWeight: 600,
          bgcolor: (t) => alpha(t.palette.primary.main, 0.08), color: 'primary.main',
        }}
      >
        {org.name.charAt(0).toUpperCase()}
      </Avatar>
      {sealed && (
        <Box
          role="img"
          aria-label="Verified seal"
          sx={{
            position: 'absolute', right: -5, bottom: -5, width: 20, height: 20, borderRadius: '50%',
            display: 'grid', placeItems: 'center', bgcolor: GOLD, color: GOLD_INK,
            border: '2px solid', borderColor: 'brand.card',
          }}
        >
          <VerifiedIcon sx={{ fontSize: 12 }} />
        </Box>
      )}
    </Box>
  );
}

function VerifiedList({ firm, orgs, loading }: { firm: string; orgs: SummaryOrg[]; loading: boolean }) {
  const title = `Verified by ${firm}`;
  return (
    <Box component="section" aria-label={title}>
      <SectionHeader
        title={title}
        icon={<VerifiedIcon aria-hidden sx={{ color: GOLD }} />}
        count={!loading && orgs.length > 0 && <CountLabel>{orgs.length} verified</CountLabel>}
      />
      {!loading && orgs.length === 0 ? (
        <EmptyState
          icon={<VerifiedOutlinedIcon />}
          message={`${firm} has not verified any organization yet.`}
          hint="Organizations this firm verifies appear here."
        />
      ) : (
        <Box
          component="ul"
          role="list"
          aria-label={title}
          aria-busy={loading}
          sx={{
            ...cardSx, m: 0, p: 0, listStyle: 'none', overflow: 'hidden',
            [WIDE]: { display: 'grid', gridTemplateColumns: '1fr 1fr' },
          }}
        >
          {(loading ? Array.from({ length: 2 }, () => null) : orgs).map((o, i) => (
            <Box
              component="li"
              key={o?.coord ?? `sk-${i}`}
              role={o ? 'listitem' : undefined}
              // The last row's line is hidden by the card's own border, so no row needs special-casing.
              sx={{ borderBottom: '1px solid', borderColor: 'divider', mb: '-1px' }}
            >
              {o ? <VerifiedRow org={o} /> : <RowSkeleton />}
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}

function VerifiedRow({ org }: { org: SummaryOrg }) {
  const href = safeHttpUrl(org.url);
  const n = org.verified_by_count;
  return (
    <Box
      component="article"
      aria-label={org.name}
      sx={{
        display: 'flex', alignItems: 'center', gap: 2, px: 2.25, py: 1.5, flexWrap: { xs: 'wrap', sm: 'nowrap' },
        transition: 'background-color 140ms',
        '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.035) },
      }}
    >
      <OrgLogo org={org} size={40} sealed />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="h3" sx={{ fontFamily: serif, fontSize: '1.15rem', fontWeight: 600, lineHeight: 1.2, overflowWrap: 'anywhere' }}>
          {org.name}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
          {siteHost(org.url)}
        </Typography>
      </Box>
      {n > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
          {`Vouched for by ${n} ${n === 1 ? 'firm' : 'firms'}`}
        </Typography>
      )}
      {org.is_self ? (
        <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600, flexShrink: 0 }}>
          This site
        </Typography>
      ) : (
        href && (
          <Button
            component="a"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            variant="outlined"
            size="small"
            sx={{ flexShrink: 0, minHeight: 36, textTransform: 'none', fontWeight: 600, ml: { xs: 'auto', sm: 0 } }}
          >
            Visit portal →
          </Button>
        )
      )}
    </Box>
  );
}

function GlanceCard({ loading, verified, vouched }: { loading: boolean; verified: number; vouched: number }) {
  const rows: [string, number][] = [
    ['Verified by us', verified],
    ['Vouched for by a firm', vouched],
  ];
  return (
    <Box role="group" aria-label="Directory summary" sx={{ ...cardSx, px: 2.25, py: 1.75 }}>
      <Typography component="h2" sx={{ fontFamily: serif, fontSize: '1.2rem', lineHeight: 1.2, mb: 0.5 }}>
        At a glance
      </Typography>
      <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {rows.map(([label, value]) => (
          <Box
            component="li"
            key={label}
            sx={{
              display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2, py: 0.625,
              '&:not(:last-of-type)': { borderBottom: '1px solid', borderColor: 'divider' },
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {label}
            </Typography>
            {loading ? (
              <Skeleton variant="text" width={24} />
            ) : (
              <Typography
                data-stat-value
                component="span"
                sx={{ fontFamily: serif, fontSize: '1.3rem', fontWeight: 600, lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}
              >
                {value}
              </Typography>
            )}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

const STEPS = [
  'Each firm keeps its own list of MoreInLaw organizations and compares notes with the others.',
  'A firm verifies an organization when it vouches for it.',
  'This page shows how many firms have verified each organization, never which firms.',
];

function MeaningCard() {
  return (
    <Box aria-labelledby="org-verified-meaning" sx={{ ...cardSx, px: 2.25, py: 1.75 }}>
      <Typography id="org-verified-meaning" component="h2" sx={{ fontFamily: serif, fontSize: '1.2rem', lineHeight: 1.2, mb: 1 }}>
        What does verified mean?
      </Typography>
      <Box component="ol" role="list" aria-label="How verification works" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1 }}>
        {STEPS.map((text, i) => (
          <Box component="li" key={text} sx={{ display: 'flex', gap: 1.25, alignItems: 'flex-start' }}>
            <Box
              aria-hidden
              sx={{
                flexShrink: 0, width: 22, height: 22, mt: 0.125, borderRadius: '50%', display: 'grid', placeItems: 'center',
                fontWeight: 700, fontSize: '0.75rem', bgcolor: (t) => alpha(t.palette.primary.main, 0.1), color: 'primary.main',
              }}
            >
              {i + 1}
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.8rem', lineHeight: 1.5 }}>
              {text}
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function EmptyState({ icon, message, hint }: { icon: ReactNode; message: string; hint: string }) {
  return (
    <Box sx={{ ...cardSx, textAlign: 'center', py: 2.5, px: 2.5 }}>
      <Box aria-hidden sx={{ color: 'text.disabled', mb: 1, '& svg': { fontSize: 32 } }}>
        {icon}
      </Box>
      <Typography sx={{ fontWeight: 600 }}>{message}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
        {hint}
      </Typography>
    </Box>
  );
}

function RowSkeleton() {
  return (
    <Box aria-hidden sx={{ display: 'flex', alignItems: 'center', gap: 2, px: 2.25, py: 1.5 }}>
      <Skeleton variant="rounded" width={40} height={40} />
      <Box sx={{ flex: 1 }}>
        <Skeleton variant="text" width="45%" />
        <Skeleton variant="text" width="25%" />
      </Box>
    </Box>
  );
}

/** One flat surface for every card and panel on the page. */
const cardSx = {
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 2.5,
  bgcolor: 'brand.card',
} as const;

