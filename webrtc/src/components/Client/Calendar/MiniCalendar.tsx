import { useState } from 'react';
import { Box, Typography, IconButton, alpha } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CELLS = 42; // always 6 rows x 7 cols, per the Client View brief's MiniCalendar spec
const MAX_MONTHS_AHEAD = 3; // clamped nav, unlike the Lawyer Schedule tab's unclamped month paging

function startOfMonth(d: Date) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function isSameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Purpose-built month grid for the Client View booking flow — a different
 * design than the Lawyer Schedule tab's month grid (clamped +3-month nav,
 * always-6-row/42-cell grid, today = accent-filled circle, selected =
 * accent-soft fill), per the Client-View-Lawyer-List-Handoff brief. Not a
 * reskin of the shared AppCalendar widget — that component stays untouched,
 * still used by 4+ other consumers with their own, different specs.
 */
export default function MiniCalendar({
  selectedDate,
  onSelectDate,
  getDayAvailability,
}: {
  selectedDate: Date | null;
  onSelectDate: (date: Date) => void;
  /** Real per-day availability, from the same bookingAvailability.ts logic used everywhere else. */
  getDayAvailability: (date: Date) => 'green' | 'yellow' | 'red';
}) {
  const today = new Date();
  const [viewMonth, setViewMonth] = useState(() => startOfMonth(today));

  const maxMonth = startOfMonth(new Date(today.getFullYear(), today.getMonth() + MAX_MONTHS_AHEAD, 1));
  const canGoNext = viewMonth.getTime() < maxMonth.getTime();
  const canGoPrev = viewMonth.getTime() > startOfMonth(today).getTime();

  const gridStart = new Date(viewMonth);
  gridStart.setDate(gridStart.getDate() - gridStart.getDay()); // back up to the preceding Sunday

  const cells = Array.from({ length: CELLS }, (_, i) => {
    const date = new Date(gridStart);
    date.setDate(date.getDate() + i);
    return date;
  });

  const toneColor = (tone: 'green' | 'yellow' | 'red') =>
    tone === 'green' ? 'success.main' : tone === 'yellow' ? 'warning.main' : 'error.main';

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5 }}>
        <IconButton size="small" disabled={!canGoPrev} onClick={() => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
          <ChevronLeftIcon fontSize="small" />
        </IconButton>
        <Typography sx={{ fontWeight: 600 }}>
          {viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Typography>
        <IconButton size="small" disabled={!canGoNext} onClick={() => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>
          <ChevronRightIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5, mb: 0.5 }}>
        {WEEKDAY_LABELS.map((wd) => (
          <Typography key={wd} variant="caption" align="center" color="text.secondary" sx={{ fontWeight: 600 }}>
            {wd}
          </Typography>
        ))}
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
        {cells.map((date, i) => {
          const inMonth = date.getMonth() === viewMonth.getMonth();
          const isToday = isSameDay(date, today);
          const isSelected = !!selectedDate && isSameDay(date, selectedDate);
          const isPast = date < new Date(today.getFullYear(), today.getMonth(), today.getDate());
          const tone = inMonth ? getDayAvailability(date) : null;

          return (
            <Box
              key={i}
              onClick={() => inMonth && !isPast && onSelectDate(date)}
              sx={{
                aspectRatio: '1',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: 1.5,
                cursor: inMonth && !isPast ? 'pointer' : 'default',
                opacity: inMonth ? (isPast ? 0.4 : 1) : 0.3,
                bgcolor: isSelected ? (t) => alpha(t.palette.primary.main, 0.14) : 'transparent',
                '&:hover': inMonth && !isPast ? { bgcolor: (t) => alpha(t.palette.primary.main, 0.08) } : undefined,
              }}
            >
              <Box
                sx={{
                  width: 26,
                  height: 26,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: '50%',
                  fontSize: '0.8rem',
                  fontWeight: isToday ? 700 : 500,
                  bgcolor: isToday ? 'primary.main' : 'transparent',
                  color: isToday ? 'primary.contrastText' : 'text.primary',
                }}
              >
                {date.getDate()}
              </Box>
              {inMonth && tone && (
                <Box sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: toneColor(tone), mt: 0.25 }} />
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
