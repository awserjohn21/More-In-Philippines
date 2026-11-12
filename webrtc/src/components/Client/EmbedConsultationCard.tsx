// The phone (MIL - Offline /app) consultation card: lawyer, date, time and a status pill, and
// tapping it opens the details in place (matter, duration, Reschedule, Cancel, Join, and the refund
// panel for a cancelled booking the lawyer refunds by hand). Join Now is marked in orange because
// it is the one action that leaves the page for the video room. If "Join now" is greyed out the
// session is not ready yet or has no room.
import { useState } from 'react';
import { Box, Button, ButtonBase, Chip, Collapse, Typography } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { InitialsAvatar } from '../Utils/LawyerPrimitives';
import { STATUS_META, type Consultation } from './Home';
import JoinSessionPreview from '../Video/JoinSessionPreview';
import RescheduleDialog from './Calendar/RescheduleDialog';
import { currentBookingWindow } from './Calendar/bookingAvailability';
import CancelBookingDialog from './Calendar/CancelBookingDialog';
import RefundPanel from './RefundPanel';
import { refundChipLabel } from './refundProgress';
import { CANCEL_CLOSED_TEXT, cancelClosed } from './consultationCardTime';

export default function EmbedConsultationCard({ consultation, onChanged }: { consultation: Consultation; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const meta = STATUS_META[consultation.status];
  const canManage = consultation.status === 'ready' || consultation.status === 'upcoming';
  const cancelIsClosed = cancelClosed(consultation.startTime);
  const canJoin = consultation.status === 'ready' && Boolean(consultation.room);
  const refund = consultation.pendingRefund;
  const refundLabel = refund ? refundChipLabel(refund.status) : null;

  return (
    <Box sx={{ bgcolor: 'background.paper', borderRadius: '18px' }}>
      <ButtonBase
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`${consultation.lawyerName}, ${consultation.date} ${consultation.time}`}
        sx={{ display: 'flex', width: '100%', textAlign: 'left', gap: 1.5, p: 2, alignItems: 'center', minHeight: 44, borderRadius: '18px' }}
      >
        <InitialsAvatar name={consultation.lawyerName} size={38} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontSize: 15, fontWeight: 600 }} noWrap>
            {consultation.lawyerName}
          </Typography>
          <Typography variant="body2" color="text.secondary">{consultation.date} · {consultation.time}</Typography>
        </Box>
        <Chip
          label={meta.label}
          size="small"
          variant="outlined"
          color={meta.color === 'default' ? undefined : meta.color}
        />
      </ButtonBase>

      <Collapse in={open} unmountOnExit>
        <Box sx={{ display: 'grid', gap: 1.25, px: 2, pb: 2, pt: 0.5 }}>
          {consultation.matter && <Typography variant="body2" color="text.secondary">§ {consultation.matter}</Typography>}
          {(consultation.pendingReschedule || refundLabel) && (
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
              {consultation.pendingReschedule && <Chip size="small" color="warning" label="Reschedule requested" />}
              {refundLabel && <Chip size="small" color={refundLabel === 'Refunded' ? 'success' : 'info'} label={refundLabel} />}
            </Box>
          )}
          {refund && (
            <RefundPanel refund={refund} lawyerName={consultation.lawyerName} lawyerNpub={consultation.lawyerNpub ?? null} compact onChanged={onChanged} />
          )}
          <Typography variant="body2">{consultation.duration} min · Virtual Room</Typography>

          {consultation.status !== 'completed' && (
            <Box sx={{ display: 'grid', gap: 1 }}>
              <Button
                variant="outlined"
                color="warning"
                disabled={!canJoin}
                endIcon={canJoin ? <OpenInNewIcon fontSize="small" /> : undefined}
                onClick={() => setPreviewOpen(true)}
                sx={{ minHeight: 48, textTransform: 'none', fontWeight: 600 }}
              >
                {consultation.status === 'ready' && 'Join now'}
                {consultation.status === 'upcoming' && 'Not yet time'}
                {consultation.status === 'pending_verification' && 'Awaiting confirmation'}
                {consultation.status === 'cancelled' && 'Cancelled'}
              </Button>
              {canManage && (
                <Box sx={{ display: 'flex', gap: 1 }}>
                  <Button fullWidth variant="outlined" disabled={Boolean(consultation.pendingReschedule)} onClick={() => setRescheduleOpen(true)} sx={{ minHeight: 44, textTransform: 'none' }}>
                    {consultation.pendingReschedule ? 'Reschedule pending' : 'Reschedule'}
                  </Button>
                  <Button fullWidth variant="outlined" color="error" disabled={cancelIsClosed} onClick={() => setCancelOpen(true)} sx={{ minHeight: 44, textTransform: 'none' }}>
                    Cancel
                  </Button>
                </Box>
              )}
              {canManage && cancelIsClosed && (
                <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'right' }}>{CANCEL_CLOSED_TEXT}</Typography>
              )}
            </Box>
          )}
        </Box>
      </Collapse>

      {consultation.room && (
        <JoinSessionPreview
          open={previewOpen}
          room={consultation.room}
          counterpartName={consultation.lawyerName}
          date={consultation.date}
          time={consultation.time}
          onClose={() => setPreviewOpen(false)}
        />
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
