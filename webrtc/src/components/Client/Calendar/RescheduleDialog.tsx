// The window where a client asks for a new time for a booking, or a lawyer moves it. If it
// fails, an error message appears and the booking stays where it was. This runs when the user
// presses reschedule on a consultation and reports no times show, the request button is off,
// or the booking did not move.

import { useEffect, useMemo, useState } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Drawer,
  Button,
  Box,
  IconButton,
  Skeleton,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import CloseIcon from '@mui/icons-material/Close';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { format, startOfDay } from 'date-fns';
import api, { extractApiError } from '../../Utils/apiClient';
import { showAlert } from '../../Utils/AlertContext';
import { DEFAULT_RELAYS } from '../../Utils/NostrUtilsGlobal';
import MiniCalendar from './MiniCalendar';
import SoonestOpenings from './SoonestOpenings';
import {
  formatSlotRange,
  getAllSlotsForDate,
  getAvailabilityIndicator,
  getSoonestOpenings,
  type TimeSlot,
} from './bookingAvailability';
import type { UnavailableSlot, UnavailableSlotsWithNpub } from './NostrCalendar';
import { fetchLawyerNostrCalendarEvents } from './NostrCalendar';
import { useHolidays } from '../../Calendar/useHolidays';
import { detectUserCountry } from '../../Calendar/timezone';

const TITLE_ID = 'reschedule-title';

const dayLabel = (d: Date) => format(d, 'EEE, MMM d');

function DayTimes({
  date,
  slots,
  loading,
  selectedSlotId,
  onSelect,
}: {
  date: Date | null;
  slots: TimeSlot[];
  loading: boolean;
  selectedSlotId: string | null;
  onSelect: (slot: TimeSlot) => void;
}) {
  if (!date) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ border: 1, borderStyle: 'dashed', borderColor: 'divider', borderRadius: 2, p: 2, textAlign: 'center' }}>
        Pick a day to see the open times.
      </Typography>
    );
  }
  const open = slots.filter((s) => s.available).length;
  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 1 }}>
        <Typography component="h3" sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 22, fontWeight: 600 }}>
          {dayLabel(date)}
        </Typography>
        {!loading && <Typography variant="caption" color="text.secondary">{open} times open</Typography>}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        {loading
          ? Array.from({ length: 6 }, (_, i) => <Skeleton key={i} variant="rounded" height={42} />)
          : slots.map((slot) => {
              const selected = slot.id === selectedSlotId;
              return (
                <Button
                  key={slot.id}
                  variant={selected ? 'contained' : 'outlined'}
                  color="primary"
                  aria-pressed={selected}
                  disabled={!slot.available}
                  onClick={() => onSelect(slot)}
                  sx={{
                    height: 42,
                    px: 0.5,
                    whiteSpace: 'nowrap',
                    textTransform: 'none',
                    fontSize: '0.84rem',
                    ...(slot.available ? {} : { textDecoration: 'line-through' }),
                  }}
                >
                  {slot.display}
                </Button>
              );
            })}
      </Box>
    </Box>
  );
}

function CalendarLegend() {
  const dot = (color: string, hollow = false) => (
    <Box
      aria-hidden
      sx={{ width: 6, height: 6, borderRadius: '50%', ...(hollow ? { boxShadow: (t) => `inset 0 0 0 1.5px ${t.palette[color as 'error'].main}` } : { bgcolor: `${color}.main` }) }}
    />
  );
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: '4px 16px', mt: 0.5, color: 'text.secondary' }}>
      <Typography variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>{dot('warning')}Few times left</Typography>
      <Typography variant="caption" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>{dot('error')}Fully booked</Typography>
    </Box>
  );
}

/**
 * A client proposing a new time for an existing booking. Reuses the same
 * date/time-slot picking primitives BookingPage.tsx uses for the original booking flow
 * (MiniCalendar + bookingAvailability's slot math + the same public unavailable-slots
 * endpoint) rather than building a second calendar widget.
 *
 * Opens on the soonest openings rather than a calendar, because a reschedule almost always
 * wants the next free time; the calendar is one tap away for anyone who needs a specific day.
 */
export default function RescheduleDialog({
  open,
  onClose,
  slotId,
  lawyerId,
  onSubmitted,
  asLawyer = false,
  current,
}: {
  open: boolean;
  onClose: () => void;
  slotId: number;
  lawyerId: number;
  onSubmitted: () => void;
  /** The lawyer moves the booking outright; a client only requests a new time. */
  asLawyer?: boolean;
  /** The booking being moved, shown at the top so the person knows what they are changing. */
  current?: { start: Date; end: Date; counterpartName?: string };
}) {
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [view, setView] = useState<'soonest' | 'day'>('soonest');
  const [unavailableSlots, setUnavailableSlots] = useState<UnavailableSlot[]>([]);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { holidays } = useHolidays(detectUserCountry() ?? 'PH');
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('sm'));

  useEffect(() => {
    if (!open) return;
    setSelectedDate(null);
    setSelectedSlot(null);
    setView('soonest');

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
  const openings = useMemo(
    () => getSoonestOpenings(unavailableSlots, holidays),
    [unavailableSlots, holidays],
  );

  const pickDay = (d: Date) => {
    setSelectedDate(d);
    setSelectedSlot(null);
    setView('day');
  };
  const pickOpening = (slot: TimeSlot) => {
    setSelectedSlot(slot);
    setSelectedDate(startOfDay(slot.startTime));
  };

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

  const title = asLawyer ? 'Move this booking' : 'Request a new time';
  const submitLabel = asLawyer ? 'Move booking' : 'Request reschedule';

  const currentStrip = current && (
    <Box
      data-testid="reschedule-current"
      sx={{ display: 'flex', alignItems: 'center', gap: 1.5, bgcolor: 'action.hover', borderRadius: 2, px: 1.5, py: 1 }}
    >
      <CalendarMonthIcon fontSize="small" sx={{ color: 'text.secondary', flex: 'none' }} />
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 1.5, minWidth: 0 }}>
        <Typography variant="caption" sx={{ letterSpacing: '0.09em', textTransform: 'uppercase', color: 'text.secondary' }}>
          Moving from
        </Typography>
        <Typography sx={{ fontWeight: 600, fontSize: 14.5 }}>
          {dayLabel(current.start)} · {formatSlotRange(current.start, current.end)}
        </Typography>
        {current.counterpartName && (
          <Typography variant="caption" color="text.secondary">{current.counterpartName}</Typography>
        )}
      </Box>
    </Box>
  );

  const acceptNote = !asLawyer && (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, mt: 1, px: 0.25, color: 'text.secondary' }}>
      <InfoOutlinedIcon sx={{ fontSize: 16, mt: '2px', flex: 'none' }} />
      <Typography variant="body2" color="text.secondary">
        Your booking won't move until your lawyer accepts this request.
      </Typography>
    </Box>
  );

  const cards = (
    <SoonestOpenings
      openings={openings}
      loading={loadingAvailability}
      selectedSlotId={selectedSlot?.id ?? null}
      onSelect={pickOpening}
    />
  );
  const times = (
    <DayTimes
      date={selectedDate}
      slots={daySlots}
      loading={loadingAvailability}
      selectedSlotId={selectedSlot?.id ?? null}
      onSelect={setSelectedSlot}
    />
  );
  const calendar = (
    <Box data-testid="reschedule-calendar">
      <MiniCalendar
        compact
        selectedDate={selectedDate}
        onSelectDate={pickDay}
        getDayAvailability={(d) => getAvailabilityIndicator(d, unavailableSlots, holidays)}
      />
      <CalendarLegend />
    </Box>
  );
  const backButton = (
    <Button fullWidth variant="outlined" startIcon={<ChevronLeftIcon />} onClick={() => setView('soonest')} sx={{ height: 44, mb: 1.5 }}>
      Back to soonest openings
    </Button>
  );

  const summary = (
    <Typography
      data-testid="reschedule-summary"
      role="status"
      variant="body2"
      color="text.secondary"
      sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}
    >
      <CalendarMonthIcon sx={{ fontSize: 16, flex: 'none' }} />
      <span>
        {selectedSlot ? (
          <Box component="strong" sx={{ color: 'text.primary', fontWeight: 600 }}>
            {dayLabel(selectedSlot.startTime)} · {selectedSlot.display}
          </Box>
        ) : selectedDate ? (
          `${dayLabel(selectedDate)} · now choose a time`
        ) : (
          'Choose a time'
        )}
      </span>
    </Typography>
  );

  const cancelButton = <Button onClick={onClose}>Cancel</Button>;
  const submitButton = (
    <Button variant="contained" disabled={!selectedSlot || submitting} onClick={handleSubmit}>
      {submitLabel}
    </Button>
  );

  if (isPhone) {
    return (
      <Drawer
        anchor="bottom"
        open={open}
        onClose={onClose}
        slotProps={{
          paper: {
            role: 'dialog',
            'aria-modal': true,
            'aria-labelledby': TITLE_ID,
            sx: { borderRadius: '18px 18px 0 0', maxHeight: '92dvh', backgroundImage: 'none' },
          },
        }}
      >
        <Box sx={{ width: 40, height: 4, borderRadius: 4, bgcolor: 'divider', mx: 'auto', mt: 1, flex: 'none' }} />
        <Box sx={{ display: 'flex', alignItems: 'center', pl: 2.25, pr: 1, flex: 'none' }}>
          <Typography id={TITLE_ID} component="h2" sx={{ flex: 1, fontFamily: '"Cormorant Garamond", serif', fontSize: 26, fontWeight: 600 }}>
            {title}
          </Typography>
          <IconButton aria-label="Close" onClick={onClose}><CloseIcon /></IconButton>
        </Box>
        <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, pb: 2 }}>
          {currentStrip}
          {acceptNote}
          <Box sx={{ mt: 1.5 }}>
            {view === 'soonest' ? (
              <>
                {cards}
                <Button
                  fullWidth
                  variant="outlined"
                  startIcon={<CalendarMonthIcon />}
                  onClick={() => setView('day')}
                  sx={{ height: 44, mt: 1.5 }}
                >
                  Pick another day
                </Button>
              </>
            ) : (
              <>
                {backButton}
                {calendar}
                <Box sx={{ mt: 1.5 }}>{times}</Box>
              </>
            )}
          </Box>
        </Box>
        <Box sx={{ flex: 'none', borderTop: 1, borderColor: 'divider', px: 2, pt: 1.5, pb: 2, display: 'flex', flexDirection: 'column', gap: 1.25 }}>
          {summary}
          <Box sx={{ display: 'flex', gap: 1.25, '& .MuiButton-root': { height: 48, flex: 1 }, '& .MuiButton-contained': { flex: 2 } }}>
            {cancelButton}
            {submitButton}
          </Box>
        </Box>
      </Drawer>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth={false}
      aria-labelledby={TITLE_ID}
      slotProps={{ paper: { sx: { width: 680, maxWidth: 'calc(100% - 32px)' } } }}
    >
      <DialogTitle id={TITLE_ID} sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 26, fontWeight: 600, pb: 1 }}>
        {title}
      </DialogTitle>
      <DialogContent sx={{ pb: 1.5 }}>
        {currentStrip}
        {acceptNote}
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 3.5, alignItems: 'start', mt: 1.5 }}>
          <Box sx={{ minWidth: 0 }}>
            {view === 'soonest' ? cards : (<>{backButton}{times}</>)}
          </Box>
          <Box sx={{ minWidth: 0 }}>{calendar}</Box>
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, gap: 1, borderTop: 1, borderColor: 'divider' }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>{summary}</Box>
        {cancelButton}
        {submitButton}
      </DialogActions>
    </Dialog>
  );
}
