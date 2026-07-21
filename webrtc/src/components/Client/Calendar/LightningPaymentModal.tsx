// LightningPaymentModal.tsx
import { useState, useEffect, useRef } from "react";
import {
  Dialog, DialogTitle, DialogContent, IconButton, Box, Typography, Card,
  CardActionArea, CardContent, Button, Stack, Alert, TextField, Checkbox,
  FormControlLabel, CircularProgress, Divider, List, ListItem, ListItemText,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import VolunteerActivismIcon from "@mui/icons-material/VolunteerActivism";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ErrorIcon from "@mui/icons-material/Error";
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";
import { persistPendingPayment, type PaymentMethod } from "./pendingPayment";

interface LightningPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  lawyerId: string;
  lawyerNpub?: string | null; //NEW: persisted so the return page can message the lawyer
  selectedDate: Date | null;
  selectedTimeSlot: string;
  timeSlotDisplay: string;
  slotStartTime: Date | null;
  slotEndTime: Date | null;
  onPaymentSuccess?: () => Promise<void>;
}

interface GenerateResponse {
  id: number;
  checkout_url: string;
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
//REMOVED: ValidateProBonoResponse - redundant with ValidateMonthlyProbonoResponse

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
  | 'redirecting'        // replaces qr-display
  | 'probono-entry'
  //'onchain-address'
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
  lawyerNpub,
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
  //const [resumed, setResumed] = useState<PendingInvoice | null>(null);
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
  //const [pollStatus, setPollStatus] = useState("Waiting for payment...");
  //const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // On-chain state
  //const [onchainData, setOnchainData] = useState<OnchainPaymentResponse | null>(null);
  //const [onchainPollStatus, setOnchainPollStatus] = useState("Waiting for payment...");
  //const [copiedAddress, setCopiedAddress] = useState(false);
  //const onchainDataRef = useRef<OnchainPaymentResponse | null>(null);
  //const onchainPollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  //Removed polling effects -> confirmation now moved to payment/return
  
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

  // REMOVED: resumption QR code -> handled elsewhere

  // REMOVED: isBlocked auto-close timer effect
  // REMOVED: closeTimer cleanup effect

  // REMOVED: QR Code display logic and invoice fetching logic -> handled in BTCPay Server redirect
 
  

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

  // REMOVED: validateProBonoCode
  // REMOVED: verifyPayment function — no preimage needed, BTCPay confirms server-side

  // Book the slot (used only by the in-modal Pro Bono flow now; BTCPay booking
  // happens on the /payment/return page after redirect).
  const bookSlot = async () => {
    //REMOVED: resume invoice -> now handled by the return page and calendar banner
    
    if (!slotStartTime || !slotEndTime) {
      console.error('Missing slot start or end time');
      return;
    }
    // UTC end-to-end: send proper UTC ISO strings (backend columns are now `timestamptz`).
    await api.post('/db_api/add_booked_slot', {
      start_time: slotStartTime.toISOString(),
      end_time: slotEndTime.toISOString(),
      lawyer_id: parseInt(lawyerId),
    });
    console.log('Slot booked successfully');
  };



  const handleClose = () => {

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
    onClose();
    window.location.reload();
  };

  // Create a BTCPay invoice/payment and redirect to the hosted checkout.
  const startCheckout = async (onchain: boolean) => {
    setStep("redirecting");
    setErrorMessage("");
    try {
      const method: PaymentMethod = onchain ? "onchain" : "lightning";
      const returnUrl = `${window.location.origin}/payment/return?method=${method}&lawyer_id=${lawyerId}`;

      let data: GenerateResponse;
      if (onchain) {
        const res = await fetch(`${PAYWALL_SERVER_URL}/generate-onchain-payment`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lawyer_id: parseInt(lawyerId), return_url: returnUrl }),
        });
        if (!res.ok) throw new Error((await res.json()).error || "Failed to create payment");
        data = await res.json();
      } else {
        const res = await fetch(
          `${PAYWALL_SERVER_URL}/generate-invoice?lawyer_id=${lawyerId}&return_url=${encodeURIComponent(returnUrl)}`,
        );
        if (!res.ok) throw new Error((await res.json()).error || "Failed to create invoice");
        data = await res.json();
      }

      if (!data.checkout_url) throw new Error("BTCPay did not return a checkout URL");

      // Persist everything the return page needs (id survives the cross-origin round trip).
      persistPendingPayment({
        lawyerId,
        method,
        invoiceId: data.id,
        checkoutUrl: data.checkout_url,
        isHire: false,
        lawyerNpub: lawyerNpub ?? null,
        selectedDateISO: selectedDate ? selectedDate.toISOString() : null,
        timeSlotDisplay,
        slotStartISO: slotStartTime ? slotStartTime.toISOString() : null,
        slotEndISO: slotEndTime ? slotEndTime.toISOString() : null,
      });

      // Full same-tab redirect to the BTCPay hosted checkout.
      window.location.href = data.checkout_url;
    } catch (e) {
      setErrorMessage(e instanceof Error ? e.message : "Failed to start checkout");
      setStep("error");
    }
  };

  const handleProceedToPayment = () => {
    if (!agreeToTerms) return;
    startCheckout(isOnchain);
  };

  // REMOVED: handleProceedToVerification

  if (!isOpen) return null;

  const bookingWhen = (selectedDate)?.toLocaleDateString("en-US", {
    weekday: "long", year: "numeric", month: "long", day: "numeric",
  });

  const title =
    step === "payment-choice" ? "Booking Payment"
    : step === "btcpay-method" ? "Booking Payment — BTCPay"
    : isProBono ? "🎁 Pro Bono Booking"
    : isOnchain ? "₿ On-chain Bitcoin Payment"
    : "⚡ Lightning Network Payment";

    return (
    <Dialog open={isOpen} onClose={handleClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700, pr: 6 }}>
        {title}
        <IconButton onClick={handleClose} sx={{ position: "absolute", right: 8, top: 8 }}>
          <CloseIcon />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        {/* Booking details */}
        <Alert icon={<EventAvailableIcon />} severity="info" sx={{ mb: 3 }}>
          <Typography variant="subtitle2" sx={{ fontWeight:700 }}>Booking Details</Typography>
          <Typography variant="body2" color="text.secondary">{bookingWhen}</Typography>
          <Typography variant="body2" color="text.secondary">Time: {timeSlotDisplay}</Typography>
        </Alert>

        {/* payment-choice */}
        {step === "payment-choice" && (
          <>
            <Typography align="center" sx={{ mb: 3, fontWeight:600 }}>Choose Booking Method</Typography>
            <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ justifyContent:"center" }}>
              <Card variant="outlined" sx={{ flex: 1, borderColor: "success.main" }}>
                <CardActionArea
                  disabled={!userId}
                  onClick={() => { setIsProBono(true); setStep("probono-entry"); }}
                  sx={{ height: "100%" }}
                >
                  <CardContent sx={{ textAlign: "center", p: 3 }}>
                    <VolunteerActivismIcon color="success" sx={{ fontSize: 48, mb: 1 }} />
                    <Typography variant="h6">🎁 Pro Bono Code</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      Book a free consultation with a pro bono code
                    </Typography>
                    <List dense sx={{ textAlign: "left" }}>
                      <ListItem disableGutters><ListItemText primary="✓ No payment required" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ Lawyer-provided code" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ One-time use code" /></ListItem>
                    </List>
                    {!userId && <Alert severity="warning" sx={{ mt: 1 }}>Login required to use pro bono codes</Alert>}
                  </CardContent>
                </CardActionArea>
              </Card>

              <Card variant="outlined" sx={{ flex: 1, borderColor: "warning.main" }}>
                <CardActionArea onClick={() => setStep("btcpay-method")} sx={{ height: "100%" }}>
                  <CardContent sx={{ textAlign: "center", p: 3 }}>
                    <CurrencyBitcoinIcon color="warning" sx={{ fontSize: 48, mb: 1 }} />
                    <Typography variant="h6">₿ BTCPay Server</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                      Pay using Bitcoin through BTCPay Server
                    </Typography>
                    <List dense sx={{ textAlign: "left" }}>
                      <ListItem disableGutters><ListItemText primary="✓ Self-hosted, no middleman" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ Secure hosted checkout" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ No processing fees" /></ListItem>
                    </List>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Stack>
            <Box  sx={{ textAlign:"center", mt: 3 }}>
              <Button variant="outlined" color="inherit" onClick={handleClose}>Cancel</Button>
            </Box>
          </>
        )}

        {/* btcpay-method */}
        {step === "btcpay-method" && (
          <>
            <Typography align="center" sx={{ mb: 3, fontWeight: 600 }}>Choose BTCPay Method</Typography>
            <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ justifyContent:"center" }}>
              <Card variant="outlined" sx={{ flex: 1, borderColor: "primary.main" }}>
                <CardActionArea onClick={() => { setIsProBono(false); setIsOnchain(false); setStep("terms"); }} sx={{ height: "100%" }}>
                  <CardContent sx={{ textAlign: "center", p: 3 }}>
                    <BoltIcon color="warning" sx={{ fontSize: 48, mb: 1 }} />
                    <Typography variant="h6">⚡ Off-Chain (Lightning)</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Pay via the Lightning Network</Typography>
                    <List dense sx={{ textAlign: "left" }}>
                      <ListItem disableGutters><ListItemText primary="✓ Instant confirmation" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ Low fees" /></ListItem>
                    </List>
                  </CardContent>
                </CardActionArea>
              </Card>

              <Card variant="outlined" sx={{ flex: 1, borderColor: "warning.main" }}>
                <CardActionArea onClick={() => { setIsProBono(false); setIsOnchain(true); setStep("terms"); }} sx={{ height: "100%" }}>
                  <CardContent sx={{ textAlign: "center", p: 3 }}>
                    <CurrencyBitcoinIcon color="warning" sx={{ fontSize: 48, mb: 1 }} />
                    <Typography variant="h6">₿ On-Chain</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Pay to a unique Bitcoin address</Typography>
                    <List dense sx={{ textAlign: "left" }}>
                      <ListItem disableGutters><ListItemText primary="✓ Unique address per booking" /></ListItem>
                      <ListItem disableGutters><ListItemText primary="✓ 24-hour payment window" /></ListItem>
                    </List>
                  </CardContent>
                </CardActionArea>
              </Card>
            </Stack>
            <Box sx={{ textAlign:"center", mt: 3 }}>
              <Button variant="outlined" color="inherit" onClick={() => setStep("payment-choice")}>Back to Options</Button>
            </Box>
          </>
        )}

        {/* terms (platform fee removed) */}
        {step === "terms" && (
          <>
            <Alert severity="info" sx={{ mb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight:700 }}>Consultation Agreement</Typography>
              <Typography variant="body2">Please review before continuing to the secure checkout.</Typography>
            </Alert>
            <Card variant="outlined" sx={{ mb: 2 }}>
              <CardContent>
                <List dense>
                  <ListItem disableGutters><ListItemText primary="You'll be redirected to BTCPay's secure checkout to complete payment." /></ListItem>
                  <ListItem disableGutters><ListItemText primary="The consultation fee is paid directly to the lawyer — no platform fee." /></ListItem>
                  <ListItem disableGutters><ListItemText primary="Ensure you're available at the scheduled time; no-shows are not credited." /></ListItem>
                </List>
              </CardContent>
            </Card>
            <FormControlLabel
              control={<Checkbox checked={agreeToTerms} onChange={(e) => setAgreeToTerms(e.target.checked)} />}
              label="I agree to the consultation terms and wish to proceed to payment."
              sx={{ mb: 2 }}
            />
            <Stack spacing={1}>
              <Button variant="contained" size="large" disabled={!agreeToTerms} onClick={handleProceedToPayment}>
                {agreeToTerms ? "✓ I Agree — Proceed to Payment" : "Please Accept Terms to Continue"}
              </Button>
              <Button variant="outlined" color="inherit" onClick={() => setStep("btcpay-method")}>
                Choose a different method
              </Button>
            </Stack>
          </>
        )}

        {/* probono-entry */}
        {step === "probono-entry" && (
          <>
            <Alert severity="success" sx={{ mb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight:700 }}>🎁 Pro Bono Consultation</Typography>
              <Typography variant="body2">
                Enter the 64-character code from your lawyer. Valid for the current month, one booking per month across all lawyers.
              </Typography>
            </Alert>
            <TextField
              fullWidth
              label="Pro Bono Code"
              placeholder="Enter 64-character code"
              value={proBonoCode}
              onChange={(e) => { setProBonoCode(e.target.value); setErrorMessage(""); }}
              slotProps={{ htmlInput: { maxLength: 64, style: { fontFamily: "monospace", fontSize: "0.85rem" } } }}
              disabled={verifying}
              helperText="Must be exactly 64 hexadecimal characters (0-9, a-f)"
              sx={{ mb: 2 }}
            />
            {errorMessage && <Alert severity="error" sx={{ mb: 2, whiteSpace: "pre-line" }}>{errorMessage}</Alert>}
            <Stack spacing={1}>
              <Button
                variant="contained" color="success"
                disabled={verifying || proBonoCode.trim().length !== 64}
                onClick={validateMonthlyProBonoCode}
                startIcon={verifying ? <CircularProgress size={18} color="inherit" /> : undefined}
              >
                {verifying ? "Validating..." : "Validate & Book Appointment"}
              </Button>
              <Button variant="outlined" color="inherit" disabled={verifying} onClick={() => setStep("payment-choice")}>
                Back to Options
              </Button>
            </Stack>
          </>
        )}

        {/* redirecting */}
        {step === "redirecting" && (
          <Box sx={{ textAlign: "center", py: 5 }}>
            <CircularProgress sx={{ mb: 2 }} />
            <Typography color="text.secondary">Redirecting to secure checkout…</Typography>
          </Box>
        )}

        {/* success (Pro Bono) */}
        {step === "success" && (
          <Box sx={{ textAlign: "center", py: 4 }}>
            <CheckCircleIcon color="success" sx={{ fontSize: 64, mb: 1 }} />
            <Typography variant="h6" color="success.main" sx={{ mb: 2, fontWeight:700  }}>
              🎁 Pro Bono Booking Confirmed!
            </Typography>
            <Alert severity="success" sx={{ textAlign: "left" }}>{successMessage}</Alert>
          </Box>
        )}

        {/* error */}
        {step === "error" && (
          <Box sx={{ textAlign: "center", py: 4 }}>
            <ErrorIcon color="error" sx={{ fontSize: 64, mb: 1 }} />
            <Typography variant="h6" color="error" sx={{ mb: 1 }}>Error</Typography>
            <Typography color="text.secondary" sx={{ whiteSpace: "pre-line", mb: 3 }}>{errorMessage}</Typography>
            <Divider sx={{ mb: 2 }} />
            <Stack spacing={1}>
              <Button variant="contained" onClick={() => { if (isProBono) setStep("probono-entry"); else startCheckout(isOnchain); }}>
                Try Again
              </Button>
              <Button variant="outlined" color="inherit" onClick={handleClose}>Close</Button>
            </Stack>
          </Box>
        )}
      </DialogContent>
    </Dialog>
  );
}

