// The month grid a client taps to choose a day when booking or rescheduling a consultation.
// A past day or one from another month will not select. This runs when the user opens the
// booking page or the reschedule window and reports a day cannot be picked, the wrong month
// shows, or the calendar is too tall.

import { useEffect, useState } from 'react';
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
  compact = false,
}: {
  selectedDate: Date | null;
  onSelectDate: (date: Date) => void;
  /** Real per-day availability, from the same bookingAvailability.ts logic used everywhere else. */
  getDayAvailability: (date: Date) => 'green' | 'yellow' | 'red';
  /**
   * For a dialog that shares its height with a list of times: only the month's own weeks, fixed
   * 40px rows, and a dot only where a day is tight or full. The booking page keeps the roomy
   * 42-cell grid, so every compact behaviour is gated here rather than changing its look.
   */
  compact?: boolean;
}) {
  const today = new Date();
  const [viewMonth, setViewMonth] = useState(() => startOfMonth(today));

  // A day picked from a suggestion list can sit in another month; the grid has to follow it.
  // Keyed on the selected day alone so the user's own month arrows are not undone.
  const selectedTime = selectedDate?.getTime();
  useEffect(() => {
    if (!compact || selectedTime === undefined) return;
    setViewMonth((current) => {
      const target = startOfMonth(new Date(selectedTime));
      return target.getTime() === current.getTime() ? current : target;
    });
  }, [compact, selectedTime]);

  const maxMonth = startOfMonth(new Date(today.getFullYear(), today.getMonth() + MAX_MONTHS_AHEAD, 1));
  const canGoNext = viewMonth.getTime() < maxMonth.getTime();
  const canGoPrev = viewMonth.getTime() > startOfMonth(today).getTime();

  const gridStart = new Date(viewMonth);
  gridStart.setDate(gridStart.getDate() - gridStart.getDay()); // back up to the preceding Sunday

  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const cellCount = compact ? Math.ceil((viewMonth.getDay() + daysInMonth) / 7) * 7 : CELLS;

  const cells = Array.from({ length: cellCount }, (_, i) => {
    const date = new Date(gridStart);
    date.setDate(date.getDate() + i);
    return date;
  });

  const toneColor = (tone: 'green' | 'yellow' | 'red') =>
    tone === 'green' ? 'success.main' : tone === 'yellow' ? 'warning.main' : 'error.main';

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: compact ? 0.5 : 1.5 }}>
        <IconButton size={compact ? 'medium' : 'small'} aria-label="Previous month" disabled={!canGoPrev} onClick={() => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
          <ChevronLeftIcon fontSize="small" />
        </IconButton>
        <Typography sx={{ fontWeight: 600 }}>
          {viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </Typography>
        <IconButton size={compact ? 'medium' : 'small'} aria-label="Next month" disabled={!canGoNext} onClick={() => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>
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

          if (compact && !inMonth) return <Box key={i} />;

          return (
            <Box
              key={i}
              onClick={() => inMonth && !isPast && onSelectDate(date)}
              sx={{
                ...(compact ? { height: 40 } : { aspectRatio: '1' }),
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
              {inMonth && tone && !(compact && tone === 'green') && (
                <Box
                  data-testid={`day-dot-${tone}`}
                  sx={{ width: 5, height: 5, borderRadius: '50%', bgcolor: toneColor(tone), mt: 0.25 }}
                />
              )}
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
