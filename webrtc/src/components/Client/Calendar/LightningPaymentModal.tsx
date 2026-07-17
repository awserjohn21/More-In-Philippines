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

// --- Pending-invoice persistence ---
// A reload/network blip while a Lightning QR is on screen must not orphan the invoice —
// the client could pay it without the UI ever noticing. We persist just enough to
// rehydrate and resume polling; the invoice itself isn't re-generated, only re-watched.
const PENDING_INVOICE_KEY_PREFIX = "autodrafter.pendingInvoice.";

export interface PendingInvoice {
  lawyerId: string;
  invoice: InvoiceResponse;
  selectedDateISO: string | null;
  timeSlotDisplay: string;
  slotStartISO: string | null;
  slotEndISO: string | null;
}

function pendingInvoiceKey(lawyerId: string): string {
  return `${PENDING_INVOICE_KEY_PREFIX}${lawyerId}`;
}

export function readPendingInvoice(lawyerId: string): PendingInvoice | null {
  try {
    const raw = localStorage.getItem(pendingInvoiceKey(lawyerId));
    if (!raw) return null;
    return JSON.parse(raw) as PendingInvoice;
  } catch {
    return null;
  }
}

function persistPendingInvoice(record: PendingInvoice): void {
  try {
    localStorage.setItem(pendingInvoiceKey(record.lawyerId), JSON.stringify(record));
  } catch {
    // localStorage unavailable — non-fatal, resume-on-reload just won't work this session.
  }
}

function clearPendingInvoice(lawyerId: string): void {
  try {
    localStorage.removeItem(pendingInvoiceKey(lawyerId));
  } catch {
    // ignore
  }
}

// REMOVED: VerifyResponse — no longer needed, BTCPay confirms automatically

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
  | 'btcpay-method' //new step: separates BTCPay choices (Lightning, On Chain) from Probono
  | 'terms'
  | 'qr-display'        // now auto-polls /check-payment every 3s
  | 'probono-entry'
  | 'onchain-address'   // polls /check-onchain-payment every 15s, books slot on paid
  | 'success'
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
}: LightningPaymentModalProps) {
  const [step, setStep] = useState<PaymentStep>('payment-choice');
  const [invoiceData, setInvoiceData] = useState<InvoiceResponse | null>(null);
  // When a persisted invoice is rehydrated after a reload, its own display fields
  // (recorded at generation time) take precedence over the live props, since the
  // parent's selection state doesn't survive a reload.
  const [resumed, setResumed] = useState<PendingInvoice | null>(null);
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

  // Resume an in-flight Lightning invoice after a reload/network blip: if a persisted
  // invoice for this lawyer exists, rehydrate it and jump straight to polling instead of
  // generating a new (and now duplicate) invoice.
  useEffect(() => {
    if (!isOpen || !lawyerId) return;
    const pending = readPendingInvoice(lawyerId);
    if (pending) {
      setResumed(pending);
      setInvoiceData(pending.invoice);
      setStep('qr-display');
    }
  }, [isOpen, lawyerId]);

  // REMOVED: isBlocked auto-close timer effect
  // REMOVED: closeTimer cleanup effect

  // NEW: auto-poll BTCPay when QR code is displayed — replaces manual preimage verification
  useEffect(() => {
    if (step !== 'qr-display' || !invoiceData) return;

    stopPolling();

    const poll = async () => {
      try {
        const res = await fetch(
          `${PAYWALL_SERVER_URL}/check-payment?invoice_id=${invoiceData.id}`
        );
        const data = await res.json();

        if (data.expired) {
          stopPolling();
          clearPendingInvoice(lawyerId);
          setErrorMessage("Invoice expired. Please generate a new one.");
          setStep('error');
          return;
        }

        if (data.paid === true) {
          stopPolling();
          setPollStatus("Payment confirmed! Booking your slot...");

          try {
            await bookSlot();
          } catch (e) {
            // Payment went through even if booking call errored — don't block success
            console.error("Slot booking error:", e);
          }
          clearPendingInvoice(lawyerId);

          setSuccessMessage(
            data.forwarded
              ? "Payment confirmed and forwarded to lawyer!"
              : "Payment received! Forwarding to lawyer..."
          );
          setStep('success');

          if (onPaymentSuccess) {
            try { await onPaymentSuccess(); } catch (err) { console.error(err); }
          }

          setTimeout(() => handleClose(), 10000);
          return;
        }

        // Still waiting — show countdown if server includes it
        if (data.remaining_seconds !== undefined) {
          const mins = Math.floor(data.remaining_seconds / 60);
          const secs = data.remaining_seconds % 60;
          setPollStatus(
            `Waiting for payment... (${mins}:${String(secs).padStart(2, '0')} remaining)`
          );
        }
      } catch (err) {
        console.error("Poll error:", err);
        // don't stop on transient network error — just retry next tick
      }
    };

    poll(); // immediate first check
    pollRef.current = setInterval(poll, 3000);

    return () => stopPolling();
  }, [step, invoiceData]);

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

  // Fetch invoice (unchanged)
  const fetchInvoice = async () => {
    setStep('loading');
    setErrorMessage("");
    
    try {
      const response = await fetch(
        `${PAYWALL_SERVER_URL}/generate-invoice?lawyer_id=${lawyerId}`
      );
      
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || `Failed to generate invoice: ${response.statusText}`);
      }
      
      const data: InvoiceResponse = await response.json();
      setInvoiceData(data);
      setPollStatus("Waiting for payment...");
      setStep('qr-display');

      persistPendingInvoice({
        lawyerId,
        invoice: data,
        selectedDateISO: selectedDate ? selectedDate.toISOString() : null,
        timeSlotDisplay,
        slotStartISO: slotStartTime ? slotStartTime.toISOString() : null,
        slotEndISO: slotEndTime ? slotEndTime.toISOString() : null,
      });
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to generate invoice'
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

  // Book the time slot in the database.
  const bookSlot = async () => {
    // A resumed invoice (after a reload) carries its own slot times, since the parent's
    // selection state doesn't survive a reload — prefer those over the live props.
    const startTime = resumed?.slotStartISO ? new Date(resumed.slotStartISO) : slotStartTime;
    const endTime = resumed?.slotEndISO ? new Date(resumed.slotEndISO) : slotEndTime;
    if (!startTime || !endTime) {
      console.error('Missing slot start or end time');
      return;
    }
    // UTC end-to-end: send proper UTC ISO strings (backend columns are now `timestamptz`).
    await api.post('/db_api/add_booked_slot', {
      start_time: startTime.toISOString(),
      end_time: endTime.toISOString(),
      lawyer_id: parseInt(lawyerId),
    });
    console.log('Slot booked successfully');
  };

  const handleClose = () => {
    stopPolling();
    stopOnchainPolling();
    setStep('payment-choice');
    setInvoiceData(null);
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
    onClose();
    window.location.reload();
  };

  const handleProceedToPayment = () => {
    if (!agreeToTerms) return;
    if (isOnchain) { generateOnchainPayment(); } else { fetchInvoice(); }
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
        style={{ display: 'flex', 
          flexDirection: 'row', 
          flexWrap: 'wrap', 
          justifyContent: 'center', 
          alignItems: 'center',
          paddingTop: '5rem',
          paddingBottom: '1rem',
          overflowY: 'auto',}}
      >
        <div className="modal-dialog modal-dialog-centered modal-lg" 
        role="document"
        style={{
          width: '100%',
          maxWidth: '900px',
          maxHeight: 'calc(100vh - 5rem)',
        }}>
          <div className="modal-content"
          style={{
            maxHeight: '100%',
            overflowY: 'auto',
          }}>
            {/* Modal Header */}
            <div className="modal-header border-bottom">
              <h5 className="modal-title fw-bold">
                {step === 'payment-choice'
                ? 'Booking Payment'
                : step==='btcpay-method'
                ? 'Booking Payment - BTC Pay'
                : isProBono ? '🎁 Pro Bono Booking' 
                : isOnchain ? '₿ On-chain Bitcoin Payment' 
                : '⚡ Lightning Network Payment'}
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
                        {(resumed?.selectedDateISO ? new Date(resumed.selectedDateISO) : selectedDate)?.toLocaleDateString('en-US', {
                          weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
                        })}
                      </small>
                      <small className="d-block text-muted">Time: {resumed?.timeSlotDisplay ?? timeSlotDisplay}</small>
                    </div>
                  </div>
                </div>
              </div>
            
              {/* Payment Choice Screen — refactored*/}
              {step === 'payment-choice' && (
                <div>
                  <h6 className="text-center mb-4 fw-semibold">Choose Booking Method</h6>
                  <div className="row g-3 justify-content-center">
                    <div className="col-12 col-lg-5">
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


                    <div className="col-12 col-lg-5">
                      <div
                        className="card h-100"
                        style={{ cursor: 'pointer', border: '2px solid #f7931a' }}
                        onClick={() => { setStep('btcpay-method'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3" style={{ fontSize: '3rem', lineHeight: 1 }}>₿</div>
                          <h5 className="card-title">₿ BTCPay Server</h5>
                          <p className="card-text text-muted small mb-3">Pay using Bitcoin through BTCPay Server</p>
                          <ul className="list-unstyled text-start small">
                            <li className="mb-1">✓ Non-custodial payments</li>
                            <li className="mb-1">✓ Self-hosted, no middleman</li>
                            <li className="mb-1">✓ No Processing Fees</li>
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

              {/* Additional step: Choice of Lightning Payment or On-Chain will be shown here*/}
              {step === 'btcpay-method' && (
                <div>
                  <h6 className="text-center mb-4 fw-semibold">Choose Booking Method</h6>
                  <div className="row g-3 justify-content-center">
                    <div className="col-12 col-lg-5">
                      <div 
                        className="card h-100 border-primary cursor-pointer py-3"
                        style={{ cursor: 'pointer' }}
                        onClick={() => { setIsProBono(false); setStep('terms'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3">
                            <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" fill="currentColor" className="text-warning" viewBox="0 0 16 16">
                              <path d="M11.251.068a.5.5 0 0 1 .227.58L9.677 6.5H13a.5.5 0 0 1 .364.843l-8 8.5a.5.5 0 0 1-.842-.49L6.323 9.5H3a.5.5 0 0 1-.364-.843l8-8.5a.5.5 0 0 1 .615-.09z"/>
                            </svg>
                          </div>
                          <h5 className="card-title">⚡ Off-Chain</h5>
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

                    <div className="col-12 col-lg-5">
                      <div
                        className="card h-100 py-3"
                        style={{ cursor: 'pointer', border: '2px solid #f7931a' }}
                        onClick={() => { setIsProBono(false); setIsOnchain(true); setStep('terms'); }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3" style={{ fontSize: '3rem', lineHeight: 1 }}>₿</div>
                          <h5 className="card-title">₿ On-Chain</h5>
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
                  <div className="d-grid g-2 mt-3 mx-auto w-75">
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
                    <button className="btn btn-outline-secondary" onClick={() => { setInvoiceData(null); setStep('btcpay-method'); }}>
                      Choose a different method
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

              {/* QR Code Display — CHANGED: replaced "I've Paid" button with auto-poll indicator */}
              {step === 'qr-display' && invoiceData && (
                <div className="text-center">
                  <h6 className="mb-3 fw-semibold">Scan QR Code to Pay</h6>
                  <div 
                    className="d-flex justify-content-center mb-3 p-3 bg-light rounded"
                    dangerouslySetInnerHTML={{ __html: invoiceData.qr_svg }}
                  />
                  <div className="mb-3">
                    <label className="form-label small text-muted">Lightning Invoice:</label>
                    <div className="input-group">
                      <input
                        type="text"
                        className="form-control form-control-sm font-monospace"
                        value={invoiceData.invoice}
                        readOnly
                        style={{ fontSize: '0.7rem' }}
                      />
                      <button
                        className="btn btn-outline-secondary btn-sm"
                        type="button"
                        onClick={() => navigator.clipboard.writeText(invoiceData.invoice)}
                      >
                        Copy
                      </button>
                    </div>
                  </div>

                  {/* CHANGED: replaced preimage warning + "I've Paid" button with polling status */}
                  <div className="alert alert-info small d-flex align-items-center gap-2" role="alert">
                    <span className="spinner-border spinner-border-sm text-primary flex-shrink-0" role="status" aria-hidden="true" />
                    <span>{pollStatus}</span>
                  </div>
                  <p className="small text-muted">
                    Pay the invoice above — this screen confirms automatically once paid.<br />
                    No preimage needed.
                  </p>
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
                      onClick={() => { if (isProBono) { setStep('probono-entry'); } else if (isOnchain) { generateOnchainPayment(); } else { fetchInvoice(); } }}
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