// The two date pickers on the lawyer's Schedule tab: the small month calendar in the right-hand
// column on a computer, and the row of date cards across the top on a phone. Picking a day here
// moves the week or day being shown; a coloured dot under a date means something is booked,
// waiting to be verified, blocked or noted that day. When tapping a date does nothing or a dot
// is missing, look here.

import { Box, IconButton } from '@mui/material';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { addDays, fullDayLabel, monthTitle, sameDay, weekdayShort } from './scheduleWeek';
import { MONO_FONT, SERIF_FONT } from './scheduleLook';

const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function MiniMonth({
  month,
  onMonthChange,
  rangeStart,
  rangeEnd,
  today,
  dotFor,
  onPick,
}: {
  month: Date;
  onMonthChange: (month: Date) => void;
  /** First and last day of what the grid shows, highlighted here. */
  rangeStart: Date;
  rangeEnd: Date;
  today: Date;
  dotFor: (day: Date) => string | null;
  onPick: (day: Date) => void;
}) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = Array.from({ length: Math.ceil((first.getDay() + daysInMonth) / 7) * 7 }, (_, i) => {
    const d = i - first.getDay() + 1;
    return d < 1 || d > daysInMonth ? null : new Date(month.getFullYear(), month.getMonth(), d);
  });

  return (
    <Box component="section" aria-label="Month" sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', borderRadius: '8px', p: 1.75 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}>
        <Box component="h2" sx={{ flex: 1, m: 0, ml: 0.5, fontFamily: SERIF_FONT, fontWeight: 600, fontSize: 22, lineHeight: 1.1 }}>
          {monthTitle(month)}
        </Box>
        <IconButton aria-label="Previous month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() - 1, 1))} sx={{ width: 44, height: 44 }}>
          <ChevronLeftIcon fontSize="small" />
        </IconButton>
        <IconButton aria-label="Next month" onClick={() => onMonthChange(new Date(month.getFullYear(), month.getMonth() + 1, 1))} sx={{ width: 44, height: 44 }}>
          <ChevronRightIcon fontSize="small" />
        </IconButton>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '2px', mb: 0.5 }}>
        {WEEKDAY_LETTERS.map((l, i) => (
          <Box key={i} sx={{ textAlign: 'center', fontFamily: MONO_FONT, fontSize: 10, color: 'text.secondary' }}>{l}</Box>
        ))}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: '2px' }}>
        {cells.map((day, i) => {
          if (!day) return <Box key={i} sx={{ height: 40 }} />;
          const isToday = sameDay(day, today);
          const inRange = day >= rangeStart && day <= rangeEnd;
          const dot = dotFor(day);
          return (
            <Box
              key={i}
              component="button"
              type="button"
              aria-label={fullDayLabel(day)}
              onClick={() => onPick(day)}
              sx={{
                height: 40, display: 'grid', justifyItems: 'center', alignContent: 'center', gap: '2px', p: 0,
                border: 0, borderRadius: '6px', bgcolor: inRange ? 'brand.surface2' : 'transparent',
                color: 'text.primary', font: 'inherit', cursor: 'pointer',
              }}
            >
              <Box
                component="span"
                sx={{
                  width: 26, height: 26, borderRadius: '6px', display: 'grid', placeItems: 'center', fontSize: 13,
                  fontWeight: isToday ? 700 : 500,
                  bgcolor: isToday ? 'primary.main' : 'transparent', color: isToday ? 'primary.contrastText' : 'text.primary',
                }}
              >
                {day.getDate()}
              </Box>
              <Box component="span" sx={{ width: 4, height: 4, borderRadius: '50%', bgcolor: dot ?? 'transparent' }} />
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export function DateStrip({
  start,
  count = 14,
  selected,
  today,
  dotFor,
  onPick,
}: {
  start: Date;
  count?: number;
  selected: Date;
  today: Date;
  dotFor: (day: Date) => string | null;
  onPick: (day: Date) => void;
}) {
  const days = Array.from({ length: count }, (_, i) => addDays(start, i));
  return (
    <Box
      role="group"
      aria-label="Days"
      sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', scrollbarWidth: 'none', mx: -2, px: 2, '&::-webkit-scrollbar': { display: 'none' } }}
    >
      {days.map((day) => {
        const on = sameDay(day, selected);
        const isToday = sameDay(day, today);
        const dot = dotFor(day);
        return (
          <Box
            key={day.getTime()}
            component="button"
            type="button"
            aria-label={fullDayLabel(day)}
            aria-pressed={on}
            onClick={() => onPick(day)}
            sx={{
              flex: 'none', width: 54, height: 66, display: 'grid', placeContent: 'center', gap: '2px', p: 0, textAlign: 'center',
              borderRadius: '8px', border: '1px solid', borderColor: on ? 'primary.main' : 'divider',
              bgcolor: on ? 'primary.main' : 'background.paper', color: on ? 'primary.contrastText' : 'text.primary',
              font: 'inherit', cursor: 'pointer',
            }}
          >
            <Box component="span" sx={{ fontFamily: MONO_FONT, fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', color: on ? 'inherit' : isToday ? 'text.primary' : 'text.secondary', opacity: on ? 0.75 : 1 }}>
              {isToday ? 'Today' : weekdayShort(day)}
            </Box>
            <Box component="span" sx={{ fontFamily: SERIF_FONT, fontSize: 22, fontWeight: 600, lineHeight: 1 }}>{day.getDate()}</Box>
            <Box component="span" sx={{ width: 4, height: 4, borderRadius: '50%', mx: 'auto', mt: '2px', bgcolor: on || !dot ? 'transparent' : dot }} />
          </Box>
        );
      })}
    </Box>
  );
}
