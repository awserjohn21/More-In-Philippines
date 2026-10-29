// The phone (MIL - Offline /app) time picker for booking a consultation: a sideways strip of dates
// (a dot marks days that still have open times), a three-column grid of that day's times, and a
// Continue bar pinned to the bottom. If a day shows "No open slots this day." the button beside it
// jumps to the next day that has times. Users report "I can't pick a time" or "Continue is greyed
// out" when no time has been tapped yet.
import { useMemo } from 'react';
import { Box, Button, ButtonBase, Typography } from '@mui/material';
import { addDays, differenceInMinutes, format, isSameDay, startOfDay } from 'date-fns';
import type { TimeSlot } from './bookingAvailability';

const STRIP_DAYS = 60;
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
    return Array.from({ length: STRIP_DAYS }, (_, i) => addDays(today, i));
  }, []);
  const slots = selectedDate ? slotsFor(selectedDate) : [];
  const nextOpen = selectedDate ? days.find((d) => d > selectedDate && slotsFor(d).length > 0) : undefined;

  const minutes = slots[0] ? differenceInMinutes(slots[0].endTime, slots[0].startTime) : 0;

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Typography sx={LABEL_SX}>Select a date · {format(selectedDate ?? days[0], 'MMMM')}</Typography>
      <Box sx={{ display: 'flex', gap: 0.75, overflowX: 'auto', mx: -2, px: 2, scrollbarWidth: 'none', '&::-webkit-scrollbar': { display: 'none' } }}>
        {days.map((d) => {
          const on = selectedDate !== null && isSameDay(d, selectedDate);
          const has = slotsFor(d).length > 0;
          return (
            <ButtonBase
              key={d.toISOString()}
              onClick={() => onSelectDay(d)}
              aria-pressed={on}
              aria-label={format(d, 'EEE d MMM')}
              sx={{
                flex: 'none', width: 54, height: 66, borderRadius: 2, border: 1, display: 'grid', placeContent: 'center', gap: 0.25,
                borderColor: on ? 'primary.main' : 'divider',
                bgcolor: on ? 'primary.main' : 'background.paper',
                color: on ? 'primary.contrastText' : has ? 'text.primary' : 'text.secondary',
              }}
            >
              <Typography sx={{ fontFamily: '"DM Mono", monospace', fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.7 }}>{format(d, 'EEE')}</Typography>
              <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 600, lineHeight: 1 }}>{format(d, 'd')}</Typography>
              {has && !on && <Box data-testid="day-dot" sx={{ width: 4, height: 4, borderRadius: '50%', bgcolor: 'success.main', mx: 'auto', mt: 0.25 }} />}
            </ButtonBase>
          );
        })}
      </Box>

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
            <Button variant="outlined" color="inherit" onClick={() => onSelectDay(nextOpen)}>
              Next day with times: {format(nextOpen, 'EEE d MMM')}
            </Button>
          )}
        </Box>
      )}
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
