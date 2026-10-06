import { useEffect, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  Chip,
  CircularProgress,
} from '@mui/material';
import api, { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';
import { DEFAULT_RELAYS } from '../../Utils/NostrUtilsGlobal';
import MiniCalendar from './MiniCalendar';
import {
  getAllSlotsForDate,
  getAvailabilityIndicator,
  type TimeSlot,
} from './bookingAvailability';
import type { UnavailableSlot, UnavailableSlotsWithNpub } from './NostrCalendar';
import { fetchLawyerNostrCalendarEvents } from './NostrCalendar';
import { useHolidays } from '../../Calendar/useHolidays';
import { detectUserCountry } from '../../Calendar/timezone';

/**
 * A client proposing a new time for an existing booking. Reuses the same
 * date/time-slot picking primitives BookingPage.tsx uses for the original booking flow
 * (MiniCalendar + bookingAvailability's slot math + the same public unavailable-slots
 * endpoint) rather than building a second calendar widget.
 */
export default function RescheduleDialog({
  open,
  onClose,
  slotId,
  lawyerId,
  onSubmitted,
  asLawyer = false,
}: {
  open: boolean;
  onClose: () => void;
  slotId: number;
  lawyerId: number;
  onSubmitted: () => void;
  /** The lawyer moves the booking outright; a client only requests a new time. */
  asLawyer?: boolean;
}) {
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');

  useEffect(() => {
    if (!open) return;
    setSelectedDate(null);
    setSelectedSlot(null);

    let cancelled = false;
    const fetchAvailability = async () => {
      setLoadingAvailability(true);
      try {
        const response = await api.get(`/db_api/lawyer_unavailable_slots/${lawyerId}`);
        const apiSlots = response.data as UnavailableSlotsWithNpub;
        const npub = apiSlots.npub?.npub;
        const nostrSlots = npub
          ? await fetchLawyerNostrCalendarEvents({
              relays: DEFAULT_RELAYS,
              lawyerPublicKey: npub,
              lawyerId,
            }).catch(() => [])
          : [];
        if (!cancelled) {
          setUnavailableSlots([...(apiSlots.slots ?? []), ...nostrSlots]);
        }
      } catch {
        if (!cancelled) setUnavailableSlots([]);
      } finally {
        if (!cancelled) setLoadingAvailability(false);
      }
    };
    fetchAvailability();
    return () => { cancelled = true; };
  }, [open, lawyerId]);

  const daySlots: TimeSlot[] = selectedDate
    ? getAllSlotsForDate(selectedDate, unavailableSlots, holidays)
    : [];

  const handleSubmit = async () => {
    if (!selectedSlot) return;
    setSubmitting(true);
    try {
      await api.post(
        asLawyer ? `/db_api/lawyer/booking/${slotId}/reschedule` : `/db_api/booking/${slotId}/reschedule`,
        {
          start_time: selectedSlot.startTime.toISOString(),
          end_time: selectedSlot.endTime.toISOString(),
        },
      );
      showAlert(
        asLawyer
          ? 'Booking moved. The client has been notified.'
          : 'Reschedule requested. Your lawyer will need to accept it.',
        'success',
      );
      onSubmitted();
      onClose();
    } catch (err) {
      showAlert(extractApiError(err), 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{asLawyer ? 'Move this booking' : 'Request a new time'}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Your booking won't move until your lawyer accepts this request.
        </Typography>
        <MiniCalendar
          selectedDate={selectedDate}
          onSelectDate={(d) => { setSelectedDate(d); setSelectedSlot(null); }}
          getDayAvailability={(d) => getAvailabilityIndicator(d, unavailableSlots, holidays)}
        />
        {selectedDate && (
          <Box sx={{ mt: 2 }}>
            {loadingAvailability ? (
              <CircularProgress size={24} />
            ) : (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
                {daySlots.map((slot) => (
                  <Chip
                    key={slot.id}
                    label={slot.display}
                    clickable
                    disabled={!slot.available}
                    color={selectedSlot?.id === slot.id ? 'primary' : 'default'}
                    onClick={() => setSelectedSlot(slot)}
                    sx={slot.available ? {} : { textDecoration: 'line-through' }}
                  />
                ))}
              </Box>
            )}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          variant="contained"
          disabled={!selectedSlot || submitting}
          onClick={handleSubmit}
        >
          {asLawyer ? 'Move booking' : 'Request reschedule'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
