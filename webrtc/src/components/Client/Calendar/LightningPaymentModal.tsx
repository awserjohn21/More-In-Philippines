import { useState, useEffect } from "react";
import { API_URL, PAYWALL_SERVER_URL } from "../../../config/api";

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

interface VerifyResponse {
  verified: boolean;
  blocked?: boolean;
  message: string;
  remaining_seconds?: number;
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

type PaymentStep = 
  | 'loading' 
  | 'payment-choice'  // Choose between payment or pro bono
  | 'terms' 
  | 'qr-display' 
  | 'verification' 
  | 'probono-entry'  // Enter pro bono code
  | 'success' 
  | 'error' 
  | 'blocked';

/** Modal for booking a slot: Lightning invoice (QR/verify) or Pro Bono code; fetches user, invoice, validates and books. */
export default function LightningPaymentModal({
  isOpen,
  onClose,
  lawyerId,
  selectedDate,
  selectedTimeSlot,
  timeSlotDisplay,
  slotStartTime,
  slotEndTime,
  onPaymentSuccess, 
}: LightningPaymentModalProps) {
  const [step, setStep] = useState<PaymentStep>('payment-choice');
  const [invoiceData, setInvoiceData] = useState<InvoiceResponse | null>(null);
  const [preimage, setPreimage] = useState("");
  const [proBonoCode, setProBonoCode] = useState("");
  const [validatedCodeId, setValidatedCodeId] = useState<number | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isBlocked, setIsBlocked] = useState(false);
  const [closeTimer, setCloseTimer] = useState<NodeJS.Timeout | null>(null);
  const [agreeToTerms, setAgreeToTerms] = useState(false);
  const [isProBono, setIsProBono] = useState(false);
  const [userId, setUserId] = useState<number | null>(null);

  /** Fetches current user id when modal opens. */
  useEffect(() => {
  const fetchUser = async () => {
    try {
      const response = await fetch(`${API_URL}/db_api/user`, { 
        credentials: 'include' 
      });
      const data = await response.json();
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

  // Auto-close effect when blocked
  useEffect(() => {
    if (isBlocked) {
      const timer = setTimeout(() => {
        handleClose();
      }, 10000);
      
      setCloseTimer(timer);
      
      return () => {
        if (timer) clearTimeout(timer);
      };
    }
  }, [isBlocked]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
      }
    };
  }, [closeTimer]);

  // Fetch invoice when modal opens
  /** Requests Lightning invoice from API and sets invoice data for QR step. */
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
      setStep('qr-display');
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to generate invoice'
      );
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
        // Show detailed error with restrictions info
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
        try {
          await onPaymentSuccess();
        } catch (err) {
          console.error('Error in onPaymentSuccess callback:', err);
        }
      }
      
      setTimeout(() => handleClose(), 10000);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to book slot');
      setStep('error');
    }
  };

  // Validate pro bono code
  const validateProBonoCode = async () => {
    if (verifying) return;
    const trimmedCode = proBonoCode.trim();
    
    // Validate format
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
        body: JSON.stringify({
          code: trimmedCode,
          lawyer_id: parseInt(lawyerId),
        }),
      });
      
      const result: ValidateProBonoResponse = await response.json();
      
      if (result.valid && result.code_id) {
        // Valid code - proceed to book
        setValidatedCodeId(result.code_id);
        await bookSlotWithProBono(result.code_id);
      } else {
        setErrorMessage(result.message);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to validate code'
      );
    } finally {
      setVerifying(false);
    }
  };

  // Book slot using pro bono code
  const bookSlotWithProBono = async (codeId: number) => {
    try {
      // First, book the slot
      await bookSlot();
      
      // Then mark the code as used
      await fetch(`${PAYWALL_SERVER_URL}/use-probono-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code_id: codeId,
          user_id: userId, // You can pass actual user ID if available
        }),
      });
      
      setSuccessMessage("Pro bono booking confirmed! Your consultation is scheduled.");
      setStep('success');
      
      // Call success callback
      if (onPaymentSuccess) {
        try {
          await onPaymentSuccess();
        } catch (err) {
          console.error('Error in onPaymentSuccess callback:', err);
        }
      }
      
      // Close modal after 10 seconds
      setTimeout(() => {
        handleClose();
      }, 10000);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to book slot'
      );
      setStep('error');
    }
  };

  // Verify payment with preimage
  /** Verifies payment with preimage via API; on success calls onPaymentSuccess and advances step. */
  const verifyPayment = async () => {
    if (!invoiceData) return;
    
    const trimmedPreimage = preimage.trim();
    
    // Validate preimage format
    if (trimmedPreimage.length !== 64) {
      setErrorMessage("Preimage must be exactly 64 characters");
      return;
    }
    
    if (!trimmedPreimage.match(/^[0-9a-fA-F]+$/)) {
      setErrorMessage("Preimage must contain only hexadecimal characters");
      return;
    }
    
    setVerifying(true);
    setErrorMessage("");
    
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/verify-payment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          invoice_id: invoiceData.id,
          preimage: trimmedPreimage,
        }),
      });
      
      const result: VerifyResponse = await response.json();
      
      // Check if blocked
      if (
        response.status === 403 || 
        result.blocked === true || 
        result.message.toLowerCase().includes('blocked')
      ) {
        setIsBlocked(true);
        setStep('blocked');
        setErrorMessage(`🚫 ${result.message}\n\nClosing in 10 seconds...`);
        return;
      }
      
      if (response.status === 429) {
        setErrorMessage("Too many requests. Please wait a few seconds before retrying.");
        return;
      }
      
      if (result.verified) {
        setSuccessMessage(result.message);
        
        // Book the slot in the database
        await bookSlot();
        
        setStep('success');

        // Call the parent callback if provided
        if (onPaymentSuccess) {
          try {
            await onPaymentSuccess();
          } catch (err) {
            console.error('Error in onPaymentSuccess callback:', err);
          }
        }
        
        // Close modal after 10 seconds on success
        setTimeout(() => {
          handleClose();
        }, 10000);
      } else {
        setErrorMessage(result.message);
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Failed to verify payment'
      );
    } finally {
      setVerifying(false);
    }
  };

  // Book the time slot in the database
  /** Books the slot via API (add_booked_slot); on success calls onPaymentSuccess and sets success step. */
  const bookSlot = async () => {
    if (!slotStartTime || !slotEndTime) {
      console.error('Missing slot start or end time');
      return;
    }

    try {
      const formatForNaiveDateTime = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        const seconds = String(date.getSeconds()).padStart(2, '0');
        return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
      };

      const response = await fetch(`${API_URL}/add_booked_slot`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          start_time: formatForNaiveDateTime(slotStartTime),
          end_time: formatForNaiveDateTime(slotEndTime),
          lawyer_id: parseInt(lawyerId),
        }),
      });

      if (!response.ok) {
        throw new Error(`Failed to book slot: ${response.statusText}`);
      }

      console.log('Slot booked successfully');
    } catch (error) {
      console.error('Error booking slot:', error);
      throw error;
    }
  };

  /** Clears close timer and calls onClose. */
  const handleClose = () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      setCloseTimer(null);
    }
    
    // Reset all state
    setStep('loading');
    setInvoiceData(null);
    setPreimage("");
    setProBonoCode("");
    setValidatedCodeId(null);
    setErrorMessage("");
    setSuccessMessage("");
    setVerifying(false);
    setIsBlocked(false);
    setAgreeToTerms(false);
    setIsProBono(false);
    onClose();

    window.location.reload();
  };

  const handleProceedToPayment = () => {
    if (agreeToTerms) {
      fetchInvoice();
    }
  };

  const handleProceedToVerification = () => {
    setStep('verification');
    setErrorMessage("");
  };

  if (!isOpen) return null;

  return (
    <>
      {/* Bootstrap Modal Backdrop */}
      <div 
        className="modal-backdrop fade show" 
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
        onClick={!isBlocked ? handleClose : undefined}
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
                {isProBono ? '🎁 Pro Bono Booking' : '⚡ Lightning Network Payment'}
              </h5>
              <button
                type="button"
                className="btn-close"
                onClick={handleClose}
                aria-label="Close"
                disabled={isBlocked}
              />
            </div>
            
            {/* Modal Body */}
            <div className="modal-body">
              {/* Appointment Details */}
              <div className="alert alert-info mb-3" role="alert">
                <div className="d-flex align-items-start">
                  <svg 
                    xmlns="http://www.w3.org/2000/svg" 
                    width="20" 
                    height="20" 
                    fill="currentColor" 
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
                          weekday: 'long',
                          year: 'numeric',
                          month: 'long',
                          day: 'numeric',
                        })}
                      </small>
                      <small className="d-block text-muted">
                        Time: {timeSlotDisplay}
                      </small>
                    </div>
                  </div>
                </div>
              </div>
            
              {/* Payment Choice Screen */}
              {step === 'payment-choice' && (
                <div>
                  <h6 className="text-center mb-4 fw-semibold">Choose Booking Method</h6>
                  
                  <div className="row g-3">
                    {/* Lightning Payment Option */}
                    <div className="col-12">
                      <div 
                        className="card h-100 border-primary cursor-pointer"
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          setIsProBono(false);
                          setStep('terms');
                        }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3">
                            <svg 
                              xmlns="http://www.w3.org/2000/svg" 
                              width="48" 
                              height="48" 
                              fill="currentColor" 
                              className="text-warning" 
                              viewBox="0 0 16 16"
                            >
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
                            <li className="mb-1">✓ Instant booking confirmation</li>
                            <li className="mb-1">✓ Secure Bitcoin payment</li>
                          </ul>
                        </div>
                      </div>
                    </div>

                    {/* Pro Bono Option */}
                    <div className="col-12">
                      <div 
                        className="card h-100 border-success cursor-pointer"
                        style={{ cursor: 'pointer' }}
                        onClick={() => {
                          if (!userId) return;
                          setIsProBono(true);
                          setStep('probono-entry');
                        }}
                      >
                        <div className="card-body text-center p-4">
                          <div className="mb-3">
                            <svg 
                              xmlns="http://www.w3.org/2000/svg" 
                              width="48" 
                              height="48" 
                              fill="currentColor" 
                              className="text-success" 
                              viewBox="0 0 16 16"
                            >
                              <path d="m8 2.748-.717-.737C5.6.281 2.514.878 1.4 3.053c-.523 1.023-.641 2.5.314 4.385.92 1.815 2.834 3.989 6.286 6.357 3.452-2.368 5.365-4.542 6.286-6.357.955-1.886.838-3.362.314-4.385C13.486.878 10.4.28 8.717 2.01L8 2.748zM8 15C-7.333 4.868 3.279-3.04 7.824 1.143c.06.055.119.112.176.171a3.12 3.12 0 0 1 .176-.17C12.72-3.042 23.333 4.867 8 15z"/>
                            </svg>
                          </div>
                          <h5 className="card-title">🎁 Pro Bono Code</h5>
                          <p className="card-text text-muted small mb-3">
                            Book free consultation with a pro bono code
                          </p>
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
                  </div>

                  <div className="text-center mt-3">
                    <button
                      className="btn btn-outline-secondary"
                      onClick={handleClose}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Pro Bono Code Entry */}
              {step === 'probono-entry' && (
                <div>
                  <h6 className="mb-3 fw-semibold text-center">
                    Enter Pro Bono Code
                  </h6>
                  
                  <div className="alert alert-success" role="alert">
                    <h6 className="alert-heading">🎁 Pro Bono Consultation</h6>
                    <p className="small mb-0">
                      Enter the 64-character code provided by your lawyer to book a free consultation.
                    </p>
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
                      onChange={(e) => {
                        setProBonoCode(e.target.value);
                        setErrorMessage("");
                      }}
                      maxLength={64}
                      disabled={verifying}
                      style={{ fontSize: '0.85rem' }}
                    />
                    <div className="form-text">
                      Must be exactly 64 hexadecimal characters (0-9, a-f)
                    </div>
                  </div>

                  {errorMessage && (
                    <div className="alert alert-danger small" role="alert">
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
                        <>
                          <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                          Validating...
                        </>
                      ) : (
                        'Validate & Book Appointment'
                      )}
                    </button>
                    <button
                      className="btn btn-outline-secondary"
                      onClick={() => setStep('payment-choice')}
                      disabled={verifying}
                    >
                      Back to Options
                    </button>
                  </div>
                </div>
              )}


              {/* Payment Breakdown - Show when invoice is loaded and not pro bono */}
              {invoiceData && !isProBono && (step === 'qr-display' || step === 'verification') && (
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

              {/* Terms & Platform Agreement */}
              {step === 'terms' && (
                <div>
                  <div className="alert alert-primary" role="alert">
                    <h6 className="alert-heading fw-bold mb-2">
                      📋 Payment Terms & Platform Agreement
                    </h6>
                    <p className="mb-0 small">
                      Please review the payment terms before proceeding.
                    </p>
                  </div>

                  <div className="card border-warning mb-3">
                    <div className="card-header bg-warning bg-opacity-10">
                      <strong>Platform Agreement {invoiceData ? `: ${invoiceData.platform_fee_sats} sats` : ''}</strong>
                    </div>
                    <div className="card-body">
                      <p className="card-text small mb-2">
                        A platform service fee is required to confirm your consultation booking.
                      </p>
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
                      <h6 className="mb-1">
                        I agree to the payment terms and platform agreement
                      </h6>
                      <div className="small text-muted">
                        I understand that {invoiceData?.total_amount_sats} sats will be charged as a 
                        non-refundable platform fee to secure my consultation.
                      </div>
                    </label>
                  </div>

                  <div className="d-grid gap-2">
                    <button
                      className="btn btn-primary btn-lg"
                      onClick={handleProceedToPayment}
                      disabled={!agreeToTerms}
                    >
                      {agreeToTerms ? (
                        <>
                          ✓ I Agree - Proceed to Payment
                        </>
                      ) : (
                        <>
                          Please Accept Terms to Continue
                        </>
                      )}
                    </button>
                    <button
                      className="btn btn-outline-secondary"
                      onClick={() => {
                          setInvoiceData(null); // Clear the previous invoice
                          setStep('payment-choice');
                      }}
                    >
                      Back to Options
                    </button>
                  </div>
                </div>
              )}

              {/* Loading State */}
              {step === 'loading' && (
                <div className="text-center py-5">
                  <div className="spinner-border text-primary mb-3" role="status">
                    <span className="visually-hidden">Loading...</span>
                  </div>
                  <p className="text-muted">Generating Lightning invoice...</p>
                </div>
              )}

              {/* QR Code Display */}
              {step === 'qr-display' && invoiceData && (
                <div className="text-center">
                  <h6 className="mb-3 fw-semibold">Scan QR Code to Pay</h6>
                  <div 
                    className="d-flex justify-content-center mb-3 p-3 bg-light rounded"
                    dangerouslySetInnerHTML={{ __html: invoiceData.qr_svg }}
                  />
                  
                  <div className="mb-3">
                    <label className="form-label small text-muted">
                      Lightning Invoice:
                    </label>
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
                        onClick={() => {
                          navigator.clipboard.writeText(invoiceData.invoice);
                        }}
                      >
                        Copy
                      </button>
                    </div>
                  </div>

                  <div className="alert alert-warning small" role="alert">
                    <strong>⚠️ Important:</strong> After paying, you'll need the <strong>payment preimage</strong> 
                    from your wallet to verify the payment. The platform will automatically forward 
                    {' '}{invoiceData.amount_forwarded_to_lawyer_sats.toLocaleString()} sats to the lawyer.
                  </div>

                  <button
                    className="btn btn-primary w-100"
                    onClick={handleProceedToVerification}
                  >
                    I've Paid - Proceed to Verification
                  </button>
                </div>
              )}

              {/* Verification Step */}
              {step === 'verification' && invoiceData && (
                <div>
                  <h6 className="mb-3 fw-semibold text-center">
                    Verify Your Payment
                  </h6>
                  
                  <p className="small text-muted text-center mb-3">
                    Enter the payment preimage from your Lightning wallet to confirm the transaction.
                    The platform will then automatically forward your payment to the lawyer.
                  </p>

                  <div className="mb-3">
                    <label htmlFor="preimage" className="form-label">
                      Payment Preimage <span className="text-danger">*</span>
                    </label>
                    <input
                      type="text"
                      className="form-control font-monospace"
                      id="preimage"
                      placeholder="Enter 64-character hex preimage"
                      value={preimage}
                      onChange={(e) => {
                        setPreimage(e.target.value);
                        setErrorMessage("");
                      }}
                      maxLength={64}
                      disabled={verifying}
                      style={{ fontSize: '0.85rem' }}
                    />
                    <div className="form-text">
                      Must be exactly 64 hexadecimal characters (0-9, a-f)
                    </div>
                  </div>

                  {errorMessage && (
                    <div className="alert alert-danger small" role="alert">
                      <strong>❌ Error:</strong> {errorMessage}
                    </div>
                  )}

                  <div className="d-grid gap-2">
                    <button
                      className="btn btn-success"
                      onClick={verifyPayment}
                      disabled={verifying || preimage.trim().length !== 64}
                    >
                      {verifying ? (
                        <>
                          <span className="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>
                          Verifying...
                        </>
                      ) : (
                        'Verify Payment'
                      )}
                    </button>
                    <button
                      className="btn btn-outline-secondary"
                      onClick={() => setStep('qr-display')}
                      disabled={verifying}
                    >
                      Back to QR Code
                    </button>
                  </div>
                </div>
              )}

              {/* Blocked State */}
              {step === 'blocked' && (
                <div className="text-center py-4">
                  <div className="mb-3">
                    <svg 
                      xmlns="http://www.w3.org/2000/svg" 
                      width="64" 
                      height="64" 
                      fill="currentColor" 
                      className="bi bi-shield-exclamation text-danger" 
                      viewBox="0 0 16 16"
                      style={{ animation: 'shake 0.5s' }}
                    >
                      <path d="M5.338 1.59a61.44 61.44 0 0 0-2.837.856.481.481 0 0 0-.328.39c-.554 4.157.726 7.19 2.253 9.188a10.725 10.725 0 0 0 2.287 2.233c.346.244.652.42.893.533.12.057.218.095.293.118a.55.55 0 0 0 .101.025.615.615 0 0 0 .1-.025c.076-.023.174-.061.294-.118.24-.113.547-.29.893-.533a10.726 10.726 0 0 0 2.287-2.233c1.527-1.997 2.807-5.031 2.253-9.188a.48.48 0 0 0-.328-.39c-.651-.213-1.75-.56-2.837-.855C9.552 1.29 8.531 1.067 8 1.067c-.53 0-1.552.223-2.662.524zM5.072.56C6.157.265 7.31 0 8 0s1.843.265 2.928.56c1.11.3 2.229.655 2.887.87a1.54 1.54 0 0 1 1.044 1.262c.596 4.477-.787 7.795-2.465 9.99a11.775 11.775 0 0 1-2.517 2.453 7.159 7.159 0 0 1-1.048.625c-.28.132-.581.24-.829.24s-.548-.108-.829-.24a7.158 7.158 0 0 1-1.048-.625 11.777 11.777 0 0 1-2.517-2.453C1.928 10.487.545 7.169 1.141 2.692A1.54 1.54 0 0 1 2.185 1.43 62.456 62.456 0 0 1 5.072.56z"/>
                      <path d="M7.001 11a1 1 0 1 1 2 0 1 1 0 0 1-2 0zM7.1 4.995a.905.905 0 1 1 1.8 0l-.35 3.507a.553.553 0 0 1-1.1 0z"/>
                    </svg>
                  </div>
                  <h5 className="text-danger mb-3 fw-bold">Access Blocked</h5>
                  <div 
                    className="alert alert-danger mx-auto" 
                    role="alert"
                    style={{ maxWidth: '400px' }}
                  >
                    <p className="mb-2" style={{ whiteSpace: 'pre-line' }}>
                      {errorMessage}
                    </p>
                  </div>
                  
                  <div className="progress mt-3" style={{ height: '8px' }}>
                    <div 
                      className="progress-bar progress-bar-striped progress-bar-animated bg-danger" 
                      role="progressbar" 
                      style={{ 
                        width: '100%',
                        animation: 'countdown 10s linear forwards'
                      }}
                    />
                  </div>
                  
                  <p className="small text-muted mt-2 mb-0">
                    <span className="spinner-border spinner-border-sm me-1" role="status" aria-hidden="true"></span>
                    Auto-closing...
                  </p>
                </div>
              )}

          {step === 'success' && (
            <div className="text-center py-4">
              <div className="mb-3">
                <svg 
                  xmlns="http://www.w3.org/2000/svg" 
                  width="64" 
                  height="64" 
                  fill="currentColor" 
                  className="bi bi-check-circle-fill text-success" 
                  viewBox="0 0 16 16"
                >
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
                        <>
                          <small className="d-block">• Processing Complete</small>
                          {/* Added optional chaining here */}
                        </>
                      )}
                    </div>
                  </div>
                  <p className="small text-muted">
                    Redirecting in a moment...
                  </p>
                </div>
          )}

              {/* Error State */}
              {step === 'error' && (
                <div className="text-center py-4">
                  <div className="mb-3">
                    <svg 
                      xmlns="http://www.w3.org/2000/svg" 
                      width="64" 
                      height="64" 
                      fill="currentColor" 
                      className="bi bi-exclamation-circle-fill text-danger" 
                      viewBox="0 0 16 16"
                    >
                      <path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0zM8 4a.905.905 0 0 0-.9.995l.35 3.507a.552.552 0 0 0 1.1 0l.35-3.507A.905.905 0 0 0 8 4zm.002 6a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/>
                    </svg>
                  </div>
                  <h5 className="text-danger mb-2">Error</h5>
                  <p className="text-muted">{errorMessage}</p>
                  <div className="d-grid gap-2 mt-3">
                    <button
                      className="btn btn-primary"
                      onClick={() => {
                        if (isProBono) {
                          setStep('probono-entry');
                        } else {
                          fetchInvoice();
                        }
                      }}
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

      {/* CSS for animations */}
      <style>{`
        @keyframes countdown {
          from {
            width: 100%;
          }
          to {
            width: 0%;
          }
        }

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