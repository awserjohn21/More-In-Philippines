// The five soonest open times a client can pick when asking for a new time. If the list is
// empty, nothing is open for three months. This runs when the user opens the request a new time
// window and says no times show, the list looks stuck loading, or the earliest time is wrong.

import { Box, ButtonBase, Skeleton, Typography, alpha } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import { differenceInCalendarDays, format } from 'date-fns';
import type { TimeSlot } from './bookingAvailability';

export const SOONEST_COUNT = 5;

function whenLabel(slot: TimeSlot, now: Date): string {
  const days = differenceInCalendarDays(slot.startTime, now);
  return `${days === 1 ? 'Tomorrow' : `In ${days} days`} · ${format(slot.startTime, 'MMM d')}`;
}

export default function SoonestOpenings({
  openings,
  loading,
  selectedSlotId,
  onSelect,
  now = new Date(),
}: {
  openings: TimeSlot[];
  loading: boolean;
  selectedSlotId: string | null;
  onSelect: (slot: TimeSlot) => void;
  now?: Date;
}) {
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, mb: 1 }}>
        <Typography component="h3" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 600, whiteSpace: 'nowrap' }}>
          Soonest openings
        </Typography>
        <Typography variant="caption" color="text.secondary">Next {SOONEST_COUNT} open days</Typography>
      </Box>

      {loading ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {Array.from({ length: SOONEST_COUNT }, (_, i) => (
            <Skeleton key={i} data-testid="soonest-skeleton" variant="rounded" height={60} />
          ))}
        </Box>
      ) : openings.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ border: 1, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 2, p: 2, textAlign: 'center' }}>
          No open times in the next three months.
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {openings.map((slot) => {
            const selected = slot.id === selectedSlotId;
            return (
              <ButtonBase
                key={slot.id}
                data-testid="soonest-card"
                aria-pressed={selected}
                onClick={() => onSelect(slot)}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1.5,
                  width: '100%',
                  minHeight: 60,
                  py: 0.5,
                  pl: 0.75,
                  pr: 1.75,
                  textAlign: 'left',
                  borderRadius: 2,
                  border: 1,
                  borderColor: selected ? 'primary.main' : 'divider',
                  // A second border pixel drawn inside, so selecting a card never shifts the layout.
                  boxShadow: selected ? (t) => `inset 0 0 0 1px ${t.palette.primary.main}` : 'none',
                  bgcolor: selected ? (t) => alpha(t.palette.primary.main, 0.1) : 'background.paper',
                  '&:hover': { bgcolor: (t) => alpha(t.palette.primary.main, selected ? 0.14 : 0.06) },
                }}
              >
                <Box sx={{ width: 46, height: 46, borderRadius: 1.5, bgcolor: 'action.hover', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>
                  <Typography sx={{ fontSize: 10.5, letterSpacing: '0.08em', textTransform: 'uppercase', lineHeight: 1, color: 'text.secondary' }}>
                    {format(slot.startTime, 'EEE')}
                  </Typography>
                  <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 600, lineHeight: 1.1 }}>
                    {format(slot.startTime, 'd')}
                  </Typography>
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontWeight: 600, fontSize: 15 }}>{slot.display}</Typography>
                  <Typography variant="caption" color="text.secondary">{whenLabel(slot, now)}</Typography>
                </Box>
                <Box
                  aria-hidden
                  sx={{
                    width: 22,
                    height: 22,
                    borderRadius: '50%',
                    flex: 'none',
                    display: 'grid',
                    placeItems: 'center',
                    ...(selected
                      ? { bgcolor: 'primary.main', color: 'primary.contrastText' }
                      : { boxShadow: (t) => `inset 0 0 0 1.5px ${t.palette.text.secondary}` }),
                  }}
                >
                  {selected && <CheckIcon sx={{ fontSize: 14 }} />}
                </Box>
              </ButtonBase>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
