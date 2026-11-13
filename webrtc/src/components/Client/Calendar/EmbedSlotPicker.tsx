// The phone (MIL - Offline /app) time picker for booking a consultation: a month calendar (a dot
// marks days that still have open times, other days are greyed out), a three-column grid of that
// day's times, and a Continue bar pinned to the bottom. If a day shows "No open slots this day." the
// button beside it jumps to the next day that has times. Users report "I can't pick a time" or
// "Continue is greyed out" when no time has been tapped yet.
import { useMemo, useState } from 'react';
import { Box, Button, ButtonBase, Skeleton, Typography } from '@mui/material';
import { addDays, differenceInMinutes, format, startOfDay, startOfMonth } from 'date-fns';
import { EmbedMonthGrid } from './EmbedMonthGrid';
import type { TimeSlot } from './bookingAvailability';

// How far ahead booking looks; the calendar offers no month past it.
const HORIZON_DAYS = 60;
const LABEL_SX = { fontFamily: '"DM Mono", monospace', fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'text.secondary' } as const;

interface PickerProps {
  slotsFor: (date: Date) => TimeSlot[];
  selectedDate: Date | null;
  selectedSlotId: string;
  onSelectDay: (day: Date) => void;
  onSelectSlot: (id: string) => void;
}

export function EmbedSlotPicker({ slotsFor, selectedDate, selectedSlotId, onSelectDay, onSelectSlot }: PickerProps) {
  const days = useMemo(() => {
    const today = startOfDay(new Date());
    return Array.from({ length: HORIZON_DAYS }, (_, i) => addDays(today, i));
  }, []);
  const open = (d: Date) => d >= days[0] && d <= days[days.length - 1] && slotsFor(d).length > 0;
  const slots = selectedDate ? slotsFor(selectedDate) : [];
  const nextOpen = selectedDate ? days.find((d) => d > selectedDate && open(d)) : undefined;
  // Opens where the first bookable time is, not on a month of greyed-out days.
  const [month, setMonth] = useState(() =>
    startOfMonth(selectedDate && open(selectedDate) ? selectedDate : days.find(open) ?? days[0]),
  );
  const selectDay = (d: Date) => {
    setMonth(startOfMonth(d));
    onSelectDay(d);
  };

  const minutes = slots[0] ? differenceInMinutes(slots[0].endTime, slots[0].startTime) : 0;

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <EmbedMonthGrid
        label="Select a date"
        month={month}
        onMonthChange={setMonth}
        firstMonth={days[0]}
        lastMonth={days[days.length - 1]}
        selected={selectedDate}
        onSelect={selectDay}
        marked={open}
        disabled={(d) => !open(d)}
      />

      {slots.length > 0 && selectedDate && (
        <Typography sx={LABEL_SX}>
          {format(selectedDate, 'EEE d MMM')}{minutes > 0 ? ` · ${minutes} min` : ''}
        </Typography>
      )}
      {slots.length > 0 ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
          {slots.map((s) => {
            const on = s.id === selectedSlotId;
            return (
              <ButtonBase
                key={s.id}
                onClick={() => onSelectSlot(s.id)}
                aria-pressed={on}
                sx={{
                  height: 44, borderRadius: 1, border: 1, fontFamily: '"DM Mono", monospace', fontSize: 14,
                  borderColor: on ? 'primary.main' : 'divider',
                  bgcolor: on ? 'primary.main' : 'transparent',
                  color: on ? 'primary.contrastText' : 'text.primary',
                }}
              >
                {format(s.startTime, 'h:mm a')}
              </ButtonBase>
            );
          })}
        </Box>
      ) : (
        <Box sx={{ textAlign: 'center', p: 2.75, border: '1px dashed', borderColor: 'divider', borderRadius: 1, display: 'grid', gap: 1.25, justifyItems: 'center' }}>
          <Typography variant="body2" color="text.secondary">No open slots this day.</Typography>
          {nextOpen && (
            <Button variant="outlined" color="inherit" onClick={() => selectDay(nextOpen)}>
              Next day with times: {format(nextOpen, 'EEE d MMM')}
            </Button>
          )}
        </Box>
      )}
    </Box>
  );
}

// While the lawyer's times load in the app. Shaped like the picker above and the bar below,
// so nothing jumps when they arrive; the desktop profile placeholder showed a layout the app never draws.
export function EmbedSlotPickerSkeleton() {
  return (
    <Box data-testid="slot-picker-skeleton" aria-busy="true" sx={{ display: 'grid', gap: 2 }}>
      <Box sx={{ display: 'grid', gap: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Skeleton variant="text" width={200} sx={{ fontSize: 11, flex: 'none' }} />
          <Box sx={{ flex: 1 }} />
          <Skeleton variant="circular" width={30} height={30} />
          <Skeleton variant="circular" width={30} height={30} />
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 0.5 }}>
          {Array.from({ length: 7 }, (_, i) => <Skeleton key={`h${i}`} variant="text" width={12} sx={{ fontSize: 10, mx: 'auto' }} />)}
          {Array.from({ length: 35 }, (_, i) => <Skeleton key={i} variant="rounded" height={44} />)}
        </Box>
      </Box>
      <Skeleton variant="text" width={140} sx={{ fontSize: 11 }} />
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 1 }}>
        {Array.from({ length: 3 }, (_, i) => <Skeleton key={i} variant="rounded" height={44} />)}
      </Box>
      <Box sx={{ mx: -2, mt: 2, px: 2, pt: 1.5, pb: 3, borderTop: 1, borderColor: 'divider' }}>
        <Skeleton variant="rounded" height={48} />
      </Box>
    </Box>
  );
}

export function EmbedContinueBar({ ready, onContinue }: { ready: boolean; onContinue: () => void }) {
  return (
    <Box sx={{ position: 'sticky', bottom: 0, zIndex: 3, mx: -2, mt: 2, px: 2, pt: 1.5, pb: 3, bgcolor: 'background.default', borderTop: 1, borderColor: 'divider' }}>
      <Button variant="contained" fullWidth size="large" disabled={!ready} onClick={onContinue} sx={{ minHeight: 48, textTransform: 'none' }}>
        {ready ? 'Continue' : 'Pick a time to continue'}
      </Button>
    </Box>
  );
}
