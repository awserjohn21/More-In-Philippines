// OnchainPaymentModal.tsx
import { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import { Copy, Check, ExternalLink, Loader2, CheckCircle2, Clock, AlertCircle, Bitcoin, History, RefreshCw, ArrowLeft } from 'lucide-react';
import { PAYWALL_SERVER_URL } from '../../../config/api';
import { showAlert } from '../../Utils/AlertContext';

interface OnchainPaymentSuccessData {
  incoming_txid: string;
  forward_txid: string | null;
  amount_sats: number;
  confirmations: number;
}

interface OnchainPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  lawyerId: string;
  lawyerNpub: string | null;
  onPaymentSuccess?: (data?: OnchainPaymentSuccessData) => Promise<void>;
  onOpenChat?: () => void;
}

interface OnchainPaymentResponse {
  id: number;
  address: string;
  qr_svg: string;
  message: string;
  platform_fee_percentage: number;
  expires_at: string;
}

interface PaymentStatusResponse {
  payment_id: number;
  address: string;
  amount_received_sats: number | null;
  platform_fee_sats: number | null;
  lawyer_amount_sats: number | null;
  // BTCPay uses paid=true for "Settled" — does NOT return raw confirmation counts
  paid: boolean;
  confirmations: number | null;
  txid: string | null;
  forward_txid: string | null;
  status: 'waiting' | 'confirming' | 'paid' | 'expired' | 'forwarded';
  message: string;
  expires_at: string;
  expired: boolean;
  forward_error?: string | null;
}

// Removed 'forwarding' — paid=true jumps straight to success from user's perspective
type Step = 'agreement' | 'loading' | 'address-display' | 'checking' | 'confirming' | 'success' | 'expired' | 'history';

export default function OnchainPaymentModal({
  isOpen,
  onClose,
  lawyerId,
  onPaymentSuccess,
  onOpenChat,
}: OnchainPaymentModalProps) {
  const [step, setStep] = useState<Step>('agreement');
  const [agreed, setAgreed] = useState(false);
  const [paymentData, setPaymentData] = useState<OnchainPaymentResponse | null>(null);
  const [status, setStatus] = useState<PaymentStatusResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [cameFromHistory, setCameFromHistory] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<string>('');
  const [previousPayments, setPreviousPayments] = useState<PaymentStatusResponse[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Ref mirrors paymentData — fixes stale closure in polling/refresh
  const paymentDataRef = useRef<OnchainPaymentResponse | null>(null);
  const setPaymentDataSynced = (data: OnchainPaymentResponse | null) => {
    paymentDataRef.current = data;
    setPaymentData(data);
  };

  const calculateTimeRemaining = (expiresAt: string) => {
    const now = new Date();
    const expiry = new Date(expiresAt);
    const diff = expiry.getTime() - now.getTime();
    if (diff <= 0) return 'Expired';
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    const seconds = Math.floor((diff % (1000 * 60)) / 1000);
    if (hours > 0) return `${hours}h ${minutes}m`;
    else if (minutes > 0) return `${minutes}m ${seconds}s`;
    else return `${seconds}s`;
  };

  useEffect(() => {
    if (!paymentData?.expires_at) return;
    const interval = setInterval(() => {
      const remaining = calculateTimeRemaining(paymentData.expires_at);
      setTimeRemaining(remaining);
      if (remaining === 'Expired' && (step === 'address-display' || step === 'checking')) {
        setStep('expired');
        clearInterval(interval);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [paymentData?.expires_at, step]);

  const triggerConfetti = () => {
    const duration = 3 * 1000;
    const animationEnd = Date.now() + duration;
    const defaults = { startVelocity: 30, spread: 360, ticks: 60, zIndex: 10000 };
    function randomInRange(min: number, max: number) { return Math.random() * (max - min) + min; }
    const interval = setInterval(function() {
      const timeLeft = animationEnd - Date.now();
      if (timeLeft <= 0) return clearInterval(interval);
      const particleCount = 50 * (timeLeft / duration);
      confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.1, 0.3), y: Math.random() - 0.2 } });
      confetti({ ...defaults, particleCount, origin: { x: randomInRange(0.7, 0.9), y: Math.random() - 0.2 } });
    }, 250);
  };

  const createPayment = async () => {
    setStep('loading');
    setError(null);
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/generate-onchain-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lawyer_id: parseInt(lawyerId) })
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to create payment');
      }
      const data: OnchainPaymentResponse = await response.json();
      setPaymentDataSynced(data);
      setStep('address-display');
      startPolling(data.id);
      await doStatusCheck(data.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create payment');
      // Go back to agreement so the error renders outside the paymentData guard
      setStep('agreement');
    }
  };

  const handleStatusData = async (data: PaymentStatusResponse) => {
    setStatus(data);

    if (data.expired && !data.txid) {
      stopPolling();
      setStep('expired');
      return;
    }

    if (data.forward_error && data.paid) {
      setError(
        `⚠️ PAYMENT STUCK: Forward failed.\n\n` +
        `Error: ${data.forward_error}\n\n` +
        `Your payment was received but cannot be forwarded to the lawyer automatically. ` +
        `Manual processing required.\n\n` +
        `📋 Save this info:\n` +
        `Payment ID: ${data.payment_id}\n` +
        `Incoming TXID: ${data.txid}\n` +
        `Amount: ${data.amount_received_sats?.toLocaleString()} sats\n\n` +
        `Please contact support immediately.`
      );
      stopPolling();
      setStep('confirming');
      return;
    }

    if (data.txid) {
      // SUCCESS: BTCPay paid=true means fully settled — show success immediately,
      // no need to wait for forward_txid since forwarding happens in background
      if (data.paid) {
        stopPolling();
        setStep('success');
        triggerConfetti();
        if (onPaymentSuccess) {
          try {
            await onPaymentSuccess({
              incoming_txid: data.txid || '',
              forward_txid: data.forward_txid,
              amount_sats: data.amount_received_sats || 0,
              confirmations: data.confirmations || 0,
            });
          } catch (err) { console.error('Error in onPaymentSuccess callback:', err); }
        }
        return;
      }

      // CONFIRMING: txid seen but not yet settled by BTCPay
      setStep('confirming');
      if (!pollRef.current) startPolling(paymentDataRef.current?.id);
    } else {
      setStep('address-display');
    }
  };

  // Core fetch — accepts paymentId directly, never reads from state
  const doStatusCheck = async (paymentId: number): Promise<void> => {
    const response = await fetch(`${PAYWALL_SERVER_URL}/check-onchain-payment?payment_id=${paymentId}`);
    if (!response.ok) throw new Error('Failed to check payment status');
    const data: PaymentStatusResponse = await response.json();
    await handleStatusData(data);
  };

  // Reads from ref (always current), not from state (may be stale)
  const checkPaymentStatus = async () => {
    const id = paymentDataRef.current?.id;
    if (!id) return;
    setIsRefreshing(true);
    setError(null);
    try {
      await doStatusCheck(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to check status');
    } finally {
      setIsRefreshing(false);
    }
  };

  // Accepts explicit paymentId so the interval closure is never stale
  const startPolling = (paymentId?: number) => {
    if (pollRef.current) return;
    const id = paymentId ?? paymentDataRef.current?.id;
    if (!id) return;
    pollRef.current = setInterval(async () => {
      try {
        await doStatusCheck(id);
      } catch (err) {
        console.error('Polling error:', err);
      }
    }, 15000);
  };

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  };

  const fetchPreviousPayments = async () => {
    setLoadingHistory(true);
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/user-onchain-payments?lawyer_id=${lawyerId}&limit=1000`);
      if (response.ok) {
        const payments: PaymentStatusResponse[] = await response.json();
        setPreviousPayments(payments);
        setStep('history');
      } else {
        throw new Error('Failed to load payment history');
      }
    } catch (err) {
      console.error('Failed to fetch previous payments:', err);
      setError('Unable to load payment history. Please try again.');
    } finally {
      setLoadingHistory(false);
    }
  };

  const loadPaymentById = async (paymentId: number) => {
    setCameFromHistory(true);
    try {
      const response = await fetch(`${PAYWALL_SERVER_URL}/check-onchain-payment?payment_id=${paymentId}`);
      if (response.ok) {
        const data: PaymentStatusResponse = await response.json();
        setPaymentDataSynced({
          id: data.payment_id,
          address: data.address,
          qr_svg: '',
          message: '',
          platform_fee_percentage: 10,
          expires_at: data.expires_at
        });
        await handleStatusData(data);
      }
    } catch (err) {
      console.error('Failed to load payment:', err);
      setError('Failed to load payment details');
    }
  };

  const copyAddress = () => {
    if (paymentData) {
      navigator.clipboard.writeText(paymentData.address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleClose = () => {
    stopPolling();
    onClose();
  };

  useEffect(() => {
    if (isOpen) {
      setStep('agreement');
      setAgreed(false);
      setError(null);
      setCameFromHistory(false);
    } else {
      stopPolling();
      setStep('agreement');
      setPaymentDataSynced(null);
      setStatus(null);
      setError(null);
      setTimeRemaining('');
      setCameFromHistory(false);
    }
  }, [isOpen]);

  useEffect(() => {
    return () => stopPolling();
  }, []);

  if (!isOpen) return null;

  const canClose = 
    step === 'agreement' || 
    step === 'history' || 
    step === 'success' || 
    step === 'expired' ||
    step === 'address-display' ||
    step === 'confirming';

  // Simple two-state bar: detected → paid
  const renderProgressBar = () => {
    if (!status?.txid) return null;
    const hasForwardError = !!(status.forward_error && status.paid);
    const percentage = status.paid ? 100 : 33;
    const label = hasForwardError ? 'STUCK - Forward Failed' :
      status.paid ? 'Payment Confirmed!' : 'Transaction Detected';

    return (
      <div style={{ marginBottom: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
          <span style={{ fontSize: '13px', fontWeight: 600, color: hasForwardError ? '#dc2626' : '#374151' }}>
            Status {hasForwardError && '⚠️'}
          </span>
          <span style={{ fontSize: '12px', color: hasForwardError ? '#dc2626' : '#6b7280' }}>{label}</span>
        </div>
        <div style={{ width: '100%', backgroundColor: '#e5e7eb', borderRadius: '9999px', height: '8px', overflow: 'hidden' }}>
          <div style={{ 
            height: '100%', 
            background: hasForwardError 
              ? 'linear-gradient(to right, #dc2626, #ef4444)' 
              : status.paid
                ? 'linear-gradient(to right, #3b82f6, #22c55e)'
                : '#3b82f6',
            transition: 'all 0.5s ease-out', 
            width: `${percentage}%` 
          }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.25rem', fontSize: '11px', color: '#6b7280' }}>
          <span>Detected</span>
          <span style={{ color: status.paid ? '#22c55e' : '#6b7280', fontWeight: status.paid ? 600 : 400 }}>Confirmed</span>
        </div>
      </div>
    );
  };

  const renderRefreshButton = () => (
    <button
      onClick={checkPaymentStatus}
      disabled={isRefreshing}
      style={{
        width: '100%', padding: '12px', background: '#2563eb', borderRadius: '0px',
        color: 'white', fontWeight: 600, border: 'none',
        cursor: isRefreshing ? 'not-allowed' : 'pointer',
        fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center',
        gap: '8px', marginLeft: '0px', transition: 'background 0.2s',
        opacity: isRefreshing ? 0.7 : 1,
      }}
      onMouseEnter={(e) => { if (!isRefreshing) (e.currentTarget as HTMLButtonElement).style.background = '#1e4ec9'; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = '#2563eb'; }}
    >
      <RefreshCw style={{ width: '15px', height: '15px', animation: isRefreshing ? 'spin 1s linear infinite' : 'none' }} />
      {isRefreshing ? 'Refreshing…' : 'Refresh Status'}
    </button>
  );

  // Show exactly 3 cards then scroll — 68px card + 8px gap each, plus half a 4th card as peek
  const CARD_HEIGHT = 68;
  const CARD_GAP = 8;
  const HISTORY_PREVIEW = 3;
  const historyMaxHeight = CARD_HEIGHT * HISTORY_PREVIEW + CARD_GAP * (HISTORY_PREVIEW - 1) + CARD_HEIGHT * 0.5;

  return (
    <>
      <div 
        style={{
          position: 'fixed', inset: 0, background: 'rgba(0, 0, 0, 0.6)',
          backdropFilter: 'blur(2px)', display: 'flex', alignItems: 'center',
          justifyContent: 'center', zIndex: 10000, animation: 'fadeIn 0.3s ease-out'
        }}
        onClick={() => { if (canClose) handleClose(); }}
      >
        <div 
          style={{
            background: '#fff', width: '100%', maxWidth: '480px', maxHeight: '90vh',
            overflowY: 'auto', padding: 0, boxShadow: '0 20px 50px rgba(0,0,0,0.3)',
            position: 'relative', animation: 'slideUp 0.3s ease-out'
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div style={{
            position: 'sticky', top: 0, background: '#2563eb', padding: '16px 20px',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', zIndex: 10
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <Bitcoin style={{ width: '24px', height: '24px', color: 'white' }} />
              <h2 style={{ fontSize: '16px', fontWeight: 600, color: 'white', margin: 0 }}>Bitcoin Payment</h2>
            </div>
            <button
              onClick={handleClose}
              disabled={!canClose}
              style={{
                color: canClose ? 'white' : 'rgba(255, 255, 255, 0.5)',
                backgroundColor: 'transparent', border: 'none',
                cursor: canClose ? 'pointer' : 'not-allowed',
                padding: '4px', fontSize: '20px', lineHeight: 1, opacity: canClose ? 1 : 0.5
              }}
              title={canClose ? 'Close' : 'Please wait...'}
            >
              ×
            </button>
          </div>

          {/* Content */}
          <div style={{ padding: '24px' }}>

            {/* HISTORY */}
            {step === 'history' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <button
                  onClick={() => setStep('agreement')}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '6px',
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: '#2563eb', fontSize: '13px', fontWeight: 600,
                    padding: '0', alignSelf: 'flex-start',
                  }}
                >
                  <ArrowLeft style={{ width: '15px', height: '15px' }} />
                  Back
                </button>

                <div style={{ textAlign: 'center' }}>
                  <History style={{ width: '48px', height: '48px', color: '#2563eb', margin: '0 auto 12px' }} />
                  <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#111827', margin: 0 }}>Payment History</h3>
                  <p style={{ fontSize: '13px', color: '#6b7280', marginTop: '8px' }}>
                    {previousPayments.length > 0
                      ? `${previousPayments.length} transaction${previousPayments.length !== 1 ? 's' : ''} found`
                      : 'Your Bitcoin payments for this lawyer'}
                  </p>
                </div>

                {loadingHistory ? (
                  <div style={{ textAlign: 'center', padding: '24px' }}>
                    <Loader2 style={{ width: '32px', height: '32px', animation: 'spin 1s linear infinite', margin: '0 auto', color: '#2563eb' }} />
                  </div>
                ) : previousPayments.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '24px', background: '#f9fafb', border: '1px solid #e5e7eb' }}>
                    <p style={{ color: '#6b7280', fontSize: '13px', margin: 0 }}>No previous payments found</p>
                  </div>
                ) : (
                  <div style={{
                    display: 'flex', flexDirection: 'column', gap: `${CARD_GAP}px`,
                    maxHeight: `${historyMaxHeight}px`,
                    overflowY: 'auto',
                    paddingRight: '2px',
                  }}>
                    {previousPayments.map((payment) => {
                      const hasError = !!(payment.forward_error && payment.paid);
                      const isPaid = payment.paid;
                      return (
                        <div
                          key={payment.payment_id}
                          onClick={() => loadPaymentById(payment.payment_id)}
                          style={{
                            minHeight: `${CARD_HEIGHT - 8}px`,
                            padding: '12px', background: 'white', border: '1px solid #e5e7eb',
                            cursor: 'pointer', transition: 'all 0.2s', flexShrink: 0,
                            borderLeft: `4px solid ${
                              hasError ? '#dc2626' :
                              isPaid ? '#16a34a' :
                              payment.txid ? '#3b82f6' : '#9ca3af'
                            }`
                          }}
                          onMouseEnter={(e) => e.currentTarget.style.background = '#f9fafb'}
                          onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: '#111827' }}>Payment #{payment.payment_id}</span>
                            <span style={{
                              fontSize: '11px', fontWeight: 600,
                              color: hasError ? '#dc2626' : isPaid ? '#16a34a' : payment.txid ? '#2563eb' : '#9ca3af'
                            }}>
                              {hasError ? '⚠️ Failed' : isPaid ? '✓ Confirmed' : payment.txid ? 'Pending' : payment.status}
                            </span>
                          </div>
                          {payment.amount_received_sats !== null && (
                            <div style={{ fontSize: '11px', color: '#6b7280' }}>{payment.amount_received_sats.toLocaleString()} sats</div>
                          )}
                          <div style={{ fontSize: '10px', color: '#9ca3af', marginTop: '4px' }}>
                            {payment.txid
                              ? `${payment.txid.substring(0, 20)}...`
                              : payment.address.substring(0, 20) + '...'}
                          </div>
                          {hasError && (
                            <div style={{ fontSize: '10px', color: '#dc2626', marginTop: '4px', fontWeight: 600 }}>⚠️ Forward failed - needs manual processing</div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {previousPayments.length > HISTORY_PREVIEW && (
                  <p style={{ fontSize: '11px', color: '#9ca3af', textAlign: 'center', margin: '-8px 0 0' }}>
                    ↑ Scroll to see all {previousPayments.length} transactions
                  </p>
                )}

                <button
                  onClick={fetchPreviousPayments}
                  disabled={loadingHistory}
                  style={{
                    width: '100%', padding: '10px', fontWeight: 600, borderRadius: '0px',
                    border: '1px solid #2563eb', background: 'white', color: '#2563eb',
                    cursor: loadingHistory ? 'not-allowed' : 'pointer', fontSize: '13px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginLeft: 0,
                    transition: 'background 0.2s',
                  }}
                  onMouseEnter={(e) => { if (!loadingHistory) e.currentTarget.style.background = '#eff6ff'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'white'; }}
                >
                  <RefreshCw style={{ width: '14px', height: '14px', animation: loadingHistory ? 'spin 1s linear infinite' : 'none' }} />
                  {loadingHistory ? 'Reloading…' : 'Reload History'}
                </button>

                <button onClick={() => setStep('agreement')} style={{ width: '100%', padding: '12px', background: '#2563eb', color: 'white', fontWeight: 600, border: 'none', cursor: 'pointer', fontSize: '13px', marginLeft: '0px', borderRadius: '0px', transition: 'background 0.2s' }}
                  onMouseEnter={(e) => e.currentTarget.style.background = '#1e4ec9'}
                  onMouseLeave={(e) => e.currentTarget.style.background = '#2563eb'}
                >Create New Payment</button>
                <button onClick={handleClose} style={{ width: '100%', padding: '10px', color: '#6b7280', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', fontSize: '13px', marginLeft: '0px' }}>Close</button>
              </div>
            )}

            {/* AGREEMENT */}
            {step === 'agreement' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {error && (
                  <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '12px', color: '#991b1b', fontSize: '13px', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <AlertCircle style={{ width: '16px', height: '16px', flexShrink: 0, marginTop: '2px' }} />
                    <div><strong>Error:</strong> {error}</div>
                  </div>
                )}
                <h2 style={{ fontSize: '16px', fontWeight: 600, margin: 0, color: '#111827' }}>User Agreement</h2>
                <div style={{ border: '1px solid #d1d5db', padding: '12px', fontSize: '13px', color: '#374151', maxHeight: '200px', overflowY: 'auto' }}>
                  <ul style={{ listStyle: 'disc', paddingLeft: '20px', margin: 0 }}>
                    <li style={{ marginBottom: '8px' }}>This is a Bitcoin on-chain payment</li>
                    <li style={{ marginBottom: '8px' }}>Transactions are irreversible</li>
                    <li style={{ marginBottom: '8px' }}>Network confirmation may take time</li>
                    <li style={{ marginBottom: '8px' }}>No refunds after payment is sent</li>
                    <li>This payment does not guarantee legal outcome</li>
                  </ul>
                </div>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '1px', fontSize: '13px', cursor: 'pointer' }}>
                  <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: '3.5px' }} />
                  <span>I have read and agree to the terms above</span>
                </label>
                <button disabled={!agreed} onClick={() => createPayment()} style={{ width: '100%', padding: '12px', fontWeight: 600, border: 'none', borderRadius: '0px', cursor: agreed ? 'pointer' : 'not-allowed', backgroundColor: agreed ? '#2563eb' : '#d1d5db', color: agreed ? 'white' : '#6b7280', fontSize: '13px', marginLeft: '0px', transition: 'background 0.2s ease' }}
                  onMouseEnter={(e) => { if (agreed) e.currentTarget.style.backgroundColor = '#1e4ec9'; }}
                  onMouseLeave={(e) => { if (agreed) e.currentTarget.style.backgroundColor = '#2563eb'; }}
                >Agree &amp; Generate Address</button>
                <button onClick={fetchPreviousPayments} disabled={loadingHistory} style={{ width: '100%', padding: '12px', fontWeight: 600, borderRadius: '0px', border: '1px solid #2563eb', background: 'white', color: '#2563eb', cursor: loadingHistory ? 'not-allowed' : 'pointer', fontSize: '13px', transition: 'all 0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center', marginLeft: '0px', gap: '8px' }}
                  onMouseEnter={(e) => { if (!loadingHistory) e.currentTarget.style.background = '#eff6ff'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'white'; }}
                >
                  {loadingHistory ? <><Loader2 style={{ width: '16px', height: '16px', animation: 'spin 1s linear infinite' }} />Loading...</> : <><History style={{ width: '16px', height: '16px' }} />View Previous Payments</>}
                </button>
                <button onClick={handleClose} style={{ width: '100%', padding: '10px', color: '#6b7280', backgroundColor: 'transparent', border: 'none', cursor: 'pointer', fontSize: '13px', marginLeft: '0px' }}>Cancel</button>
              </div>
            )}

            {/* LOADING */}
            {step === 'loading' && (
              <div style={{ textAlign: 'center', padding: '48px 0' }}>
                <Loader2 style={{ width: '48px', height: '48px', animation: 'spin 1s linear infinite', margin: '0 auto 16px', color: '#2563eb' }} />
                <p style={{ color: '#6b7280', fontWeight: 500, margin: 0, fontSize: '14px' }}>Generating Bitcoin address...</p>
              </div>
            )}

            {/* ADDRESS DISPLAY */}
            {step === 'address-display' && paymentData && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ background: '#fef3c7', padding: '12px', border: '1px solid #fbbf24' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontWeight: 600, fontSize: '13px', color: '#1f2937' }}>Expires in:</span>
                    <span style={{ fontSize: '13px', fontWeight: 'bold', color: '#ea580c' }}>{timeRemaining}</span>
                  </div>
                </div>
                <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', padding: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <AlertCircle style={{ width: '16px', height: '16px', color: '#2563eb', flexShrink: 0, marginTop: '2px' }} />
                    <div style={{ fontSize: '12px', color: '#1e40af', lineHeight: '1.5' }}>
                      <strong>💡 Tip:</strong> You can safely close this window after sending payment. Check your payment status anytime by clicking "View Previous Payments".
                    </div>
                  </div>
                </div>
                <div style={{ background: 'white', border: '1px solid #e5e7eb', padding: '20px', textAlign: 'center' }}>
                  <div dangerouslySetInnerHTML={{ __html: paymentData.qr_svg }} />
                  <p style={{ fontSize: '13px', color: '#6b7280', marginTop: '12px', marginBottom: 0 }}>Scan with your Bitcoin wallet</p>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '8px' }}>Bitcoin Address (Testnet)</label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input type="text" value={paymentData.address} readOnly style={{ flex: 1, padding: '10px', border: '1px solid #d1d5db', borderRadius: '0px', fontFamily: 'monospace', fontSize: '12px', background: '#f9fafb' }} />
                    <button onClick={copyAddress} style={{ padding: '10px 12px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '0px', cursor: 'pointer' }}>
                      {copied ? <Check style={{ width: '18px', height: '18px' }} /> : <Copy style={{ width: '18px', height: '18px' }} />}
                    </button>
                  </div>
                  {copied && <p style={{ fontSize: '13px', color: '#16a34a', marginTop: '4px', fontWeight: 500, marginBottom: 0 }}>✓ Address copied!</p>}
                </div>
                <button onClick={checkPaymentStatus} disabled={isRefreshing} style={{ width: '100%', padding: '12px', background: '#2563eb', borderRadius: '0px', color: 'white', fontWeight: 600, border: 'none', cursor: isRefreshing ? 'not-allowed' : 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginLeft: '0px', transition: 'background 0.2s', opacity: isRefreshing ? 0.7 : 1 }}
                  onMouseEnter={(e) => { if (!isRefreshing) e.currentTarget.style.background = '#1e4ec9'; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = '#2563eb'; }}
                >
                  <RefreshCw style={{ width: '15px', height: '15px', animation: isRefreshing ? 'spin 1s linear infinite' : 'none' }} />
                  {isRefreshing ? 'Checking…' : 'Check Payment Status'}
                </button>
                {error && (
                  <div style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '12px', color: '#991b1b', fontSize: '13px', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <AlertCircle style={{ width: '18px', height: '18px', flexShrink: 0, marginTop: '2px' }} />
                    <div><strong>Error:</strong> {error}</div>
                  </div>
                )}
              </div>
            )}

            {/* CHECKING */}
            {step === 'checking' && (
              <div style={{ textAlign: 'center', padding: '48px 0' }}>
                <Loader2 style={{ width: '48px', height: '48px', animation: 'spin 1s linear infinite', margin: '0 auto 16px', color: '#2563eb' }} />
                <p style={{ color: '#6b7280', fontWeight: 500, margin: 0, fontSize: '14px' }}>Checking BTCPay Server...</p>
              </div>
            )}

            {/* CONFIRMING — txid detected, waiting for BTCPay to settle */}
            {step === 'confirming' && status && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                {cameFromHistory && (
                  <button
                    onClick={() => { setCameFromHistory(false); setStep('history'); }}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', color: '#2563eb', fontSize: '13px', fontWeight: 600, padding: '0', alignSelf: 'flex-start' }}
                  >
                    <ArrowLeft style={{ width: '15px', height: '15px' }} />
                    Back to History
                  </button>
                )}
                <div style={{ textAlign: 'center' }}>
                  <div style={{ width: '64px', height: '64px', background: error ? '#fee2e2' : '#dbeafe', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                    {error ? <AlertCircle style={{ width: '32px', height: '32px', color: '#dc2626' }} /> : <Clock style={{ width: '32px', height: '32px', color: '#2563eb', animation: 'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite' }} />}
                  </div>
                  <h3 style={{ fontSize: '16px', fontWeight: 600, color: error ? '#dc2626' : '#1f2937', marginBottom: '8px', margin: 0 }}>
                    {error ? 'Payment Issue Detected' : 'Transaction Detected'}
                  </h3>
                  <p style={{ color: '#6b7280', margin: '8px 0 0 0', fontSize: '13px' }}>
                    {error ? 'Payment stuck - manual intervention required' : 'Waiting for network confirmation…'}
                  </p>
                </div>
                {!error && (
                  <div style={{ background: '#eff6ff', border: '1px solid #bfdbfe', padding: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                      <AlertCircle style={{ width: '16px', height: '16px', color: '#2563eb', flexShrink: 0, marginTop: '2px' }} />
                      <div style={{ fontSize: '12px', color: '#1e40af', lineHeight: '1.5' }}>
                        <strong>💡 You can close this window!</strong> Your payment is being processed. Check back anytime via "View Previous Payments".
                      </div>
                    </div>
                  </div>
                )}
                {renderProgressBar()}
                <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', padding: '16px' }}>
                  <h4 style={{ fontSize: '12px', fontWeight: 600, color: '#111827', margin: '0 0 12px 0' }}>Payment Details</h4>
                  {status.amount_received_sats !== null && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '4px' }}>Amount Received:</div>
                      <div style={{ fontSize: '12px', fontWeight: 600, color: '#2563eb' }}>{status.amount_received_sats.toLocaleString()} sats</div>
                    </div>
                  )}
                  {status.txid && (
                    <div>
                      <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '4px' }}>Transaction ID:</div>
                      <a href={`https://mempool.space/testnet/tx/${status.txid}`} target="_blank" rel="noopener noreferrer"
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', fontSize: '12px', color: '#2563eb', textDecoration: 'none', background: 'white', padding: '8px', border: '1px solid #e5e7eb', wordBreak: 'break-all', transition: 'background 0.2s' }}
                        onMouseEnter={(e) => e.currentTarget.style.background = '#f3f4f6'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                      >
                        <span style={{ flex: 1 }}>{status.txid}</span>
                        <ExternalLink style={{ width: '14px', height: '14px', flexShrink: 0 }} />
                      </a>
                    </div>
                  )}
                </div>
                {error && (
                  <div style={{ background: '#fef2f2', border: '2px solid #dc2626', padding: '16px', color: '#991b1b', fontSize: '13px' }}>
                    <div style={{ fontWeight: 700, marginBottom: '8px', fontSize: '14px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <AlertCircle style={{ width: '20px', height: '20px' }} />FORWARD FAILED
                    </div>
                    <div style={{ whiteSpace: 'pre-wrap', lineHeight: '1.6' }}>{error}</div>
                    <button onClick={() => { const info = `Payment ID: ${paymentData?.id}\nTXID: ${status.txid}\nAmount: ${status.amount_received_sats?.toLocaleString()} sats\nError: ${status.forward_error}`; navigator.clipboard.writeText(info); showAlert('Support information copied to clipboard!', 'success'); }}
                      style={{ marginTop: '12px', width: '100%', padding: '10px', background: '#dc2626', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer', marginLeft: '0px', borderRadius: '0px', fontSize: '12px' }}
                    >Copy Support Info</button>
                  </div>
                )}
                {renderRefreshButton()}
                <button onClick={handleClose} style={{ width: '100%', padding: '10px', background: 'transparent', color: '#6b7280', fontWeight: 600, border: 'none', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', marginLeft: '0px', gap: '6px' }}>Close</button>
              </div>
            )}

            {/* SUCCESS — paid=true from BTCPay, forwarding happens silently in background */}
            {step === 'success' && status && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', textAlign: 'center' }}>
                {cameFromHistory && (
                  <button
                    onClick={() => { setCameFromHistory(false); setStep('history'); }}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', color: '#2563eb', fontSize: '13px', fontWeight: 600, padding: '0', alignSelf: 'flex-start' }}
                  >
                    <ArrowLeft style={{ width: '15px', height: '15px' }} />
                    Back to History
                  </button>
                )}
                <div style={{ width: '80px', height: '80px', background: '#dcfce7', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px', animation: 'bounce 1s' }}>
                  <CheckCircle2 style={{ width: '48px', height: '48px', color: '#16a34a' }} />
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 600, color: '#16a34a', marginBottom: '8px', margin: 0 }}>Payment Successful!</h3>
                  <p style={{ color: '#6b7280', margin: '8px 0 0 0', fontSize: '13px' }}>Your payment has been confirmed</p>
                </div>
                {renderProgressBar()}
                <div style={{ background: '#f0fdf4', border: '2px solid #bbf7d0', padding: '16px', textAlign: 'left' }}>
                  <h4 style={{ fontSize: '12px', fontWeight: 600, color: '#166534', margin: '0 0 12px 0' }}>Payment Confirmed</h4>
                  {status.amount_received_sats !== null && (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '4px' }}>Amount Received:</div>
                      <div style={{ fontSize: '12px', fontWeight: 700, color: '#2563eb' }}>{status.amount_received_sats.toLocaleString()} sats</div>
                    </div>
                  )}
                  {status.txid && (
                    <div>
                      <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '4px' }}>Your Payment TXID:</div>
                      <a href={`https://mempool.space/testnet/tx/${status.txid}`} target="_blank" rel="noopener noreferrer"
                        style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'monospace', fontSize: '11px', color: '#2563eb', textDecoration: 'none', background: 'white', padding: '8px', border: '1px solid #bbf7d0', wordBreak: 'break-all', transition: 'background 0.2s' }}
                        onMouseEnter={(e) => e.currentTarget.style.background = '#f3f4f6'}
                        onMouseLeave={(e) => e.currentTarget.style.background = 'white'}
                      >
                        <span style={{ flex: 1 }}>{status.txid}</span>
                        <ExternalLink style={{ width: '14px', height: '14px', flexShrink: 0 }} />
                      </a>
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <button
                    onClick={() => { handleClose(); onOpenChat?.(); }}
                    style={{ width: '100%', padding: '12px', background: '#2563eb', color: 'white', fontWeight: 600, border: 'none', borderRadius: '0px', cursor: 'pointer', fontSize: '13px', transition: 'background 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.background = '#1e4ec9'}
                    onMouseLeave={(e) => e.currentTarget.style.background = '#2563eb'}
                  >💬 Message Lawyer</button>
                  <button
                    onClick={handleClose}
                    style={{ width: '100%', padding: '12px', background: 'transparent', color: '#2563eb', fontWeight: 600, border: '1px solid #2563eb', borderRadius: '0px', cursor: 'pointer', fontSize: '13px', transition: 'background 0.2s' }}
                    onMouseEnter={(e) => e.currentTarget.style.background = '#eff6ff'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
                  >📅 Pick a Booking Slot</button>
                </div>
              </div>
            )}

            {/* EXPIRED */}
            {step === 'expired' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', textAlign: 'center' }}>
                {cameFromHistory && (
                  <button
                    onClick={() => { setCameFromHistory(false); setStep('history'); }}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'none', border: 'none', cursor: 'pointer', color: '#2563eb', fontSize: '13px', fontWeight: 600, padding: '0', alignSelf: 'flex-start' }}
                  >
                    <ArrowLeft style={{ width: '15px', height: '15px' }} />
                    Back to History
                  </button>
                )}
                <div style={{ width: '64px', height: '64px', background: '#fee2e2', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                  <AlertCircle style={{ width: '32px', height: '32px', color: '#dc2626' }} />
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: 600, color: '#dc2626', marginBottom: '8px', margin: 0 }}>Payment Expired</h3>
                  <p style={{ color: '#6b7280', margin: '8px 0 0 0', fontSize: '13px' }}>
                    {status?.txid && status?.paid
                      ? 'Payment received but forwarding expired'
                      : 'This payment address has expired without receiving funds'}
                  </p>
                </div>
                {status?.txid && status?.paid && (
                  <div style={{ background: '#fef2f2', border: '2px solid #dc2626', padding: '16px', textAlign: 'left' }}>
                    <div style={{ fontSize: '12px', color: '#7f1d1d', lineHeight: '1.6', marginBottom: '12px' }}>
                      Your payment was confirmed on the blockchain, but automatic forwarding failed. <strong>Please contact support with the information below.</strong>
                    </div>
                    <div style={{ background: 'white', padding: '12px', border: '1px solid #fecaca', marginBottom: '12px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 600, color: '#991b1b', marginBottom: '8px' }}>PAYMENT INFORMATION:</div>
                      <div style={{ marginBottom: '8px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '2px' }}>Payment ID:</div>
                        <div style={{ fontFamily: 'monospace', fontSize: '11px', color: '#111827', wordBreak: 'break-all' }}>{paymentData?.id || 'N/A'}</div>
                      </div>
                      <div style={{ marginBottom: '8px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '2px' }}>Transaction ID:</div>
                        <div style={{ fontFamily: 'monospace', fontSize: '11px', color: '#111827', wordBreak: 'break-all' }}>{status.txid}</div>
                      </div>
                      <div style={{ marginBottom: '8px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '2px' }}>Amount Sent:</div>
                        <div style={{ fontSize: '12px', fontWeight: 600, color: '#dc2626' }}>{status.amount_received_sats?.toLocaleString() || 'N/A'} sats</div>
                      </div>
                      <div style={{ marginBottom: '8px' }}>
                        <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '2px' }}>Lawyer ID:</div>
                        <div style={{ fontSize: '11px', color: '#111827' }}>{lawyerId}</div>
                      </div>
                      {status.forward_error && (
                        <div>
                          <div style={{ fontSize: '10px', color: '#6b7280', marginBottom: '2px' }}>Error:</div>
                          <div style={{ fontSize: '11px', color: '#991b1b', fontStyle: 'italic' }}>{status.forward_error}</div>
                        </div>
                      )}
                    </div>
                    <button
                      onClick={() => {
                        const supportInfo = 
                          `MANUAL PROCESSING REQUEST\n\n` +
                          `Payment ID: ${paymentData?.id || 'N/A'}\n` +
                          `Transaction ID: ${status.txid}\n` +
                          `Amount Sent: ${status.amount_received_sats?.toLocaleString() || 'N/A'} sats\n` +
                          `Lawyer ID: ${lawyerId}\n` +
                          `Lawyer Amount: ${status.lawyer_amount_sats?.toLocaleString() || 'N/A'} sats\n` +
                          `Platform Fee: ${status.platform_fee_sats?.toLocaleString() || 'N/A'} sats\n` +
                          `${status.forward_error ? `Error: ${status.forward_error}\n` : ''}\n` +
                          `Date: ${new Date().toISOString()}`;
                        navigator.clipboard.writeText(supportInfo);
                        showAlert('Payment information copied to clipboard!\n\nPlease send this to support for manual processing.', 'success');
                      }}
                      style={{ width: '100%', padding: '12px', background: '#dc2626', color: 'white', border: 'none', fontWeight: 600, cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', marginLeft: '0px', borderRadius: '0px', transition: 'background 0.2s' }}
                      onMouseEnter={(e) => e.currentTarget.style.background = '#b91c1c'}
                      onMouseLeave={(e) => e.currentTarget.style.background = '#dc2626'}
                    >Copy Support Information</button>
                    <div style={{ fontSize: '11px', color: '#7f1d1d', marginTop: '8px', fontStyle: 'italic' }}>💡 Click above to copy all details, then contact support for manual forwarding.</div>
                  </div>
                )}
                <button onClick={() => { setAgreed(false); setPaymentDataSynced(null); setStatus(null); setError(null); setStep('agreement'); }}
                  style={{ width: '100%', padding: '12px', background: '#2563eb', color: 'white', fontWeight: 600, border: 'none', cursor: 'pointer', fontSize: '13px', marginLeft: '0px', borderRadius: '0px', transition: 'background 0.2s' }}
                  onMouseEnter={(e) => e.currentTarget.style.background = '#1e4ec9'}
                  onMouseLeave={(e) => e.currentTarget.style.background = '#2563eb'}
                >Create New Payment</button>
                <button onClick={handleClose} style={{ width: '100%', padding: '10px', background: 'transparent', color: '#6b7280', fontWeight: 600, border: 'none', cursor: 'pointer', marginLeft: '0px', fontSize: '13px' }}>Cancel</button>
              </div>
            )}
          </div>
        </div>
      </div>

      <style>{`
        @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes slideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes bounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-10px); } }
        @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
      `}</style>
    </>
  );
}