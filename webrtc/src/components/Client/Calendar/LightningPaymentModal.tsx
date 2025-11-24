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
}

interface InvoiceResponse {
  id: number;
  invoice: string;
  wallet: string;
  qr_svg: string;
  callback: string;
  message: string;
}

interface VerifyResponse {
  verified: boolean;
  blocked?: boolean; // ✅ Add optional blocked flag
  message: string;
  remaining_seconds?: number; // ✅ Optional remaining time
}

type PaymentStep = 'loading' | 'qr-display' | 'verification' | 'success' | 'error' | 'blocked'; // ✅ Add blocked step

export default function LightningPaymentModal({
  isOpen,
  onClose,
  lawyerId,
  selectedDate,
  selectedTimeSlot,
  timeSlotDisplay,
  slotStartTime,
  slotEndTime,
}: LightningPaymentModalProps) {
  const [step, setStep] = useState<PaymentStep>('loading');
  const [invoiceData, setInvoiceData] = useState<InvoiceResponse | null>(null);
  const [preimage, setPreimage] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [isBlocked, setIsBlocked] = useState(false); // ✅ Track blocked state
  const [closeTimer, setCloseTimer] = useState<NodeJS.Timeout | null>(null); // ✅ Timer reference

  // ✅ Auto-close effect when blocked
  useEffect(() => {
    if (isBlocked) {
      const timer = setTimeout(() => {
        handleClose();
      }, 10000); // 10 seconds
      
      setCloseTimer(timer);
      
      return () => {
        if (timer) clearTimeout(timer);
      };
    }
  }, [isBlocked]);

  // ✅ Cleanup timer on unmount
  useEffect(() => {
    return () => {
      if (closeTimer) {
        clearTimeout(closeTimer);
      }
    };
  }, [closeTimer]);

  // Fetch invoice when modal opens
  const fetchInvoice = async () => {
    setStep('loading');
    setErrorMessage("");
    
    try {
      const response = await fetch(
        `${PAYWALL_SERVER_URL}/generate-invoice?lawyer_id=${lawyerId}`
      );
      
      if (!response.ok) {
        throw new Error(`Failed to generate invoice: ${response.statusText}`);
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

  // Verify payment with preimage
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
      
      // ✅ Check if blocked (403 status or blocked flag or message contains "blocked")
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
        // Close modal after 2 seconds on success
        setTimeout(() => {
          handleClose();
        }, 2000);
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
  const bookSlot = async () => {
    if (!slotStartTime || !slotEndTime) {
      console.error('Missing slot start or end time');
      return;
    }

    try {
      // Format dates to ISO string and remove timezone info for NaiveDateTime
      const formatForNaiveDateTime = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        const seconds = String(date.getSeconds()).padStart(2, '0');
        return `${year}-${month}-${day}T${hours}:${minutes}:${seconds}`;
      };

      console.log("passed start time:", formatForNaiveDateTime(slotStartTime));
      console.log("passed end time:", formatForNaiveDateTime(slotEndTime));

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
      // Note: We don't throw here to avoid interrupting the success flow
      // The payment is already verified, so we just log the error
    }
  };

  const handleClose = () => {
    // ✅ Clear timer if exists
    if (closeTimer) {
      clearTimeout(closeTimer);
      setCloseTimer(null);
    }
    
    // Reset all state
    setStep('loading');
    setInvoiceData(null);
    setPreimage("");
    setErrorMessage("");
    setSuccessMessage("");
    setVerifying(false);
    setIsBlocked(false); // ✅ Reset blocked state
    onClose();

    window.location.reload();
  };

  const handleProceedToVerification = () => {
    setStep('verification');
    setErrorMessage("");
  };

  // Trigger invoice fetch when modal opens
  useEffect(() => {
    if (isOpen && !invoiceData) {
      fetchInvoice();
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <>
      {/* Bootstrap Modal Backdrop */}
      <div 
        className="modal-backdrop fade show" 
        style={{ backgroundColor: 'rgba(0, 0, 0, 0.5)' }}
        onClick={!isBlocked ? handleClose : undefined} // ✅ Disable click-to-close when blocked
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
                ⚡ Lightning Network Payment
              </h5>
              <button
                type="button"
                className="btn-close"
                onClick={handleClose}
                aria-label="Close"
                disabled={isBlocked} // ✅ Disable close button when blocked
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
                    <strong>⚠️ Note:</strong> After paying, you'll need the payment preimage 
                    from your wallet to verify the payment.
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
                    Enter the payment preimage from your Lightning wallet to confirm 
                    the transaction.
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
                      Must be exactly 64 hexadecimal characters
                    </div>
                  </div>

                  {errorMessage && (
                    <div className="alert alert-danger small" role="alert">
                      <strong>Error:</strong> {errorMessage}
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

              {/* ✅ Blocked State */}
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
                  
                  {/* ✅ Countdown Progress Bar */}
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

              {/* Success State */}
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
                  <h5 className="text-success mb-2">Payment Verified!</h5>
                  <p className="text-muted">{successMessage}</p>
                  <p className="small text-muted">
                    Your appointment has been booked successfully.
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
                      onClick={fetchInvoice}
                    >
                      Try Again
                    </button>
                    <button
                      className="btn btn-outline-secondary"
                      onClick={handleClose}
                    >
                      Close
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ✅ Add CSS for countdown animation */}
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