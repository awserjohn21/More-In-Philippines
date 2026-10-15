import { useEffect, useRef, useState } from 'react';
import { Alert, Box, IconButton, Typography, useMediaQuery, useTheme } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { SimplePool, nip19 } from 'nostr-tools';
import api from '../../Utils/apiClient';
import { reachableProfileRelays, resolveDisplayName, sanitizeBio } from '../../Utils/NostrUtilsGlobal';
import { LawyerCard, LawyerCardSkeleton, type Lawyer } from './LawyerCard';
import { directoryLawyerName } from '../../Utils/npubDisplay';

const COLLAPSED_MAX = 12;
const CARD_W = 248;

/** Landing-page lawyer listing: approved lawyers from `/db_api/lawyers`, enriched with Nostr
 *  kind-0 profiles. A snap-scrolling row, or with `expanded` a responsive grid of every lawyer.
 *  `query` matches name or practice area; `area` keeps lawyers listing that exact area. */
export default function LawyerShowcase({
  expanded = false,
  id,
  query = '',
  area = '',
}: {
  expanded?: boolean;
  id?: string;
  query?: string;
  area?: string;
}) {
  const theme = useTheme();
  const showArrows = useMediaQuery(theme.breakpoints.up('md'));
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    let pool: SimplePool | null = null;

    (async () => {
      try {
        const resp = await api.get('/db_api/lawyers');
        if (cancelled) return;
        const raw: {
          id: number;
          npub: string;
          specialization?: string[];
          has_badge?: boolean;
          nostr_display_name?: string | null;
          verified_name?: string | null;
        }[] = resp.data ?? [];
        setLawyers(
          raw.map((l) => ({
            id: String(l.id),
            npub: l.npub,
            // Stored name first, so a card is never just an npub while relays answer.
            name: directoryLawyerName(l),
            image: '',
            specialization: l.specialization,
            hasBadge: l.has_badge,
          })),
        );
        setLoading(false);

        const authors = raw
          .map((l) => {
            try {
              const { type, data } = nip19.decode(l.npub);
              return type === 'npub' ? (data as string) : null;
            } catch {
              return null;
            }
          })
          .filter((pk): pk is string => pk !== null);
        if (authors.length === 0) return;

        pool = new SimplePool();
        // The same relay list profiles are published to, so a saved profile is found.
        const relays = await reachableProfileRelays();
        if (cancelled) {
          pool.close(relays);
          return;
        }
        const newestAt = new Map<string, number>();
        const sub = pool.subscribeMany(
          relays,
          { kinds: [0], authors },
          {
            onevent: (ev) => {
              if (cancelled) return;
              // Relays can return different edits of one profile; the newest must win.
              if (ev.created_at < (newestAt.get(ev.pubkey) ?? -1)) return;
              newestAt.set(ev.pubkey, ev.created_at);
              try {
                const meta = JSON.parse(ev.content);
                setLawyers((prev) =>
                  prev.map((l) => {
                    try {
                      if ((nip19.decode(l.npub ?? '').data as string) !== ev.pubkey) return l;
                    } catch {
                      return l;
                    }
                    return {
                      ...l,
                      name: resolveDisplayName(meta) || meta.username || l.name,
                      image: meta.picture || meta.profileUrl || l.image,
                      about: sanitizeBio(meta.about || meta.bio || l.about || ''),
                      address: meta.address || l.address,
                    };
                  }),
                );
              } catch {
                // malformed metadata: skip
              }
            },
            oneose: () => sub.close(),
          },
        );
        setTimeout(() => {
          sub.close();
          pool?.close(relays);
        }, 8000);
      } catch {
        if (!cancelled) {
          setError(true);
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const scrollBy = (dir: 1 | -1) =>
    scroller.current?.scrollBy({ left: dir * (CARD_W + 16) * 2, behavior: 'smooth' });

  if (error) return <Alert severity="warning">Could not load lawyers right now. Try the full list.</Alert>;

  const q = query.trim().toLowerCase();
  const matches = lawyers.filter((l) => {
    const areas = l.specialization ?? [];
    if (area && !areas.includes(area)) return false;
    return !q || l.name.toLowerCase().includes(q) || areas.some((a) => a.toLowerCase().includes(q));
  });
  const shown = expanded ? matches : matches.slice(0, COLLAPSED_MAX);

  if (!loading && lawyers.length === 0) {
    return <Typography color="text.secondary" sx={{ textAlign: 'center' }}>No lawyers are available yet.</Typography>;
  }
  if (!loading && matches.length === 0) {
    return (
      <Typography role="status" color="text.secondary" sx={{ textAlign: 'center', py: 2 }}>
        No lawyers match your search.
      </Typography>
    );
  }

  return (
    <Box id={id} sx={{ position: 'relative' }}>
      {!expanded && showArrows && !loading && matches.length > 3 && (
        <>
          <IconButton
            aria-label="Previous lawyers"
            onClick={() => scrollBy(-1)}
            sx={{ ...arrowSx, left: -12 }}
          >
            <ChevronLeftIcon />
          </IconButton>
          <IconButton aria-label="Next lawyers" onClick={() => scrollBy(1)} sx={{ ...arrowSx, right: -12 }}>
            <ChevronRightIcon />
          </IconButton>
        </>
      )}
      {/* Focusable so keyboard users can scroll it with the arrow keys. */}
      <Box
        ref={scroller}
        role="list"
        aria-label="Verified lawyers"
        aria-busy={loading}
        tabIndex={expanded ? undefined : 0}
        sx={{
          display: expanded ? 'grid' : 'flex',
          gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_W}px, 1fr))`,
          gap: 2,
          overflowX: expanded ? 'visible' : 'auto',
          scrollSnapType: expanded ? 'none' : 'x mandatory',
          scrollbarWidth: 'thin',
          scrollbarColor: (t) => `${t.palette.primary.main} transparent`,
          // Room for the hover lift and ring so they are not clipped by the scroll box.
          py: 1,
          px: 0.5,
          borderRadius: 3,
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
          '@media (prefers-reduced-motion: reduce)': { scrollBehavior: 'auto' },
        }}
      >
        {(loading ? Array.from({ length: 4 }, () => null) : shown).map((l, i) => (
          <Box
            key={l?.id ?? `sk-${i}`}
            role={l ? 'listitem' : undefined}
            sx={expanded ? { minWidth: 0 } : { flex: `0 0 ${CARD_W}px`, maxWidth: '80vw', scrollSnapAlign: 'start' }}
          >
            {l ? <LawyerCard lawyer={l} index={i} compact /> : <LawyerCardSkeleton compact bookable={false} />}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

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
