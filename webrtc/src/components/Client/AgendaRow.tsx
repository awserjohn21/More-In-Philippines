// One row of the client's My Consultations agenda (option A): a date block, the lawyer and
// matter, a status chip, and Reschedule/Cancel when the booking is still theirs to change.
//
// This runs when a client opens My Consultations and scrolls past the Ready-to-join card. It
// goes wrong as: a date block reading "—" (no real start time came through), a status chip not
// matching what actually happened to the booking, or Reschedule/Cancel showing on a booking that
// is already completed or cancelled.

import { useState } from 'react';
import { Box, Typography, Button } from '@mui/material';
import { STATUS_META, type Consultation } from './Home';
import RescheduleDialog from './Calendar/RescheduleDialog';
import { currentBookingWindow } from './Calendar/bookingAvailability';
import CancelBookingDialog from './Calendar/CancelBookingDialog';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dateParts(iso: string | undefined): { month: string; day: string; weekday: string } {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return { month: '', day: '—', weekday: '' };
  return { month: MONTHS[d.getMonth()], day: String(d.getDate()).padStart(2, '0'), weekday: WEEKDAYS[d.getDay()] };
}

/** The status chip's label and tone. Starts from the same `STATUS_META` the Dashboard's
 *  `ConsultationCard` uses, so the two surfaces never disagree on what a status is called,
 *  then layers on the two things a status alone doesn't capture: an open reschedule request
 *  (its own label — "Reschedule requested" reads as the actual blocker, not just "Upcoming")
 *  and a refund in flight (appended, since it can trail any terminal status). */
function chipFor(c: Consultation): { label: string; color: typeof STATUS_META[Consultation['status']]['color'] } {
  if ((c.status === 'ready' || c.status === 'upcoming') && c.pendingReschedule) {
    return { label: 'Reschedule requested', color: 'warning' };
  }
  const base = STATUS_META[c.status];
  if (c.pendingRefund) return { label: `${base.label} · refund pending`, color: base.color };
  return base;
}

export default function AgendaRow({
  consultation,
  onChanged,
}: {
  consultation: Consultation;
  onChanged?: () => void;
}) {
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const { month, day, weekday } = dateParts(consultation.startTime);
  const chip = chipFor(consultation);
  const canManage = consultation.status === 'ready' || consultation.status === 'upcoming';

  return (
    <Box
      sx={{
        bgcolor: 'brand.card',
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        px: 2.5,
        py: 1.5,
        display: 'flex',
        alignItems: 'center',
        gap: 2.5,
        flexWrap: 'wrap',
      }}
    >
      <Box sx={{ width: 56, flexShrink: 0, textAlign: 'center', fontVariantNumeric: 'lining-nums' }}>
        <Typography variant="overline" sx={{ display: 'block', lineHeight: 1.2 }}>{month}</Typography>
        <Typography variant="h5" sx={{ fontWeight: 600, lineHeight: 1 }}>{day}</Typography>
        <Typography variant="caption" color="text.secondary">{weekday}</Typography>
      </Box>

      <Box sx={{ width: 112, flexShrink: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{consultation.time}</Typography>
        <Typography variant="caption" color="text.secondary">{consultation.duration}m</Typography>
      </Box>

      <Box sx={{ flex: 1, minWidth: 160 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{consultation.lawyerName}</Typography>
        {consultation.matter && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
            {consultation.matter}
          </Typography>
        )}
      </Box>

      <Box
        sx={{
          px: 1.25,
          py: 0.25,
          borderRadius: 999,
          fontSize: '0.72rem',
          fontWeight: 600,
          flexShrink: 0,
          ...(chip.color === 'default'
            ? { bgcolor: 'action.hover', color: 'text.secondary' }
            : { bgcolor: `${chip.color}.light`, color: `${chip.color}.dark` }),
        }}
      >
        {chip.label}
      </Box>

      {canManage && (
        <Box sx={{ display: 'flex', gap: 1, flexShrink: 0 }}>
          <Button
            variant="outlined"
            size="small"
            sx={{ textTransform: 'none' }}
            disabled={!!consultation.pendingReschedule}
            onClick={() => setRescheduleOpen(true)}
          >
            {consultation.pendingReschedule ? 'Reschedule pending' : 'Reschedule'}
          </Button>
          <Button
            variant="outlined"
            color="error"
            size="small"
            sx={{ textTransform: 'none' }}
            onClick={() => setCancelOpen(true)}
          >
            Cancel
          </Button>
        </Box>
      )}

      {rescheduleOpen && (
        <RescheduleDialog
          open={rescheduleOpen}
          onClose={() => setRescheduleOpen(false)}
          slotId={consultation.slotId}
          lawyerId={Number(consultation.lawyerId)}
          current={currentBookingWindow(consultation.startTime, consultation.duration, consultation.lawyerName)}
          onSubmitted={() => onChanged?.()}
        />
      )}
      {cancelOpen && (
        <CancelBookingDialog
          open={cancelOpen}
          onClose={() => setCancelOpen(false)}
          slotId={consultation.slotId}
          onCancelled={() => onChanged?.()}
        />
      )}
    </Box>
  );
}
