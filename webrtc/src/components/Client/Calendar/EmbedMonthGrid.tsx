// The phone (MIL - Offline /app) month calendar: a month name with previous and next arrows over a
// seven-column grid of days. A dot marks a day with something on it, and a greyed-out day cannot be
// tapped. Booking uses it to pick a date and a lawyer's calendar to pick a day of bookings. Users
// report "I can't tap that day" for a greyed day, or "the month won't change" at the first or last
// month allowed.
import { Box, ButtonBase, IconButton, Stack, Typography } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { addDays, addMonths, endOfMonth, format, isSameDay, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';

const MONO = '"DM Mono", monospace';

interface Props {
  /** Any day in the month shown. */
  month: Date;
  onMonthChange: (month: Date) => void;
  /** Months outside this range have no arrow to them. */
  firstMonth: Date;
  lastMonth: Date;
  selected: Date | null;
  onSelect: (day: Date) => void;
  marked: (day: Date) => boolean;
  disabled: (day: Date) => boolean;
  label: string;
}

export function EmbedMonthGrid({ month, onMonthChange, firstMonth, lastMonth, selected, onSelect, marked, disabled, label }: Props) {
  const first = startOfMonth(month);
  const start = startOfWeek(first);
  const weeks = Math.ceil((endOfMonth(first).getDate() + first.getDay()) / 7);
  const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
  const canBack = startOfMonth(firstMonth) < first;
  const canForward = first < startOfMonth(lastMonth);

  return (
    <Box sx={{ display: 'grid', gap: 1 }}>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <Typography sx={{ fontFamily: MONO, fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'text.secondary' }}>
          {label} · {format(first, 'MMMM yyyy')}
        </Typography>
        <Stack direction="row">
          <IconButton aria-label="Previous month" disabled={!canBack} onClick={() => onMonthChange(addMonths(first, -1))}>
            <ChevronLeftIcon />
          </IconButton>
          <IconButton aria-label="Next month" disabled={!canForward} onClick={() => onMonthChange(addMonths(first, 1))}>
            <ChevronRightIcon />
          </IconButton>
        </Stack>
      </Stack>
      <Box data-testid="month-grid" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
        {days.slice(0, 7).map((d) => (
          <Typography key={`h${d.getDay()}`} data-testid="weekday" sx={{ fontFamily: MONO, fontSize: 10, textAlign: 'center', color: 'text.secondary', pb: 0.5 }}>
            {format(d, 'EEEEE')}
          </Typography>
        ))}
        {days.map((d) => {
          // Days of the neighbouring months only keep the columns lined up.
          if (!isSameMonth(d, first)) return <Box key={d.toISOString()} />;
          const on = selected !== null && isSameDay(d, selected);
          const off = disabled(d);
          return (
            <ButtonBase
              key={d.toISOString()}
              onClick={() => onSelect(d)}
              disabled={off}
              aria-pressed={on}
              aria-label={format(d, 'EEE d MMM')}
              sx={{
                height: 44, borderRadius: 1.5, display: 'grid', placeContent: 'center', gap: 0.25,
                bgcolor: on ? 'primary.main' : 'transparent',
                color: on ? 'primary.contrastText' : off ? 'text.disabled' : 'text.primary',
                fontFamily: '"Cormorant Garamond", serif', fontSize: 18, fontWeight: 600,
              }}
            >
              {format(d, 'd')}
              <Box
                data-testid={marked(d) && !on ? 'day-dot' : undefined}
                sx={{ width: 4, height: 4, mx: 'auto', borderRadius: '50%', bgcolor: marked(d) && !on ? 'success.main' : 'transparent' }}
              />
            </ButtonBase>
          );
        })}
      </Box>
    </Box>
  );
}
