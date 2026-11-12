// Shows a lawyer a refund they pay by hand: how much, where the client asked for it to go with a
// Copy button, and "I have sent this refund" to close it. This runs when the lawyer opens Refund
// in Messages, or a cancelled booking in the app. They would report the address missing, Copy
// doing nothing, or "This refund can't be marked as sent right now".

import { useState } from 'react';
import { Alert, Box, Button, CircularProgress, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import api, { extractApiError, extractApiErrorCode } from '../Utils/apiClient';

/** The refund summary the refund routes answer with (`RefundSummary`, refund_actions.rs). */
export interface RelayedRefund {
  id: number;
  slot_id: number;
  status: string;
  amount_sats: number;
  refund_destination: string | null;
  settled_at?: string | null;
  relayed: boolean;
}

const MONO = '"DM Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const NOT_PAYABLE = "This refund can't be marked as sent right now. Reopen it to see where it stands.";

function formatWhen(iso: string | null | undefined, withTime: boolean): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return withTime
    ? d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function StepRail({ n, on, last }: { n: number; on: boolean; last: boolean }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', flex: '0 0 26px' }}>
      <Box
        aria-hidden
        sx={{
          width: 26,
          height: 26,
          boxSizing: 'border-box',
          borderRadius: '50%',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: '0.8rem',
          fontWeight: 700,
          ...(on
            ? { bgcolor: 'primary.main', color: 'primary.contrastText' }
            : { bgcolor: 'background.paper', color: 'primary.main', border: '1.5px solid', borderColor: 'primary.main' }),
        }}
      >
        {n}
      </Box>
      {!last && <Box aria-hidden sx={{ flex: 1, width: 2, my: 0.5, bgcolor: 'divider' }} />}
    </Box>
  );
}

function StepHeading({ n, title }: { n: number; title: string }) {
  return (
    <Box>
      <Typography variant="overline" sx={{ display: 'block', lineHeight: 1.6, color: 'primary.main' }}>Step {n}</Typography>
      <Typography sx={{ fontSize: '0.9rem', fontWeight: 700, lineHeight: 1.3 }}>{title}</Typography>
    </Box>
  );
}

/**
 * The lawyer's side of a hand-paid refund (`relayed: true`), shared by the Messages dialog and
 * the booking page. MoreInLaw does not check the payment, so marking it sent is the lawyer's word.
 */
export default function RefundPayPanel({
  refund,
  clientName,
  startTime,
  onSettled,
  onClose,
}: {
  refund: RelayedRefund;
  clientName: string;
  startTime?: string | null;
  onSettled: (summary: RelayedRefund) => void;
  onClose?: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const destination = refund.refund_destination;
  const settled = refund.status === 'settled';
  // The server refuses mark-paid until the client's own payment has confirmed.
  const waitingOnPayment = refund.status === 'awaiting_original_confirmation';
  const cancelledOn = formatWhen(startTime, true);

  const copy = async () => {
    if (!destination) return;
    try {
      await navigator.clipboard.writeText(destination);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard refused: the address is on screen to select by hand.
    }
  };

  const markSent = async () => {
    setSending(true);
    setError(null);
    try {
      const { data } = await api.post<RelayedRefund>(`/db_api/refund/${refund.id}/mark-paid`);
      onSettled(data);
    } catch (e) {
      setError(extractApiErrorCode(e) === 'REFUND_NOT_PAYABLE' ? NOT_PAYABLE : extractApiError(e));
    } finally {
      setSending(false);
    }
  };

  const closeButton = onClose && (
    <Button variant="text" onClick={onClose} sx={{ textTransform: 'none', fontWeight: 600 }}>Close</Button>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {cancelledOn && (
        <Typography variant="body2" color="text.secondary">
          Cancelled consultation, <Box component="b" sx={{ color: 'text.primary' }}>{cancelledOn}</Box>.
        </Typography>
      )}
      <Typography variant="h4" component="p" sx={{ fontWeight: 600, lineHeight: 1 }}>
        {refund.amount_sats.toLocaleString('en-US')} sats
      </Typography>

      {settled && (
        <Alert severity="success">
          {`You marked this refund as sent${formatWhen(refund.settled_at, false) ? ` on ${formatWhen(refund.settled_at, false)}` : ''}.`}
        </Alert>
      )}

      {!settled && !destination && (
        <Alert severity="info">{clientName} has not said where to send it yet. You will be told when they do.</Alert>
      )}

      {!settled && destination && (
        <Box component="ol" aria-label="Refund steps" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column' }}>
          <Box component="li" sx={{ display: 'flex', gap: 1.5 }}>
            <StepRail n={1} on last={false} />
            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, pb: 2, pt: 0.25 }}>
              <StepHeading n={1} title="Pay from your wallet" />
              <Typography variant="body2" color="text.secondary">Send the refund to {clientName}'s address below.</Typography>
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                  border: '1px solid',
                  borderColor: 'divider',
                  borderRadius: '6px',
                  px: 1.5,
                  py: 1.25,
                }}
              >
                <Box component="code" sx={{ flex: 1, minWidth: 0, fontFamily: MONO, fontSize: '0.75rem', wordBreak: 'break-all', color: 'text.secondary' }}>
                  {destination}
                </Box>
                {copied ? <CheckCircleIcon color="success" fontSize="small" /> : <ContentCopyIcon fontSize="small" color="action" aria-hidden />}
              </Box>
            </Box>
          </Box>
          <Box component="li" sx={{ display: 'flex', gap: 1.5 }}>
            <StepRail n={2} on={false} last />
            <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1, pt: 0.25 }}>
              <StepHeading n={2} title="Mark it as sent" />
              <Typography variant="body2" color="text.secondary">Once the payment has left your wallet, tell {clientName}.</Typography>
              <Alert severity="warning" icon={<InfoOutlinedIcon fontSize="small" />}>
                MoreInLaw doesn't check payments. If anything is missing, sort it out with {clientName} in your conversation.
              </Alert>
              {waitingOnPayment && (
                <Alert severity="info">{clientName}'s own payment has not confirmed yet. You can mark this as sent once it has.</Alert>
              )}
            </Box>
          </Box>
        </Box>
      )}

      {error && <Alert severity="error">{error}</Alert>}

      <Box sx={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 1, pt: 0.5 }}>
        {closeButton}
        {!settled && destination && (
          <>
            <Button variant="outlined" onClick={copy} sx={{ textTransform: 'none', fontWeight: 600 }}>
              Copy
            </Button>
            <Button
              variant="contained"
              onClick={markSent}
              disabled={sending || waitingOnPayment}
              startIcon={sending ? <CircularProgress size={16} color="inherit" /> : undefined}
              sx={{ textTransform: 'none', fontWeight: 600 }}
            >
              I have sent this refund
            </Button>
          </>
        )}
      </Box>
    </Box>
  );
}
