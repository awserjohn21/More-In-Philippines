import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { Alert, Box, Typography, useMediaQuery, useTheme } from '@mui/material';
import { SimplePool, nip19 } from 'nostr-tools';
import api from '../../Utils/apiClient';
import { reachableProfileRelays, resolveDisplayName, sanitizeBio } from '../../Utils/NostrUtilsGlobal';
import type { Lawyer } from './LawyerCard';
import { LawyerProfileCard, LawyerProfileCardSkeleton } from './LawyerProfileCard';
import { Pager, PhonePager } from '../../SuperAdmin/hostChrome';
import { directoryLawyerName, legalNameOf } from '../../Utils/npubDisplay';

// A phone page: a two-column gallery of six roomy tiles (the page scrolls there).
const PAGE_PHONE = 6;
// A sideways swipe of at least this many px, more horizontal than vertical, turns the page.
const SWIPE_PX = 50;
// With `fitHeight` the grid's rows (at least FIT_ROWS) share the available height, so the
// cards resize with the window and nothing is left under the list. A card is never taller
// than MAX_ASPECT × its width, nor wider than MAX_W: a tall (portrait) or very wide (4K)
// window gets more rows or columns, not stretched cards.
// CARD_H is the height without `fitHeight`; MIN_H keeps a card readable on a very short window.
const FIT_ROWS = 2;
const MAX_ASPECT = 1.3;
const MAX_W = 480;
const CARD_H = 240;
const MIN_H = 180;
const GAP = 16;

/** Columns, rows and row height that fill a list area of `width` x `height` px with cards. */
export function fitLawyerGrid(width: number, height: number, minCols: number): { cols: number; rows: number; height: number } {
  const h = height - 16; // 16 = the grid's vertical padding (py: 1)
  const cols = Math.max(minCols, Math.ceil((width + GAP) / (MAX_W + GAP)));
  const maxH = Math.max(MIN_H, ((width - (cols - 1) * GAP) / cols) * MAX_ASPECT);
  const mostRows = Math.max(1, Math.floor((h + GAP) / (MIN_H + GAP)));
  const rows = Math.min(mostRows, Math.max(FIT_ROWS, Math.ceil((h + GAP) / (maxH + GAP))));
  return { cols, rows, height: Math.max(MIN_H, Math.floor((h - (rows - 1) * GAP) / rows)) };
}

/** Landing-page lawyer listing: approved lawyers from `/db_api/lawyers`, enriched with Nostr
 *  kind-0 profiles, one page at a time: profile cards in a grid, a tile gallery on a phone.
 *  `query` matches name or practice area; `area` keeps lawyers listing that exact area. */
export default function LawyerShowcase({
  id,
  query = '',
  area = '',
  onLawyers,
  fitHeight = false,
  onSearchEmpty,
  onPageTurn,
}: {
  id?: string;
  query?: string;
  area?: string;
  /** Receives the loaded list (with Nostr profiles as they arrive), e.g. for practice-area counts. */
  onLawyers?: (lawyers: Lawyer[]) => void;
  /** Fill the parent's height: show as many whole rows as fit and page the rest. */
  fitHeight?: boolean;
  /** True while a search or filter matches nobody (the directory itself being non-empty). */
  onSearchEmpty?: (empty: boolean) => void;
  /** A page was turned by button or swipe; `last` is true on the final page of two or more. */
  onPageTurn?: (last: boolean) => void;
}) {
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up('md'));
  const xl = useMediaQuery(theme.breakpoints.up('xl'));
  // Narrow cards: three beside the side column, four on extra-wide screens.
  const minCols = xl ? 4 : 3;
  // State, not a ref: the area remounts after a search that matched nobody, and must be re-observed.
  const [listArea, setListArea] = useState<HTMLDivElement | null>(null);
  const [fitRows, setFitRows] = useState<{ cols: number; rows: number; height: number } | null>(null);
  const fit = fitHeight && wide;

  useEffect(() => {
    const el = listArea;
    if (!fit || !el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setFitRows(fitLawyerGrid(width, height, minCols));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, listArea, minCols]);

  // Until the space is measured (or where it can't be), fall back to fixed page sizes.
  const cols = fit && fitRows ? fitRows.cols : minCols;
  const perPage = !wide ? PAGE_PHONE : cols * (fit && fitRows ? fitRows.rows : FIT_ROWS);
  const rowH = fit && fitRows ? fitRows.height : CARD_H;
  // Taller rows show more of the bio instead of empty card space.
  const bioLines = rowH >= 300 ? 4 : rowH >= 240 ? 3 : 2;
  const [page, setPage] = useState(0);
  const top = useRef<HTMLDivElement>(null);
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  // A new search or filter starts again from the first page.
  useEffect(() => setPage(0), [query, area, perPage]);
  const [lawyers, setLawyers] = useState<Lawyer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!loading) onLawyers?.(lawyers);
  }, [loading, lawyers, onLawyers]);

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
            // Legal name first, so a card is never just an npub while relays answer.
            name: directoryLawyerName(l),
            legalName: legalNameOf(l),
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
                      name: l.legalName || resolveDisplayName(meta) || meta.username || l.name,
                      image: meta.picture || meta.profileUrl || l.image,
                      about: sanitizeBio(meta.about || meta.bio || l.about || ''),
                      address: meta.address || l.address,
                      label: meta.label || l.label,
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

  const q = query.trim().toLowerCase();
  const matches = lawyers.filter((l) => {
    const areas = l.specialization ?? [];
    if (area && !areas.includes(area)) return false;
    return !q || l.name.toLowerCase().includes(q) || areas.some((a) => a.toLowerCase().includes(q));
  });
  const pageCount = Math.max(1, Math.ceil(matches.length / perPage));
  const current = Math.min(page, pageCount - 1);
  const shown = matches.slice(current * perPage, (current + 1) * perPage);

  const searchEmpty = !loading && lawyers.length > 0 && matches.length === 0;
  useEffect(() => onSearchEmpty?.(searchEmpty), [searchEmpty, onSearchEmpty]);

  const goTo = (next: number) => {
    setPage(next);
    onPageTurn?.(pageCount > 1 && next === pageCount - 1);
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    top.current?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };

  // Touch swipe: left for the next page, right for the previous one. Vertical scrolling wins
  // whenever the gesture is more up-down than sideways.
  const onTouchStart = (e: TouchEvent) => {
    const t = e.touches[0];
    touchStart.current = t ? { x: t.clientX, y: t.clientY } : null;
  };
  const onTouchEnd = (e: TouchEvent) => {
    const start = touchStart.current;
    const t = e.changedTouches[0];
    touchStart.current = null;
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) <= Math.abs(dy)) return;
    if (dx < 0 && current < pageCount - 1) goTo(current + 1);
    else if (dx > 0 && current > 0) goTo(current - 1);
  };

  if (error) return <Alert severity="warning">Could not load lawyers right now. Try the full list.</Alert>;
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
    <Box
      id={id}
      ref={top}
      sx={{ scrollMarginTop: 8, ...(fit ? { flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column' } : {}) }}
    >
      <Box ref={setListArea} sx={fit ? { flex: '1 1 auto', minHeight: 0, overflow: 'hidden', overscrollBehaviorY: 'contain' } : undefined}>
      <Box
        role="list"
        aria-label="Verified lawyers"
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        aria-busy={loading}
        sx={{
          display: 'grid',
          // The lawyers are the page's main attraction: two rows of narrow profile cards.
          gridTemplateColumns: wide ? `repeat(${cols}, minmax(0, 1fr))` : 'repeat(2, minmax(0, 1fr))',
          gap: wide ? `${GAP}px` : 1.75,
          // Rows share the measured height; the card clamps its own content to fit.
          gridAutoRows: wide ? `${rowH}px` : undefined,
          py: 1,
        }}
      >
        {(loading ? Array.from({ length: perPage }, () => null) : shown).map((l, i) => (
          <Box key={l?.id ?? `sk-${i}`} role={l ? 'listitem' : undefined} sx={{ minWidth: 0 }}>
            {wide
              ? l ? <LawyerProfileCard lawyer={l} index={i} bioLines={bioLines} /> : <LawyerProfileCardSkeleton />
              : l ? <LawyerProfileCard lawyer={l} index={i} layout="tile" /> : <LawyerProfileCardSkeleton layout="tile" />}
          </Box>
        ))}
      </Box>
      </Box>
      {!loading && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5, mt: 1.5 }}>
          <Typography variant="caption" color="text.secondary" role="status">
            {current * perPage + 1}–{current * perPage + shown.length} of {matches.length} {matches.length === 1 ? 'lawyer' : 'lawyers'}
          </Typography>
          {wide
            ? <Pager page={current} pageCount={pageCount} onChange={goTo} ellipsis />
            : <PhonePager page={current} pageCount={pageCount} onChange={goTo} />}
          {!wide && pageCount > 1 && (
            <Typography variant="caption" color="text.secondary" sx={{ width: '100%', textAlign: 'center' }}>
              Swipe left or right for more lawyers
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}
