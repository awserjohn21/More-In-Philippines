import { useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Typography,
} from '@mui/material';
import api, { extractApiError, extractApiErrorCode } from '../Utils/apiClient';
import { showAlert } from '../Utils/AlertContext';
import { useHolidays } from '../Calendar/useHolidays';
import { detectUserCountry } from '../Calendar/timezone';
import MiniCalendar from './Calendar/MiniCalendar';
import type { UnavailableSlot, UnavailableSlotsWithNpub } from './Calendar/NostrCalendar';
import {
  getAllSlotsForDate,
  getAvailabilityIndicator,
  type TimeSlot,
} from './Calendar/bookingAvailability';
import type { Consultation } from './Home';

interface RescheduleDialogProps {
  /** The booking being moved. `id` is the real `lawyer_time_slots` row id. */
  consultation: Consultation;
  open: boolean;
  onClose: () => void;
  /** Called after a successful move so the caller can refetch. */
  onRescheduled: () => void;
}

/**
 * Moves an existing booking to another slot.
 *
 * Reuses the booking flow's own availability logic rather than re-deriving it —
 * `bookingAvailability.ts` was extracted for exactly this reason, and `getAllSlotsForDate`
 * marks taken slots rather than dropping them, so the grid shows why a time is closed.
 */
export default function RescheduleDialog({
  consultation, open, onClose, onRescheduled,
}: RescheduleDialogProps) {
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [error, setError] = useState<string | null>(null);

  const bookingId = Number(consultation.id);

  useEffect(() => {
    if (!open) return;
    setSelectedDate(new Date());
    setSelectedSlot(null);
    setError(null);
    setLoading(true);

    let cancelled = false;
    api
      .get<UnavailableSlotsWithNpub>(`/db_api/lawyer_unavailable_slots/${consultation.lawyerId}`)
      .then(({ data }) => {
        if (cancelled) return;
        // That endpoint merges the lawyer's calendar blocks WITH their bookings, so this
        // booking is in its own "unavailable" list. Left in, the slot the user is trying
        // to move would render as taken. `status` disambiguates the two sources, so the
        // filter cannot accidentally drop a calendar block that shares an id.
        setUnavailableSlots(
          (data?.slots ?? []).filter((s) => !(s.id === bookingId && s.status === 'booked')),
        );
      })
      .catch((err) => {
        if (!cancelled) setError(extractApiError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [open, consultation.lawyerId, bookingId]);

  const slots = useMemo(() => {
    if (!selectedDate) return [];
    // The grid is a fixed daily set, so on today it still offers this morning. Offering a
    // slot the server will reject with a bare 400 is worse than not offering it.
    const now = new Date();
    return getAllSlotsForDate(selectedDate, unavailableSlots, holidays).map((slot) =>
      slot.startTime <= now ? { ...slot, available: false } : slot,
    );
  }, [selectedDate, unavailableSlots, holidays]);

  const submit = async () => {
    if (!selectedSlot) return;
    setSubmitting(true);
    setError(null);
    try {
      await api.post(`/db_api/bookings/${bookingId}/reschedule`, {
        start_time: selectedSlot.startTime.toISOString(),
        end_time: selectedSlot.endTime.toISOString(),
      });
      showAlert('Consultation moved — your lawyer will confirm the new time.', 'success');
      onRescheduled();
      onClose();
    } catch (err) {
      // A generic conflict toast would leave the client retrying a move that can never
      // succeed, so the pro-bono month rule gets its own explanation.
      setError(
        extractApiErrorCode(err) === 'PROBONO_CROSS_MONTH'
          ? 'A pro bono consultation can only be moved within the same month. Book again to use a different month.'
          : extractApiError(err),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Reschedule consultation</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Currently {consultation.date} · {consultation.time} with {consultation.lawyerName}.
          Moving it returns the booking to your lawyer for confirmation.
        </Typography>

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress size={28} />
          </Box>
        ) : (
          <>
            <Typography variant="overline" color="text.secondary">Select a date</Typography>
            <MiniCalendar
              selectedDate={selectedDate}
              getDayAvailability={(date: Date) => getAvailabilityIndicator(date, unavailableSlots, holidays)}
              onSelectDate={(date: Date) => { setSelectedDate(date); setSelectedSlot(null); }}
            />

            <Typography variant="overline" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
              Select a time
            </Typography>
            {slots.length === 0 ? (
              <Typography variant="body2" color="text.disabled" sx={{ py: 2 }}>
                No times available on that day.
              </Typography>
            ) : (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                {slots.map((slot) => (
                  <Chip
                    key={slot.id}
                    label={slot.display}
                    disabled={!slot.available}
                    color={selectedSlot?.id === slot.id ? 'primary' : 'default'}
                    variant={selectedSlot?.id === slot.id ? 'filled' : 'outlined'}
                    onClick={slot.available ? () => setSelectedSlot(slot) : undefined}
                  />
                ))}
              </Box>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={submitting} sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={!selectedSlot || submitting}
          startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
          sx={{ textTransform: 'none' }}
        >
          {submitting ? 'Moving…' : 'Move consultation'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
