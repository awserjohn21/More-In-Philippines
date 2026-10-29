// How each kind of block on the lawyer's Schedule tab looks, shared by the hour grid, its
// legend, the side panel's status pill and the dots under dates: a booked consultation is a
// solid block, a booking to verify a dashed amber outline, unavailable time striped, a note
// tinted. When a colour is unreadable or two kinds look alike, change it here.

import { alpha, type Theme } from '@mui/material/styles';
import type { ScheduleKind } from './scheduleWeek';

export const MONO_FONT = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
export const SERIF_FONT = '"Cormorant Garamond", Georgia, serif';

export const stripes = (theme: Theme, size = 4) =>
  `repeating-linear-gradient(135deg, ${theme.palette.background.paper} 0 ${size}px, ${theme.palette.background.default} ${size}px ${size * 2}px)`;

/** One look per kind, shared by the grid, the legend, the side panel's pill and the date dots. */
export function kindLook(theme: Theme, kind: ScheduleKind) {
  const p = theme.palette;
  switch (kind) {
    case 'booked':
      return { bg: p.primary.main, border: `1px solid ${p.primary.main}`, ink: p.primary.contrastText, sub: alpha(p.primary.contrastText, 0.78), dot: p.success.main, pill: p.success.main };
    case 'toVerify': {
      // warning.main is too light to read as text on the light theme's near-white grid.
      const ink = p.mode === 'dark' ? p.warning.main : p.warning.dark;
      return { bg: alpha(p.warning.main, 0.07), border: `1px dashed ${p.warning.main}`, ink, sub: ink, dot: p.warning.main, pill: ink };
    }
    case 'note':
      return { bg: p.brand.surface2, border: `1px solid ${alpha(p.info.main, 0.6)}`, ink: p.text.primary, sub: p.info.main, dot: p.info.main, pill: p.info.main };
    default:
      return { bg: stripes(theme), border: `1px solid ${p.divider}`, ink: p.text.secondary, sub: p.text.secondary, dot: p.text.disabled, pill: p.text.secondary };
  }
}
