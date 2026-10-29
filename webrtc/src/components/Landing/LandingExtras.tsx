import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, ButtonBase, Chip, Divider, Link, Typography, alpha, useMediaQuery } from '@mui/material';
import VolunteerActivismOutlinedIcon from '@mui/icons-material/VolunteerActivismOutlined';
import WorkOutlineIcon from '@mui/icons-material/WorkOutlineOutlined';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useProductName } from '../States/BrandingState';
import type { Lawyer } from '../Client/Lawyers/LawyerCard';
import { areaCounts } from './areaCounts';
import {
  LAST_PAGE_LINE, NO_RESULTS_LINE, OBJECTION_KEYS, OBJECTION_LINES, REINFORCEMENT_KEYS, REINFORCEMENT_LINE,
  STARE_LINE, STARE_MS, TIP_MS, pickLine,
} from './landingTips';
import { seasonalProp, seasonalTip, tipsFor } from './seasonal';
import PaperMascot from '../Mascot/PaperMascot';
import { mascotSx, useBoop } from '../Mascot/mascotMotion';

const headingSx = { fontSize: '0.95rem', fontWeight: 700, lineHeight: 1.3 } as const;

const OBJECTION_GAP_MS = 1500;
const OBJECTION_SHOW_MS = 4000;

/** Keys typed into a field are the visitor's own, never part of the sequence. */
function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

/** Calls `onMatch` when the visitor enters `keys` with no pause longer than `gapMs`. */
function useKeySequence(keys: string[], gapMs: number, onMatch: () => void) {
  const latest = useRef(onMatch);
  latest.current = onMatch;
  useEffect(() => {
    let step = 0;
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      if (typingInField(e.target)) return;
      if (e.timeStamp - last > gapMs) step = 0;
      last = e.timeStamp;
      step = e.key === keys[step] ? step + 1 : e.key === keys[0] ? 1 : 0;
      if (step < keys.length) return;
      step = 0;
      latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys, gapMs]);
}

/** Practice areas with a lawyer count, as chips in the side column; picking one filters the list. */
export function PracticeAreaTiles({ lawyers, onPickArea }: { lawyers: Lawyer[]; onPickArea: (area: string) => void }) {
  const tiles = useMemo(() => areaCounts(lawyers), [lawyers]);
  if (tiles.length === 0) return null;
  return (
    <Box component="section" aria-labelledby="landing-areas">
      <Divider sx={{ my: 2 }} />
      <Typography id="landing-areas" component="h3" sx={{ ...headingSx, mb: 1 }}>
        Browse by practice area
      </Typography>
      <Box role="list" sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
        {tiles.map(({ area, count }) => (
          <Box key={area} role="listitem">
            <Chip
              label={`${area} · ${count}`}
              size="small"
              variant="outlined"
              onClick={() => onPickArea(area)}
              aria-label={`Show ${area} lawyers (${count})`}
            />
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function PromoRow({ icon, title, text, onClick }: { icon: ReactNode; title: string; text: string; onClick: () => void }) {
  return (
    <ButtonBase
      onClick={onClick}
      sx={{
        width: '100%',
        justifyContent: 'flex-start',
        textAlign: 'left',
        gap: 1.5,
        p: 1.25,
        borderRadius: 2,
        '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, 0.06) },
        '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 },
      }}
    >
      <Box
        aria-hidden
        sx={{
          display: 'grid',
          placeItems: 'center',
          width: 40,
          height: 40,
          flexShrink: 0,
          borderRadius: '50%',
          color: 'primary.main',
          bgcolor: (t) => alpha(t.palette.primary.main, 0.12),
        }}
      >
        {icon}
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography component="span" sx={{ ...headingSx, display: 'block' }}>
          {title}
        </Typography>
        <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block', lineHeight: 1.45 }}>
          {text}
        </Typography>
      </Box>
      <ChevronRightIcon sx={{ color: 'text.secondary', flexShrink: 0 }} aria-hidden />
    </ButtonBase>
  );
}

/** "Get started": one quiet card with a row for Pro Bono and a row for lawyers, each row the
 *  whole button. Stacked in the side column (`stack`); rows side by side above the list on
 *  smaller screens (`strip`). */
export function LandingPromos({ layout }: { layout: 'stack' | 'strip' }) {
  const navigate = useNavigate();
  const productName = useProductName();
  const rows = [
    <PromoRow
      key="probono"
      icon={<VolunteerActivismOutlinedIcon fontSize="small" />}
      title="Need free legal help?"
      text="Request Pro Bono after creating a free account."
      onClick={() => navigate('/signup')}
    />,
    <PromoRow
      key="join"
      icon={<WorkOutlineIcon fontSize="small" />}
      title="Are you a lawyer?"
      text={`Apply to join the verified lawyers on ${productName}.`}
      onClick={() => navigate('/admin/signup')}
    />,
  ];

  return (
    <Box
      component="section"
      aria-labelledby="landing-get-started"
      sx={{
        borderRadius: 3,
        border: '1px solid',
        borderColor: 'divider',
        bgcolor: (t) => alpha(t.palette.primary.main, t.palette.mode === 'dark' ? 0.08 : 0.04),
        p: 1.5,
      }}
    >
      <Typography id="landing-get-started" component="h3" sx={{ ...headingSx, px: 1.25, pt: 0.5, pb: 0.5 }}>
        Get started
      </Typography>
      <Box sx={{ display: 'grid', gap: 0.5, gridTemplateColumns: layout === 'strip' ? { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } : '1fr' }}>
        {rows}
      </Box>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 1.25, pt: 0.75 }}>
        Already have an account?{' '}
        <Link component="button" type="button" onClick={() => navigate('/login')} sx={{ fontWeight: 600, verticalAlign: 'baseline' }}>
          Log in
        </Link>
      </Typography>
    </Box>
  );
}

/** The paper mascot with a magnifying glass and a short tip, under the practice areas in the
 *  side column (web only). Shrinks on shorter windows and hides only on very short ones, so it never pushes
 *  the column into scrolling. */
export function LandingMascot({ noResults = false, pageTurn = null }: { noResults?: boolean; pageTurn?: { n: number; last: boolean } | null }) {
  const { booping, boop } = useBoop();
  // Fixed for the page load: the day's tip list, and a seasonal first tip shown once.
  const [today] = useState(() => new Date());
  const tips = useMemo(() => tipsFor(today), [today]);
  const prop = useMemo(() => seasonalProp(today), [today]);
  const [lead, setLead] = useState<string | null>(() => seasonalTip(today));
  const [tip, setTipRaw] = useState(0);
  const setTip = (next: (i: number) => number) => {
    setLead(null);
    setTipRaw(next);
  };
  const [paused, setPaused] = useState(false);
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  // A line said outside the tip rotation; `n` re-keys it so a repeat still animates in.
  const [aside, setAside] = useState<{ text: string; n: number } | null>(null);
  const asideTimer = useRef<number | undefined>(undefined);
  const stareTimer = useRef<number | undefined>(undefined);
  const lastLine = useRef<string | null>(null);

  useEffect(
    () => () => {
      window.clearTimeout(asideTimer.current);
      window.clearTimeout(stareTimer.current);
    },
    [],
  );

  const say = (text: string) => {
    setAside((a) => ({ text, n: (a?.n ?? 0) + 1 }));
    window.clearTimeout(asideTimer.current);
    asideTimer.current = window.setTimeout(() => setAside(null), OBJECTION_SHOW_MS);
  };

  useKeySequence(OBJECTION_KEYS, OBJECTION_GAP_MS, () => {
    lastLine.current = pickLine(OBJECTION_LINES, lastLine.current);
    boop();
    say(lastLine.current);
  });

  useKeySequence(REINFORCEMENT_KEYS, OBJECTION_GAP_MS, () => {
    boop();
    say(REINFORCEMENT_LINE);
  });

  // Restarted by every move, so it only fires for a pointer resting still on the mascot.
  const restartStare = () => {
    window.clearTimeout(stareTimer.current);
    stareTimer.current = window.setTimeout(() => say(STARE_LINE), STARE_MS);
  };
  const stopStare = () => window.clearTimeout(stareTimer.current);

  // Rotates the tip; paused while hovered or focused, and off for reduced motion (a tap still
  // moves to the next one).
  useEffect(() => {
    if (paused || reduceMotion) return;
    const id = window.setInterval(() => setTip((i) => (i + 1) % tips.length), TIP_MS);
    return () => window.clearInterval(id);
  }, [paused, reduceMotion, tips.length]);

  // Reactions to the lawyer list; `say` is read through a ref so only the cue re-runs these.
  const cue = useRef({ say, boop });
  cue.current = { say, boop };
  useEffect(() => {
    if (noResults) cue.current.say(NO_RESULTS_LINE);
  }, [noResults]);
  useEffect(() => {
    if (!pageTurn) return;
    cue.current.boop();
    if (pageTurn.last) cue.current.say(LAST_PAGE_LINE);
  }, [pageTurn]);

  const pause = { onMouseEnter: () => setPaused(true), onMouseLeave: () => setPaused(false), onFocus: () => setPaused(true), onBlur: () => setPaused(false) };

  return (
    <Box
      data-testid="landing-mascot"
      {...pause}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1,
        // Right under the practice areas, not pushed to the foot of the column: it should sit
        // above the level of the page controls.
        mt: 3,
        '@media (max-height: 760px)': { gap: 0.5, mt: 2, '& svg': { width: '120px !important' }, '& .landing-mascot-tip': { fontSize: '0.75rem' } },
        '@media (max-height: 620px)': { display: 'none' },
        // Same disc and fallbacks as StatusPage: the cream mascot needs contrast on a cream page.
        '--halo': (t) => (t.palette.mode === 'dark' ? t.palette.brand?.surface2 ?? '#1C3138' : t.palette.brand?.surfaceRaise ?? '#EBDCCB'),
        '--floor': (t) => (t.palette.mode === 'dark' ? 'rgba(0,0,0,0.45)' : 'rgba(16,45,55,0.18)'),
      }}
    >
      <Box
        sx={{
          position: 'relative',
          px: 1.5,
          py: 1,
          borderRadius: 2,
          bgcolor: 'background.paper',
          border: '1px solid',
          borderColor: 'divider',
          maxWidth: 260,
          // Room for two lines, so the bubble does not jump as tips change length.
          minHeight: 64,
          display: 'flex',
          alignItems: 'center',
          // Tail pointing down at the mascot.
          '&::after': {
            content: '""',
            position: 'absolute',
            left: '50%',
            bottom: -7,
            width: 12,
            height: 12,
            bgcolor: 'background.paper',
            borderRight: '1px solid',
            borderBottom: '1px solid',
            borderColor: 'divider',
            transform: 'translateX(-50%) rotate(45deg)',
          },
        }}
      >
        <Typography
          key={aside ? `aside-${aside.n}` : tip}
          className="landing-mascot-tip"
          variant="body2"
          data-testid="landing-mascot-tip"
          sx={{
            textAlign: 'center',
            lineHeight: 1.45,
            animation: 'mascotTipIn 400ms ease-out both',
            '@keyframes mascotTipIn': { from: { opacity: 0, transform: 'translateY(4px)' }, to: { opacity: 1, transform: 'none' } },
            '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          }}
        >
          {aside ? aside.text : lead ?? tips[tip]}
        </Typography>
      </Box>
      <Box
        component="button"
        type="button"
        onClick={() => {
          boop();
          setTip((i) => (i + 1) % tips.length);
        }}
        aria-label="Boop the mascot for another tip"
        onMouseEnter={restartStare}
        onMouseMove={restartStare}
        onMouseLeave={stopStare}
        sx={{
          background: 'none',
          border: 0,
          p: 0,
          cursor: 'pointer',
          borderRadius: 4,
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
          ...mascotSx,
          '& svg': { ...mascotSx['& svg'], width: 168 },
        }}
      >
        <PaperMascot mood="finder" booping={booping} prop={prop} />
      </Box>
    </Box>
  );
}
