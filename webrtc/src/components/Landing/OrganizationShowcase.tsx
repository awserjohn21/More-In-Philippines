import { useEffect, useRef, useState } from 'react';
import { Alert, Avatar, Box, Button, Card, CardContent, IconButton, Skeleton, Typography, useMediaQuery, useTheme } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { SimplePool } from 'nostr-tools';
import api from '../Utils/apiClient';
import {
  ORG_ENTRY_KIND, ORG_LIST_D, ORG_LIST_KIND, newestPerSlug, safeHttpUrl, slugOfCoord, withTimeout,
  type OrgDirectoryInfo, type OrgEntry,
} from './orgDirectory';

const CARD_W = 248;
const LIST_WAIT_MS = 5000;
const ENTRY_WAIT_MS = 6000;
const MAX_ORGS = 50;

/** Organization listing: a snap-scrolling row, or with `grid` a responsive grid (the
 *  /organizations page). The list (kind 30779, host-signed) picks and orders; entries (kind 30778)
 *  are accepted only if the maintainer signed them and the list names them. */
export default function OrganizationShowcase({ grid = false }: { grid?: boolean }) {
  const theme = useTheme();
  const showArrows = useMediaQuery(theme.breakpoints.up('md'));
  const [orgs, setOrgs] = useState<OrgEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let pool: SimplePool | null = null;
    let relays: string[] = [];

    (async () => {
      try {
        const { data } = await api.get<OrgDirectoryInfo>('/api/org_directory');
        if (cancelled) return;
        const maintainer = data.maintainer_pubkey;
        relays = data.relays ?? [];
        if (!maintainer || relays.length === 0) {
          setLoading(false);
          return;
        }

        pool = new SimplePool();
        // Ordered coordinates from the host's list; the API's copy covers silent relays.
        let coords: string[] = data.listed ?? [];
        if (data.host_pubkey) {
          const evs = await withTimeout(
            pool.querySync(relays, { kinds: [ORG_LIST_KIND], authors: [data.host_pubkey], '#d': [ORG_LIST_D] }, { maxWait: LIST_WAIT_MS }),
            LIST_WAIT_MS,
            [],
          );
          const newest = evs
            .filter((e) => e.pubkey === data.host_pubkey)
            .sort((a, b) => b.created_at - a.created_at)[0];
          if (newest) coords = newest.tags.filter((t) => t[0] === 'a' && t[1]).map((t) => t[1]);
        }
        if (cancelled) return;

        const slugs: string[] = [];
        const own = data.own ? (data.own.includes(':') ? slugOfCoord(data.own, maintainer) : data.own) : null;
        if (own) slugs.push(own);
        for (const c of coords) {
          const s = slugOfCoord(c, maintainer);
          if (s && !slugs.includes(s)) slugs.push(s);
        }
        const wanted = slugs.slice(0, MAX_ORGS);
        if (wanted.length === 0) {
          setLoading(false);
          return;
        }

        const events = await withTimeout(
          pool.querySync(relays, { kinds: [ORG_ENTRY_KIND], authors: [maintainer], '#d': wanted }, { maxWait: ENTRY_WAIT_MS }),
          ENTRY_WAIT_MS,
          [],
        );
        if (cancelled) return;
        const found = newestPerSlug(events, maintainer);
        setOrgs(wanted.map((s) => found.get(s)).filter((e): e is OrgEntry => !!e));
        setLoading(false);
      } catch {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      } finally {
        pool?.close(relays);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const scrollBy = (dir: 1 | -1) =>
    scroller.current?.scrollBy({ left: dir * (CARD_W + 16) * 2, behavior: 'smooth' });

  if (error) return <Alert severity="warning">Could not load organizations right now.</Alert>;

  if (!loading && orgs.length === 0) {
    return <Typography color="text.secondary" sx={{ textAlign: 'center' }}>No organizations are listed yet.</Typography>;
  }

  return (
    <Box sx={{ position: 'relative' }}>
      {!grid && showArrows && !loading && orgs.length > 3 && (
        <>
          <IconButton aria-label="Previous organizations" onClick={() => scrollBy(-1)} sx={{ ...arrowSx, left: -12 }}>
            <ChevronLeftIcon />
          </IconButton>
          <IconButton aria-label="Next organizations" onClick={() => scrollBy(1)} sx={{ ...arrowSx, right: -12 }}>
            <ChevronRightIcon />
          </IconButton>
        </>
      )}
      {/* Focusable so keyboard users can scroll it with the arrow keys. */}
      <Box
        ref={scroller}
        role="list"
        aria-label="Organizations"
        aria-busy={loading}
        tabIndex={grid ? undefined : 0}
        sx={{
          display: grid ? 'grid' : 'flex',
          gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_W}px, 1fr))`,
          gap: 2,
          overflowX: grid ? 'visible' : 'auto',
          scrollSnapType: grid ? 'none' : 'x mandatory',
          scrollbarWidth: 'thin',
          scrollbarColor: (t) => `${t.palette.primary.main} transparent`,
          py: 1,
          px: 0.5,
          borderRadius: 3,
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
          '@media (prefers-reduced-motion: reduce)': { scrollBehavior: 'auto' },
        }}
      >
        {(loading ? Array.from({ length: 4 }, () => null) : orgs).map((o, i) => (
          <Box
            key={o?.coord ?? `sk-${i}`}
            role={o ? 'listitem' : undefined}
            sx={grid ? { minWidth: 0 } : { flex: `0 0 ${CARD_W}px`, maxWidth: '80vw', scrollSnapAlign: 'start' }}
          >
            {o ? <OrgCard org={o} /> : <OrgSkeleton />}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function OrgCard({ org }: { org: OrgEntry }) {
  const href = safeHttpUrl(org.url);
  return (
    <Card elevation={0} sx={cardSx}>
      <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1, height: '100%' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          {/* Plain text only: names and abouts come from third-party events and are never HTML. */}
          <Avatar
            src={org.picture || undefined}
            alt=""
            slotProps={{ img: { referrerPolicy: 'no-referrer' } }}
            sx={{ width: 48, height: 48, bgcolor: 'primary.main', color: 'primary.contrastText' }}
          >
            {org.name.charAt(0).toUpperCase()}
          </Avatar>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.25, overflowWrap: 'anywhere' }}>
            {org.name}
          </Typography>
        </Box>
        {org.about && (
          <Typography
            variant="body2"
            color="text.secondary"
            sx={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}
          >
            {org.about}
          </Typography>
        )}
        {href && (
          <Button
            component="a"
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            size="small"
            sx={{ mt: 'auto', alignSelf: 'flex-start', minHeight: 44, textTransform: 'none', fontWeight: 600 }}
          >
            Visit
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function OrgSkeleton() {
  return (
    <Card elevation={0} aria-hidden sx={cardSx}>
      <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Skeleton variant="circular" width={48} height={48} sx={{ flexShrink: 0 }} />
          <Skeleton variant="text" width="55%" height={28} />
        </Box>
        <Skeleton variant="text" width="90%" />
        <Skeleton variant="rounded" width={72} height={32} />
      </CardContent>
    </Card>
  );
}

const cardSx = {
  border: '1px solid',
  borderColor: 'divider',
  borderRadius: 3,
  bgcolor: 'brand.card',
  height: '100%',
} as const;

const arrowSx = {
  position: 'absolute',
  top: '50%',
  transform: 'translateY(-50%)',
  zIndex: 2,
  bgcolor: 'background.paper',
  border: '1px solid',
  borderColor: 'divider',
  boxShadow: 2,
  '&:hover': { bgcolor: 'background.paper', borderColor: 'primary.main' },
} as const;
