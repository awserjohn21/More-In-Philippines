// LightningPaymentModal.tsx
import { useState, useEffect, useRef } from "react";
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";

interface LightningPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  lawyerId: string;
  selectedDate: Date | null;
  selectedTimeSlot: string;
  timeSlotDisplay: string;
  slotStartTime: Date | null;
  slotEndTime: Date | null;
  onPaymentSuccess?: () => Promise<void>;
  /** When resuming after a reload, the persisted split-payment session to rehydrate. */
  resumeSession?: PendingSplitPayment | null;
}

interface InvoiceResponse {
  id: number;
  invoice: string;
  wallet: string;
  qr_svg: string;
  message: string;
  consultation_fee_sats: number;
  platform_fee_sats: number;
  amount_forwarded_to_lawyer_sats: number;
  total_amount_sats: number;
}

// Split (two-invoice) Lightning payment: attorney invoice (paid directly to the
// lawyer's wallet) + platform fee invoice (paid to BTCPay).
interface SplitPaymentSession {
  session_id: number;
  attorney_invoice: string;
  attorney_fee_sats: number;
  attorney_qr: string;
  attorney_verify: boolean;
  platform_invoice: string;
  platform_fee_sats: number;
  platform_qr: string;
  expires_at: string;
}

// REMOVED: VerifyResponse — no longer needed, BTCPay confirms automatically

// Persisted so an in-flight split payment survives a reload / network blip. The paywall
// server holds the authoritative state in `split_payment_sessions`; this is just enough
// to re-open the modal and resume polling on the exact same session. Stored in
// localStorage (the QR SVGs are a couple of KB — acceptable) under PENDING_SPLIT_KEY.
export interface PendingSplitPayment {
  version: 1;
  lawyerId: string;
  clientPubkey?: string;
  session: SplitPaymentSession;
  splitStep: 'platform' | 'attorney';
  platformPaid: boolean;
  selectedDateISO: string | null;
  slotStartISO: string;
  slotEndISO: string;
  timeSlotDisplay: string;
  savedAt: number;
}

export const PENDING_SPLIT_KEY = "autodrafter.pendingSplitPayment";

export function readPendingSplitPayment(): PendingSplitPayment | null {
  try {
    const raw = localStorage.getItem(PENDING_SPLIT_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw) as PendingSplitPayment;
    if (rec?.version !== 1 || !rec.session?.session_id) return null;
    // Drop records whose session has fully expired AND nothing was collected — there is
    // nothing to resume or refund. Platform-paid/expired sessions are kept so the client
    // can still be shown a refund link.
    const expiredMs = new Date(rec.session.expires_at).getTime();
    if (!Number.isNaN(expiredMs) && expiredMs < Date.now() && !rec.platformPaid) {
      localStorage.removeItem(PENDING_SPLIT_KEY);
      return null;
    }
    return rec;
  } catch {
    return null;
  }
}

export function clearPendingSplitPayment() {
  try { localStorage.removeItem(PENDING_SPLIT_KEY); } catch { /* ignore */ }
}

interface ValidateProBonoResponse {
  valid: boolean;
  message: string;
  code_id: number | null;
}

interface ValidateMonthlyProBonoResponse {
  valid: boolean;
  message: string;
  code_id: number | null;
  restrictions?: {
    already_used_this_month: boolean;
    code_valid_for_month: string;
    current_month: string;
    can_use_now: boolean;
  };
}

// REMOVED: 'verification' and 'blocked' steps — BTCPay confirms automatically, no preimage needed
type PaymentStep =
  | 'loading'
  | 'payment-choice'
  | 'terms'
  | 'qr-display'        // now auto-polls /check-payment every 3s
  | 'probono-entry'
  | 'onchain-address'   // polls /check-onchain-payment every 15s, books slot on paid
  | 'success'
  | 'refunded'          // cancelled before the attorney leg — shows the fee refund link
  | 'error';

interface OnchainPaymentResponse {
  id: number;
  address: string;
  qr_svg: string;
  message: string;
  platform_fee_percentage: number;
  expires_at: string;
}

interface OnchainStatusResponse {
  payment_id: number;
  address: string;
  amount_received_sats: number | null;
  paid: boolean;
  txid: string | null;
  status: 'waiting' | 'confirming' | 'paid' | 'expired' | 'forwarded';
  message: string;
  expires_at: string;
  expired: boolean;
}

/** Modal for booking a slot: Lightning invoice (QR/verify) or Pro Bono code; fetches user, invoice, validates and books. */
export default function LightningPaymentModal({
  isOpen,
  onClose,
  lawyerId,
  selectedDate,
  timeSlotDisplay,
  slotStartTime,
  slotEndTime,
  onPaymentSuccess,
  resumeSession,
}: LightningPaymentModalProps) {
  const [step, setStep] = useState<PaymentStep>('payment-choice');
  const [invoiceData, setInvoiceData] = useState<InvoiceResponse | null>(null);
  // REMOVED: preimage state
  const [proBonoCode, setProBonoCode] = useState("");
  const [, setValidatedCodeId] = useState<number | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  // REMOVED: isBlocked, closeTimer states
  const [agreeToTerms, setAgreeToTerms] = useState(false);
  const [isProBono, setIsProBono] = useState(false);
  const [isOnchain, setIsOnchain] = useState(false);
  const [userId, setUserId] = useState<number | null>(null);

  // Lightning BTCPay polling
  const [pollStatus, setPollStatus] = useState("Waiting for payment...");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Split (two-invoice) Lightning payment state
  const [splitSession, setSplitSession] = useState<SplitPaymentSession | null>(null);
  const [platformPaid, setPlatformPaid] = useState(false);
  const [attorneyPaid, setAttorneyPaid] = useState<boolean | null>(null);
  const [splitExpiresIn, setSplitExpiresIn] = useState<number>(300);
  // Sequential sub-step: pay the (refundable) platform fee first, then the attorney
  // (direct, irreversible — the point of no return).
  const [splitStep, setSplitStep] = useState<'platform' | 'attorney'>('platform');
  // Cancellation / refund of the platform fee.
  const [refundUrl, setRefundUrl] = useState<string | null>(null);
  const [refundLnurl, setRefundLnurl] = useState<string | null>(null);
  const [refundQr, setRefundQr] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [acking, setAcking] = useState(false);
  const bookedRef = useRef(false);
  // Tracks the one-time platform→attorney advance so we don't rewrite localStorage every poll.
  const advancedToAttorneyRef = useRef(false);
  // Ensures we rehydrate a resumed session only once per open.
  const resumeHydratedRef = useRef(false);

  // On-chain state
  const [onchainData, setOnchainData] = useState<OnchainPaymentResponse | null>(null);
  const [onchainPollStatus, setOnchainPollStatus] = useState("Waiting for payment...");
  const [copiedAddress, setCopiedAddress] = useState(false);
  const onchainDataRef = useRef<OnchainPaymentResponse | null>(null);
  const onchainPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const stopOnchainPolling = () => {
    if (onchainPollRef.current) {
      clearInterval(onchainPollRef.current);
      onchainPollRef.current = null;
    }
  };

  // Persist just enough to resume this split payment after a reload. The paywall server
  // is the source of truth for payment state; this only rehydrates the modal + session.
  const persistPending = (
    session: SplitPaymentSession,
    step: 'platform' | 'attorney',
    paidPlatform: boolean,
  ) => {
    if (!slotStartTime || !slotEndTime) return;
    let clientPubkey: string | undefined;
    try {
      const acct = JSON.parse(
        localStorage.getItem("accountInfo.client") || localStorage.getItem("accountInfo") || "{}",
      );
      clientPubkey = acct?.pubkey;
    } catch { /* ignore */ }
    const rec: PendingSplitPayment = {
      version: 1,
      lawyerId,
      clientPubkey,
      session,
      splitStep: step,
      platformPaid: paidPlatform,
      selectedDateISO: selectedDate ? selectedDate.toISOString() : null,
      slotStartISO: slotStartTime.toISOString(),
      slotEndISO: slotEndTime.toISOString(),
      timeSlotDisplay,
      savedAt: Date.now(),
    };
    try { localStorage.setItem(PENDING_SPLIT_KEY, JSON.stringify(rec)); } catch { /* ignore */ }
  };

  // Fetch the user ID when the modal opens (unchanged)
  useEffect(() => {
    const fetchUser = async () => {
      try {
        const { data } = await api.get(`/db_api/user`);
        if (data.user && data.user.id) {
          setUserId(data.user.id);
        }
      } catch (err) {
        console.error("Failed to fetch user for pro bono booking:", err);
      }
    };

    if (isOpen) {
      fetchUser();
    }
  }, [isOpen]);

  // Resume a persisted split payment after a reload: rehydrate the session + step and
  // let the polling effect below take over. Runs once per open.
  useEffect(() => {
    if (!isOpen) { resumeHydratedRef.current = false; return; }
    if (!resumeSession || resumeHydratedRef.current) return;
    resumeHydratedRef.current = true;
    setIsProBono(false);
    setIsOnchain(false);
    setSplitSession(resumeSession.session);
    setSplitStep(resumeSession.splitStep);
    setPlatformPaid(resumeSession.platformPaid);
    advancedToAttorneyRef.current = resumeSession.platformPaid;
    setAttorneyPaid(null);
    setRefundUrl(null);
    bookedRef.current = false;
    setErrorMessage("");
    setPollStatus("Resuming your payment...");
    setStep('qr-display');
  }, [isOpen, resumeSession]);

  // REMOVED: isBlocked auto-close timer effect
  // REMOVED: closeTimer cleanup effect

  // Split payment: poll /check-split-payment every 3s. The backend releases the
  // meeting link once the platform fee confirms AND (for LUD-21 wallets) the
  // attorney payment is verified. Arrival of `meeting_link` triggers booking.
  useEffect(() => {
    if (step !== 'qr-display' || !splitSession) return;

    stopPolling();

    const poll = async () => {
      try {
        const res = await fetch(
          `${PAYWALL_SERVER_URL}/check-split-payment?session_id=${splitSession.session_id}`
        );
        const data = await res.json();

        if (typeof data.expires_in_secs === 'number') setSplitExpiresIn(data.expires_in_secs);
        if (data.attorney_paid !== null && data.attorney_paid !== undefined) {
          setAttorneyPaid(data.attorney_paid);
        }

        // Platform fee settled → advance to the (final, irreversible) attorney step.
        if (data.platform_paid) {
          setPlatformPaid(true);
          if (!advancedToAttorneyRef.current) {
            advancedToAttorneyRef.current = true;
            setSplitStep('attorney');
            persistPending(splitSession, 'attorney', true);
          }
        }

        // Cancelled (by the client or the auto-refund reaper) → show the refund QR/link.
        if (data.cancelled) {
          stopPolling();
          setRefundUrl(data.refund_url ?? null);
          setRefundLnurl(data.refund_lnurl ?? null);
          setRefundQr(data.refund_qr ?? null);
          setStep('refunded');
          clearPendingSplitPayment();
          return;
        }

        // Attorney declined the booking — terminal.
        if (data.declined) {
          stopPolling();
          setErrorMessage("The attorney could not confirm your booking (payment not verified on their side). If you were charged, please contact support for a refund.");
          setStep('error');
          clearPendingSplitPayment();
          return;
        }

        // Attorney confirmed → meeting link released → done.
        if (data.meeting_link) {
          stopPolling();
          if (!bookedRef.current) {
            bookedRef.current = true;
            try { await bookSlot(); } catch (e) { console.error("Slot booking error:", e); }
          }
          setSuccessMessage("Confirmed by the attorney! Your consultation is booked.");
          setStep('success');
          clearPendingSplitPayment();
          if (onPaymentSuccess) {
            try { await onPaymentSuccess(); } catch (err) { console.error(err); }
          }
          setTimeout(() => handleClose(), 10000);
          return;
        }

        // Both legs paid → create the booking (idempotent) and finish.
        // The join button appears in "My Scheduled Video Conferences" once the attorney confirms.
        if (data.payment_complete) {
          stopPolling();
          if (!bookedRef.current) {
            bookedRef.current = true;
            try {
              await bookSlot();
            } catch (e) {
              console.error("Slot booking error:", e);
            }
          }
          setSuccessMessage("Booking scheduled! You'll see a join link once the attorney confirms.");
          setStep('success');
          clearPendingSplitPayment();
          if (onPaymentSuccess) {
            try { await onPaymentSuccess(); } catch (err) { console.error(err); }
          }
          setTimeout(() => handleClose(), 6000);
          return;
        }

        // Still waiting for payment — show countdown.
        if (data.expired) {
          stopPolling();
          setErrorMessage("Payment session expired. Please generate a new one.");
          setStep('error');
          clearPendingSplitPayment();
          return;
        }

        const remaining = typeof data.expires_in_secs === 'number' ? data.expires_in_secs : 0;
        const mins = Math.floor(Math.max(0, remaining) / 60);
        const secs = Math.max(0, remaining) % 60;
        setPollStatus(
          `Waiting for payment... (${mins}:${String(secs).padStart(2, '0')} remaining)`
        );
      } catch (err) {
        console.error("Split poll error:", err);
        // don't stop on transient network error — just retry next tick
      }
    };

    poll(); // immediate first check
    pollRef.current = setInterval(poll, 3000);

    return () => stopPolling();
  }, [step, splitSession]);

  // On-chain: poll /check-onchain-payment every 15s; on paid → book slot → success
  useEffect(() => {
    if (step !== 'onchain-address' || !onchainDataRef.current) return;
    const id = onchainDataRef.current.id;

    const poll = async () => {
      try {
        const res = await fetch(`${PAYWALL_SERVER_URL}/check-onchain-payment?payment_id=${id}`);
        const data: OnchainStatusResponse = await res.json();

        if (data.expired && !data.txid) {
          stopOnchainPolling();
          setErrorMessage('Payment address expired. Please start again.');
          setStep('error');
          return;
        }

        if (data.paid) {
          stopOnchainPolling();
          setOnchainPollStatus('Payment confirmed! Booking your slot...');
          try { await bookSlot(); } catch (e) { console.error('Slot booking error (onchain):', e); }
          setSuccessMessage('On-chain payment confirmed! Your slot is booked.');
          setStep('success');
          if (onPaymentSuccess) { try { await onPaymentSuccess(); } catch (err) { console.error(err); } }
          setTimeout(() => handleClose(), 10000);
          return;
        }

        setOnchainPollStatus(data.message || 'Waiting for payment...');
      } catch (err) {
        console.error('On-chain poll error:', err);
      }
    };

    poll();
    onchainPollRef.current = setInterval(poll, 15000);
    return () => stopOnchainPolling();
  }, [step]);

  // Cleanup on close/unmount
  useEffect(() => {
    if (!isOpen) { stopPolling(); stopOnchainPolling(); }
  }, [isOpen]);

  // Fetch the two-invoice split payment session (attorney + platform fee)
  const fetchSplitPayment = async () => {
    setStep('loading');
    setErrorMessage("");
    setPlatformPaid(false);
    setAttorneyPaid(null);
    setRefundUrl(null);
    setSplitStep('platform');
    bookedRef.current = false;

    try {
      const response = await fetch(
        `${PAYWALL_SERVER_URL}/generate-split-payment?lawyer_id=${lawyerId}`
      );

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Failed to generate payment: ${response.statusText}`);
      }

      const data: SplitPaymentSession = await response.json();
      setSplitSession(data);
      setSplitExpiresIn(300);
      setPollStatus("Waiting for payment...");
      // Persist immediately so a reload right after generating the invoices can resume.
      persistPending(data, 'platform', false);
      setStep('qr-display');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to generate payment'
      );
      setStep('error');
    }
  };

  const generateOnchainPayment = async () => {
    setStep('loading');
    setErrorMessage('');
    try {
      const res = await fetch(`${PAYWALL_SERVER_URL}/generate-onchain-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lawyer_id: parseInt(lawyerId) }),
      });
      if (!res.ok) {
        const e = await res.json();
        throw new Error(e.error || 'Failed to generate payment address');
      }
      const data: OnchainPaymentResponse = await res.json();
      onchainDataRef.current = data;
      setOnchainData(data);
      setOnchainPollStatus('Waiting for payment...');
      setStep('onchain-address');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate payment address');
      setStep('error');
    }
  };

  const validateMonthlyProBonoCode = async () => {
    if (verifying) return;
    const trimmedCode = proBonoCode.trim();
    
    if (trimmedCode.length !== 64 || !trimmedCode.match(/^[0-9a-fA-F]+$/)) {
      setErrorMessage("Invalid code format (must be 64 hex characters)");
      return;
    }
    
    if (!userId) {
      setErrorMessage("You must be logged in to use pro bono codes.");
      return;
    }
    
    setVerifying(true);
    setErrorMessage("");
    
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/validate-monthly-probono-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: trimmedCode,
          lawyer_id: parseInt(lawyerId),
          user_id: userId,
        }),
      });
      
      const result: ValidateMonthlyProBonoResponse = await response.json();
      
      if (result.valid && result.code_id) {
        setValidatedCodeId(result.code_id);
        await bookSlotWithMonthlyProBono(result.code_id);
      } else {
        let message = result.message;
        if (result.restrictions) {
          if (result.restrictions.already_used_this_month) {
            message += "\n\n💡 Tip: You can book again next month!";
          } else if (!result.restrictions.can_use_now) {
            message += `\n\n💡 This code is for ${result.restrictions.code_valid_for_month}. Current month is ${result.restrictions.current_month}.`;
          }
        }
        setErrorMessage(message);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to validate code');
    } finally {
      setVerifying(false);
    }
  };

  const bookSlotWithMonthlyProBono = async (codeId: number) => {
    try {
      await bookSlot();
      
      await fetch(`${PAYWALL_SERVER_URL}/use-monthly-probono-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code_id: codeId,
          user_id: userId,
          booking_id: null,
        }),
      });
      
      setSuccessMessage("Pro bono booking confirmed! Your consultation is scheduled.");
      setStep('success');
      
      if (onPaymentSuccess) {
        try { await onPaymentSuccess(); } catch (err) { console.error(err); }
      }
      
      setTimeout(() => handleClose(), 10000);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to book slot');
      setStep('error');
    }
  };

  // validateProBonoCode — kept unchanged for time-limited codes
  // @ts-expect-error — kept for planned pro-bono code feature; see Priority 3 audit
  const validateProBonoCode = async () => {
    if (verifying) return;
    const trimmedCode = proBonoCode.trim();
    
    if (trimmedCode.length !== 64) {
      setErrorMessage("Code must be exactly 64 characters");
      return;
    }
    if (!trimmedCode.match(/^[0-9a-fA-F]+$/)) {
      setErrorMessage("Invalid code format");
      return;
    }
    
    setVerifying(true);
    setErrorMessage("");
    
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/validate-probono-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmedCode, lawyer_id: parseInt(lawyerId) }),
      });
      const result: ValidateProBonoResponse = await response.json();
      if (result.valid && result.code_id) {
        setValidatedCodeId(result.code_id);
        await bookSlotWithProBono(result.code_id);
      } else {
        setErrorMessage(result.message);
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to validate code');
    } finally {
      setVerifying(false);
    }
  };

  const bookSlotWithProBono = async (codeId: number) => {
    try {
      await bookSlot();
      await fetch(`${PAYWALL_SERVER_URL}/use-probono-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code_id: codeId, user_id: userId }),
      });
      setSuccessMessage("Pro bono booking confirmed! Your consultation is scheduled.");
      setStep('success');
      if (onPaymentSuccess) {
        try { await onPaymentSuccess(); } catch (err) { console.error(err); }
      }
      setTimeout(() => handleClose(), 10000);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to book slot');
      setStep('error');
    }
  };

  // REMOVED: verifyPayment function — no preimage needed, BTCPay confirms server-side

  // Book the time slot in the database (unchanged)
  const bookSlot = async () => {
    if (!slotStartTime || !slotEndTime) {
      console.error('Missing slot start or end time');
      return;
    }
    const formatForNaiveDateTime = (date: Date): string => {
      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      const hours = String(date.getHours()).padStart(2, '0');
      const minutes = String(date.getMinutes()).padStart(2, '0');
      const seconds = String(date.getSeconds()).padStart(2, '0');
      return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
    };
    await api.post('/add_booked_slot', {
      start_time: formatForNaiveDateTime(slotStartTime),
      end_time: formatForNaiveDateTime(slotEndTime),
      lawyer_id: parseInt(lawyerId),
      // Link the booking to its split-payment session so the attorney can
      // review payment status and confirm/decline it. Null for pro-bono.
      // The backend is idempotent on payment_session_id, so a resumed/retried
      // call after a reload can never create a duplicate slot.
      payment_session_id: splitSession?.session_id ?? null,
    });
    console.log('Slot booked successfully');
  };

  // Cancel before the (irreversible) attorney leg. Refunds the platform fee via a
  // BTCPay pull-payment link if it was already paid.
  const cancelBooking = async () => {
    if (!splitSession || cancelling) return;
    setCancelling(true);
    try {
      const res = await fetch(`${PAYWALL_SERVER_URL}/cancel-split-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: splitSession.session_id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // e.g. ATTORNEY_ALREADY_PAID — nothing to cancel.
        setErrorMessage(data.error || 'This booking can no longer be cancelled.');
        setStep('error');
        return;
      }
      stopPolling();
      setRefundUrl(data.refund_url ?? null);
      setRefundLnurl(data.refund_lnurl ?? null);
      setRefundQr(data.refund_qr ?? null);
      setStep('refunded');
      clearPendingSplitPayment();
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : 'Could not cancel this booking.');
      setStep('error');
    } finally {
      setCancelling(false);
    }
  };

  // For lawyer wallets without LUD-21 verify: the client tells us they've paid the
  // attorney. The next poll then observes payment_complete and books the slot.
  const ackAttorneyPaid = async () => {
    if (!splitSession || acking) return;
    setAcking(true);
    try {
      const res = await fetch(`${PAYWALL_SERVER_URL}/ack-attorney-paid`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: splitSession.session_id }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMessage(data.error || 'Could not confirm the attorney payment.');
        setStep('error');
        return;
      }
      setPollStatus('Finalizing your booking...');
    } catch (e) {
      console.error('ack-attorney-paid error:', e);
    } finally {
      setAcking(false);
    }
  };

  const handleClose = () => {
    stopPolling();
    stopOnchainPolling();
    setStep('payment-choice');
    setInvoiceData(null);
    setSplitSession(null);
    setPlatformPaid(false);
    setAttorneyPaid(null);
    setRefundUrl(null);
    setRefundLnurl(null);
    setRefundQr(null);
    setSplitExpiresIn(300);
    setSplitStep('platform');
    bookedRef.current = false;
    advancedToAttorneyRef.current = false;
    resumeHydratedRef.current = false;
    setProBonoCode("");
    setValidatedCodeId(null);
    setErrorMessage("");
    setSuccessMessage("");
    setVerifying(false);
    setAgreeToTerms(false);
    setIsProBono(false);
    setIsOnchain(false);
    setOnchainData(null);
    onchainDataRef.current = null;
    setOnchainPollStatus("Waiting for payment...");
    setCopiedAddress(false);
    setPollStatus("Waiting for payment...");
    // NOTE: we intentionally do NOT clear the persisted pending payment here — closing
    // mid-flow (X / backdrop) should still be resumable on the next load. Terminal states
    // (success / refunded / declined / expired) clear it explicitly via the poll handlers.
    // NOTE: no window.location.reload() — that was what destroyed in-flight state.
    onClose();
  };

  const handleProceedToPayment = () => {
    if (!agreeToTerms) return;
    if (isOnchain) { generateOnchainPayment(); } else { fetchSplitPayment(); }
  };

  // REMOVED: handleProceedToVerification

  if (!isOpen) return null;

  return (
    <>
      {/* Bootstrap Modal Backdrop */}
      <div 
        className="modal-backdrop fade show" 
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
        onClick={handleClose}
      />
      
      {/* Bootstrap Modal */}
      <div 
        className="modal fade show d-block" 
        tabIndex={-1} 
        role="dialog"
        style={{ display: 'block' }}
      >
        <div className="modal-dialog modal-dialog-centered" role="document">
          <div className="modal-content">
            {/* Modal Header */}
            <div className="modal-header border-bottom">
              <h5 className="modal-title fw-bold">
                {isProBono ? '🎁 Pro Bono Booking' : isOnchain ? '₿ On-chain Bitcoin Payment' : '⚡ Lightning Network Payment'}
              </h5>
              <button
                type="button"
                className="btn-close"
                onClick={handleClose}
                aria-label="Close"
              />
            </div>
            
            {/* Modal Body */}
            <div className="modal-body">
              {/* Appointment Details — unchanged */}
              <div className="alert alert-info mb-3" role="alert">
                <div className="d-flex align-items-start">
                  <svg 
                    xmlns="http://www.w3.org/2000/svg" 
                    width="20" height="20" fill="currentColor" 
                    className="bi bi-calendar-check me-2 mt-1 flex-shrink-0" 
                    viewBox="0 0 16 16"
                  >
                    <path d="M10.854 7.146a.5.5 0 0 1 0 .708l-3 3a.5.5 0 0 1-.708 0l-1.5-1.5a.5.5 0 1 1 .708-.708L7.5 9.793l2.646-2.647a.5.5 0 0 1 .708 0z"/>
                    <path d="M3.5 0a.5.5 0 0 1 .5.5V1h8V.5a.5.5 0 0 1 1 0V1h1a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2h1V.5a.5.5 0 0 1 .5-.5zM1 4v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V4H1z"/>
                  </svg>
                  <div>
                    <strong>Booking Details:</strong>
                    <div className="mt-1">
                      <small className="d-block text-muted">
                        {selectedDate?.toLocaleDateString('en-US', {
                          weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
                        })}
                      </small>
                      <small className="d-block text-muted">Time: {timeSlotDisplay}</small>
                    </div>
                  </div>
                </div>
              </div>
            
              {/* Payment Choice Screen — unchanged except Lightning bullet points updated */}
              {step === 'payment-choice' && (
                <div>
                  <h6 className="text-center mb-4 fw-semibold">Choose Booking Method</h6>
                  <div className="row g-3">
                    <div className="col-12">
                      <div 
                        className="card h-100 border-primary cursor-pointer"
                        style={{ cursor: 'pointer' }}
                        onClick={() => { setIsProBono(false); setStep('terms'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" fill="currentColor" className="text-warning" viewBox="0 0 16 16">
                              <path d="M11.251.068a.5.5 0 0 1 .227.58L9.677 6.5H13a.5.5 0 0 1 .364.843l-8 8.5a.5.5 0 0 1-.842-.49L6.323 9.5H3a.5.5 0 0 1-.364-.843l8-8.5a.5.5 0 0 1 .615-.09z"/>
                            </svg>
                          </div>
                          <h5 className="card-title">⚡ Lightning Payment</h5>
                          <p className="card-text text-muted small mb-3">
                            {invoiceData 
                              ? `Pay ${invoiceData.total_amount_sats.toLocaleString()} sats` 
                              : "Pay via Lightning Network"}
                          </p>
                          <ul className="list-unstyled text-start small">
                            <li className="mb-1">✓ Automatic confirmation — no preimage needed</li>
                            <li className="mb-1">✓ Secure Bitcoin payment</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    <div className="col-12">
                      <div 
                        className="card h-100 border-success cursor-pointer"
                        style={{ cursor: 'pointer' }}
                        onClick={() => { if (!userId) return; setIsProBono(true); setStep('probono-entry'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" fill="currentColor" className="text-success" viewBox="0 0 16 16">
                              <path d="m8 2.748-.717-.737C5.6.281 2.514.878 1.4 3.053c-.523 1.023-.641 2.5.314 4.385.92 1.815 2.834 3.989 6.286 6.357 3.452-2.368 5.365-4.542 6.286-6.357.955-1.886.838-3.362.314-4.385C13.486.878 10.4.28 8.717 2.01L8 2.748zM8 15C-7.333 4.868 3.279-3.04 7.824 1.143c.06.055.119.112.176.171a3.12 3.12 0 0 1 .176-.17C12.72-3.042 23.333 4.867 8 15z"/>
                            </svg>
                          </div>
                          <h5 className="card-title">🎁 Pro Bono Code</h5>
                          <p className="card-text text-muted small mb-3">Book free consultation with a pro bono code</p>
                          <ul className="list-unstyled text-start small">
                            <li className="mb-1">✓ No payment required</li>
                            <li className="mb-1">✓ Lawyer-provided code</li>
                            <li className="mb-1">✓ One-time use code</li>
                          </ul>
                          {!userId && (
                            <div className="alert alert-warning small mt-2 mb-0" role="alert">
                              <strong>⚠️</strong> Login required to use pro bono codes
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="col-12">
                      <div
                        className="card h-100"
                        style={{ cursor: 'pointer', border: '2px solid #f7931a' }}
                        onClick={() => { setIsProBono(false); setIsOnchain(true); setStep('terms'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3" style={{ fontSize: '3rem', lineHeight: 1 }}>₿</div>
                          <h5 className="card-title">₿ On-chain Bitcoin</h5>
                          <p className="card-text text-muted small mb-3">Pay to a unique Bitcoin address</p>
                          <ul className="list-unstyled text-start small">
                            <li className="mb-1">✓ Unique address per booking</li>
                            <li className="mb-1">✓ 24-hour payment window</li>
                            <li className="mb-1">✓ Confirmed after blockchain settlement</li>
                          </ul>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="text-center mt-3">
                    <button className="btn btn-outline-secondary" onClick={handleClose}>Cancel</button>
                  </div>
                </div>
              )}

              {/* Pro Bono Code Entry — unchanged */}
              {step === 'probono-entry' && (
                <div>
                  <h6 className="mb-3 fw-semibold text-center">Enter Pro Bono Code</h6>
                  <div className="alert alert-success" role="alert">
                    <h6 className="alert-heading">🎁 Pro Bono Consultation</h6>
                    <p className="small mb-0">Enter the 64-character code provided by your lawyer to book a free consultation.</p>
                    <ul className="small mb-0">
                      <li>Code must be valid for the <strong>current month</strong></li>
                      <li>You can only book <strong>ONE</strong> pro bono consultation per month</li>
                      <li>This applies across all lawyers</li>
                      <li>Code expires at the end of its valid month</li>
                    </ul>
                  </div>
                  <div className="mb-3">
                    <label htmlFor="proBonoCode" className="form-label">
                      Pro Bono Code <span className="text-danger">*</span>
                    </label>
                    <input
                      type="text"
                      className="form-control font-monospace"
                      id="proBonoCode"
                      placeholder="Enter 64-character code"
                      value={proBonoCode}
                      onChange={(e) => { setProBonoCode(e.target.value); setErrorMessage(""); }}
                      maxLength={64}
                      disabled={verifying}
                      style={{ fontSize: '0.85rem' }}
                    />
                    <div className="form-text">Must be exactly 64 hexadecimal characters (0-9, a-f)</div>
                  </div>
                  {errorMessage && (
                    <div className="alert alert-danger small" role="alert" style={{ whiteSpace: 'pre-line' }}>
                      <strong>❌ Error:</strong> {errorMessage}
                    </div>
                  )}
                  <div className="d-grid gap-2">
                    <button
                      className="btn btn-success"
                      onClick={validateMonthlyProBonoCode}
                      disabled={verifying || proBonoCode.trim().length !== 64}
                    >
                      {verifying ? (
                        <><span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Validating...</>
                      ) : 'Validate & Book Appointment'}
                    </button>
                    <button className="btn btn-outline-secondary" onClick={() => setStep('payment-choice')} disabled={verifying}>
                      Back to Options
                    </button>
                  </div>
                </div>
              )}

              {/* Payment Breakdown — unchanged except removed 'verification' from condition */}
              {invoiceData && !isProBono && step === 'qr-display' && (
                <div className="card mb-3 border-primary">
                  <div className="card-header bg-primary bg-opacity-10">
                    <strong>💰 Payment Breakdown</strong>
                  </div>
                  <div className="card-body">
                    <div className="d-flex justify-content-between mb-2">
                      <span>Consultation Fee:</span>
                      <span className="fw-semibold">{invoiceData.consultation_fee_sats.toLocaleString()} sats</span>
                    </div>
                    <hr className="my-2" />
                    <div className="d-flex justify-content-between mb-3">
                      <strong>Total You Pay:</strong>
                      <strong className="text-primary">{invoiceData.total_amount_sats.toLocaleString()} sats</strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Terms & Platform Agreement — unchanged */}
              {step === 'terms' && (
                <div>
                  <div className="alert alert-primary" role="alert">
                    <h6 className="alert-heading fw-bold mb-2">📋 Payment Terms & Platform Agreement</h6>
                    <p className="mb-0 small">Please review the payment terms before proceeding.</p>
                  </div>
                  <div className="card border-warning mb-3">
                    <div className="card-header bg-warning bg-opacity-10">
                      <strong>Platform Agreement {invoiceData ? `: ${invoiceData.platform_fee_sats} sats` : ''}</strong>
                    </div>
                    <div className="card-body">
                      <p className="card-text small mb-2">A platform service fee is required to confirm your consultation booking.</p>
                      <ul className="small mb-0">
                        <li><strong>Amount:</strong> {invoiceData ? `${invoiceData.platform_fee_sats.toLocaleString()} sats` : 'Fixed service fee'}</li>
                        <li><strong>Purpose:</strong> Covers platform maintenance and booking coordination</li>
                        <li><strong>Policy:</strong> This fee is non-refundable once the booking is confirmed</li>
                        <li><strong>Terms:</strong> Ensure you are available at the scheduled time; no-shows will not be credited</li>
                      </ul>
                    </div>
                  </div>
                  <div className="form-check mb-3 p-3 bg-light rounded d-flex align-items-start">
                    <input
                      className="form-check-input mt-1"
                      type="checkbox"
                      id="agreeToTerms"
                      style={{ marginLeft: '6px' }}
                      checked={agreeToTerms}
                      onChange={(e) => setAgreeToTerms(e.target.checked)}
                    />
                    <label className="form-check-label ms-2" htmlFor="agreeToTerms">
                      <h6 className="mb-1">I agree to the payment terms and platform agreement</h6>
                      <div className="small text-muted">
                        I understand that {invoiceData?.total_amount_sats} sats will be charged as a non-refundable platform fee to secure my consultation.
                      </div>
                    </label>
                  </div>
                  <div className="d-grid gap-2">
                    <button className="btn btn-primary btn-lg" onClick={handleProceedToPayment} disabled={!agreeToTerms}>
                      {agreeToTerms ? <>✓ I Agree - Proceed to Payment</> : <>Please Accept Terms to Continue</>}
                    </button>
                    <button className="btn btn-outline-secondary" onClick={() => { setInvoiceData(null); setStep('payment-choice'); }}>
                      Back to Options
                    </button>
                  </div>
                </div>
              )}

              {/* Loading State — unchanged */}
              {step === 'loading' && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary mb-3" role="status">
                    <span className="visually-hidden">Loading...</span>
                  </div>
                  <p className="text-muted">{isOnchain ? 'Generating Bitcoin address...' : 'Generating Lightning invoice...'}</p>
                </div>
              )}

              {/* QR Code Display — reordered split: platform fee first (refundable),
                  attorney last (direct to lawyer, irreversible = point of no return). */}
              {step === 'qr-display' && splitSession && (
                <div>
                  <div className="d-flex justify-content-between align-items-center mb-3">
                    <h6 className="mb-0 fw-semibold">Complete Payment</h6>
                    <span className="text-muted small">
                      Expires in {Math.floor(Math.max(0, splitExpiresIn) / 60)}:
                      {String(Math.max(0, splitExpiresIn) % 60).padStart(2, '0')}
                    </span>
                  </div>

                  {/* Step 1 — Platform fee (custodial, refundable), paid FIRST */}
                  <div className={`card mb-3 ${platformPaid ? 'border-success' : ''}`}>
                    <div className="card-body">
                      <div className="d-flex justify-content-between align-items-start mb-0">
                        <div>
                          <h6 className="mb-0">Step 1 — Pay Platform Fee</h6>
                          <small className="text-muted">
                            {splitSession.platform_fee_sats.toLocaleString()} sats → MIL - Online (refundable until you pay the attorney)
                          </small>
                        </div>
                        <span className={`badge ${platformPaid ? 'bg-success' : 'bg-secondary'}`}>
                          {platformPaid ? 'Confirmed ✓' : 'Waiting...'}
                        </span>
                      </div>

                      {/* Expanded only while on the platform step; collapses once paid */}
                      {splitStep === 'platform' && (
                        <>
                          <div
                            className="d-flex justify-content-center mt-2 mb-2 p-2 bg-light rounded"
                            dangerouslySetInnerHTML={{ __html: splitSession.platform_qr }}
                          />
                          <div className="input-group input-group-sm">
                            <input
                              type="text"
                              className="form-control font-monospace"
                              value={splitSession.platform_invoice}
                              readOnly
                              style={{ fontSize: '0.7rem' }}
                            />
                            <button
                              className="btn btn-outline-secondary"
                              type="button"
                              onClick={() => navigator.clipboard.writeText(splitSession.platform_invoice)}
                            >
                              Copy
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Platform-step controls: waiting indicator + cancel/refund */}
                  {splitStep === 'platform' && (
                    <>
                      <div className="alert alert-info small d-flex align-items-center gap-2" role="alert">
                        <span className="spinner-border spinner-border-sm text-primary flex-shrink-0" role="status" aria-hidden="true" />
                        <span>{pollStatus}</span>
                      </div>
                      <p className="small text-muted text-center mb-2">
                        Next you'll pay the attorney directly. You can back out for a full
                        platform-fee refund any time before you pay the attorney.
                      </p>
                      <div className="d-grid">
                        <button
                          className="btn btn-outline-secondary btn-sm"
                          type="button"
                          disabled={cancelling}
                          onClick={cancelBooking}
                        >
                          {cancelling ? 'Cancelling…' : 'Cancel booking'}
                        </button>
                      </div>
                    </>
                  )}

                  {/* Step 2 — Attorney invoice (direct to lawyer), shown once the fee is paid */}
                  {splitStep === 'attorney' && (
                    <>
                      <div className={`card mb-3 ${attorneyPaid ? 'border-success' : ''}`}>
                        <div className="card-body">
                          <div className="d-flex justify-content-between align-items-start mb-2">
                            <div>
                              <h6 className="mb-0">Step 2 — Pay Attorney</h6>
                              <small className="text-muted">
                                {splitSession.attorney_fee_sats.toLocaleString()} sats → directly to lawyer's wallet
                              </small>
                            </div>
                            {splitSession.attorney_verify
                              ? <span className={`badge ${attorneyPaid ? 'bg-success' : 'bg-secondary'}`}>
                                  {attorneyPaid ? 'Confirmed ✓' : 'Waiting...'}
                                </span>
                              : <span className="badge bg-secondary">Pay in your wallet</span>}
                          </div>
                          <div
                            className="d-flex justify-content-center mb-2 p-2 bg-light rounded"
                            dangerouslySetInnerHTML={{ __html: splitSession.attorney_qr }}
                          />
                          <div className="input-group input-group-sm">
                            <input
                              type="text"
                              className="form-control font-monospace"
                              value={splitSession.attorney_invoice}
                              readOnly
                              style={{ fontSize: '0.7rem' }}
                            />
                            <button
                              className="btn btn-outline-secondary"
                              type="button"
                              onClick={() => navigator.clipboard.writeText(splitSession.attorney_invoice)}
                            >
                              Copy
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="alert alert-warning small mb-2" role="alert">
                        <strong>Final step.</strong> Paying the attorney sends funds
                        directly to the lawyer and <strong>cannot be reversed</strong>. Your
                        booking is confirmed once this is paid.
                      </div>

                      {splitSession.attorney_verify ? (
                        <div className="alert alert-info small d-flex align-items-center gap-2" role="alert">
                          <span className="spinner-border spinner-border-sm text-primary flex-shrink-0" role="status" aria-hidden="true" />
                          <span>{pollStatus}</span>
                        </div>
                      ) : (
                        <div className="d-grid gap-2">
                          <button
                            className="btn btn-primary"
                            type="button"
                            disabled={acking}
                            onClick={ackAttorneyPaid}
                          >
                            {acking ? 'Confirming…' : "I've Paid the Attorney — Finish"}
                          </button>
                          <small className="text-muted text-center">
                            Only click after your wallet confirms the payment to the attorney.
                          </small>
                        </div>
                      )}

                      {/* Back-out path: fee already paid, attorney not yet paid → refund the fee. */}
                      {!attorneyPaid && (
                        <div className="d-grid mt-2 pt-2 border-top">
                          <button
                            className="btn btn-outline-danger btn-sm"
                            type="button"
                            disabled={cancelling}
                            onClick={cancelBooking}
                          >
                            {cancelling ? 'Cancelling…' : 'Changed my mind — cancel & refund platform fee'}
                          </button>
                          <small className="text-muted text-center mt-1">
                            Only the platform fee is refundable, and only before you pay the attorney.
                          </small>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {/* REMOVED: 'verification' step block */}
              {/* REMOVED: 'blocked' step block */}

              {/* On-chain Bitcoin Address */}
              {step === 'onchain-address' && onchainData && (
                <div className="text-center">
                  <h6 className="mb-3 fw-semibold">Send Bitcoin to This Address</h6>
                  <div
                    className="d-flex justify-content-center mb-3 p-3 bg-light rounded"
                    dangerouslySetInnerHTML={{ __html: onchainData.qr_svg }}
                  />
                  <div className="mb-3">
                    <label className="form-label small text-muted">Bitcoin Address:</label>
                    <div className="input-group">
                      <input
                        type="text"
                        className="form-control form-control-sm font-monospace"
                        value={onchainData.address}
                        readOnly
                        style={{ fontSize: '0.75rem' }}
                      />
                      <button
                        className="btn btn-outline-secondary btn-sm"
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(onchainData.address);
                          setCopiedAddress(true);
                          setTimeout(() => setCopiedAddress(false), 2000);
                        }}
                      >
                        {copiedAddress ? '✓ Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                  <div className="alert alert-info small d-flex align-items-center gap-2" role="alert">
                    <span className="spinner-border spinner-border-sm text-primary flex-shrink-0" role="status" aria-hidden="true" />
                    <span>{onchainPollStatus}</span>
                  </div>
                  <p className="small text-muted">
                    Send Bitcoin to the address above — this screen confirms automatically once your transaction is detected.
                  </p>
                  <p className="small text-warning mb-0">⏰ Address expires in 24 hours</p>
                </div>
              )}

              {/* Success — unchanged */}
              {step === 'success' && (
                <div className="text-center py-4">
                  <div className="mb-3">
                    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="currentColor" className="bi bi-check-circle-fill text-success" viewBox="0 0 16 16">
                      <path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0zm-3.97-3.03a.75.75 0 0 0-1.08.022L7.477 9.417 5.384 7.323a.75.75 0 0 0-1.06 1.06L6.97 11.03a.75.75 0 0 0 1.079-.02l3.992-4.99a.75.75 0 0 0-.01-1.05z"/>
                    </svg>
                  </div>
                  <h5 className="text-success mb-3 fw-bold">
                    {isProBono ? '🎁 Pro Bono Booking Confirmed!' : '✓ Payment Verified!'}
                  </h5> 
                  <div className="alert alert-success small mt-3 mb-3" role="alert">
                    <div className="mb-1"><strong>{successMessage}</strong></div>
                    <div className="text-start">
                      {isProBono ? (
                        <>
                          <small className="d-block">• Monthly pro bono code used</small>
                          <small className="d-block">• Next booking available next month</small>
                          <small className="d-block">• Consultation scheduled</small>
                        </>
                      ) : (
                        <small className="d-block">• Payment forwarded to lawyer</small>
                      )}
                    </div>
                  </div>
                  <p className="small text-muted">Redirecting in a moment...</p>
                </div>
              )}

              {/* Refunded State — cancelled before the attorney leg; platform fee returned */}
              {step === 'refunded' && (
                <div className="text-center py-4">
                  <div className="mb-3">
                    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="currentColor" className="bi bi-arrow-counterclockwise text-primary" viewBox="0 0 16 16">
                      <path d="M8 3a5 5 0 1 0 4.546 2.914.5.5 0 0 1 .908-.417A6 6 0 1 1 8 2v1z"/>
                      <path d="M8 4.466V.534a.25.25 0 0 0-.41-.192L5.23 2.308a.25.25 0 0 0 0 .384l2.36 1.966A.25.25 0 0 0 8 4.466z"/>
                    </svg>
                  </div>
                  <h5 className="text-primary mb-2 fw-bold">Booking cancelled</h5>
                  {(refundQr || refundUrl) ? (
                    <>
                      <p className="text-muted small mb-3">
                        Your platform fee is being refunded. Scan the code with any Lightning
                        wallet to claim it.
                      </p>
                      {refundQr && (
                        <div
                          className="d-flex justify-content-center mb-2 p-2 bg-light rounded"
                          dangerouslySetInnerHTML={{ __html: refundQr }}
                        />
                      )}
                      {refundLnurl && (
                        <div className="input-group input-group-sm mb-2">
                          <input
                            type="text"
                            className="form-control font-monospace"
                            value={refundLnurl}
                            readOnly
                            style={{ fontSize: '0.72rem' }}
                          />
                          <button
                            className="btn btn-outline-secondary"
                            type="button"
                            onClick={() => refundLnurl && navigator.clipboard.writeText(refundLnurl)}
                          >
                            Copy
                          </button>
                        </div>
                      )}
                      {refundUrl && (
                        <a className="btn btn-outline-primary btn-sm" href={refundUrl} target="_blank" rel="noopener noreferrer">
                          Or open the claim page
                        </a>
                      )}
                    </>
                  ) : platformPaid ? (
                    <div className="alert alert-info small mb-0" role="alert">
                      Your platform fee refund is being prepared. A claim link will appear
                      here shortly — you can safely close this and it will still process.
                    </div>
                  ) : (
                    <div className="alert alert-success small mb-0" role="alert">
                      No charge was made — you cancelled before paying anything.
                    </div>
                  )}
                  <div className="d-grid gap-2 mt-3">
                    <button className="btn btn-outline-secondary btn-sm" onClick={handleClose}>
                      Close
                    </button>
                  </div>
                </div>
              )}

              {/* Error State — unchanged */}
              {step === 'error' && (
                <div className="text-center py-4">
                  <div className="mb-3">
                    <svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" fill="currentColor" className="bi bi-exclamation-circle-fill text-danger" viewBox="0 0 16 16">
                      <path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0zM8 4a.905.905 0 0 0-.9.995l.35 3.507a.552.552 0 0 0 1.1 0l.35-3.507A.905.905 0 0 0 8 4zm.002 6a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>
                    </svg>
                  </div>
                  <h5 className="text-danger mb-2">Error</h5>
                  <p className="text-muted" style={{ whiteSpace: 'pre-line' }}>{errorMessage}</p>
                  <div className="d-grid gap-2 mt-3">
                    <button
                      className="btn btn-primary"
                      onClick={() => { if (isProBono) { setStep('probono-entry'); } else if (isOnchain) { generateOnchainPayment(); } else { fetchSplitPayment(); } }}
                    >
                      Try Again
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          25% { transform: translateX(-10px); }
          50% { transform: translateX(10px); }
          75% { transform: translateX(-10px); }
        }
      `}</style>
    </>
  );
}