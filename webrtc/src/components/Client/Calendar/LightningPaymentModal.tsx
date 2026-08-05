// LightningPaymentModal.tsx
import { useState, useEffect, useRef, useCallback, type ChangeEvent } from "react";
import axios from "axios";
import {
  Box, Typography, Button, Stack, Alert, TextField,
  CircularProgress, Divider, InputAdornment
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import RefreshIcon from "@mui/icons-material/Refresh";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { useNostrState } from "../../States/NostrStates";
import { uploadMedia } from "../../Utils/mediaUpload";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

/** Uploads a payment-proof screenshot via the presigned S3 flow, same pattern as
 * uploadScreeningImage in src/components/Screening/screeningApi.ts. */
async function uploadPaymentProofS3(file: File): Promise<string> {
  const fileType = file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/pro_bono_upload", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, file, { headers: { "Content-Type": fileType } });
  return uploadRes.data.file_key;
}

/** Uploads a payment-proof screenshot to the user's configured media server (Blossom by default). */
async function uploadPaymentProof(file: File): Promise<string> {
  const { serverType } = useNostrState.getState();
  return serverType === "s3" ? uploadPaymentProofS3(file) : uploadMedia(file);
}


interface LightningInvoiceResponse {
  id: number;
  checkout_url: string,
  bolt11: string,
  qr_svg: string,
  // "lud21_direct": paid straight to the lawyer's Lightning wallet, auto-confirmed via
  // LUD-21 verify.
  // "lud16_manual_confirm": the lawyer's wallet minted a real BOLT11 but has no LUD-21
  // verify, so there's nothing to auto-poll — the client self-reports payment.
  // "lawyer_btcpay_lightning_fallback": the wallet couldn't even mint an invoice, so this
  // is a Lightning invoice minted on the lawyer's OWN BTCPay store instead (still BOLT11 +
  // QR, auto-confirmed by polling that store).
  // "lawyer_onchain_fallback": the lawyer's BTCPay store has no Lightning node either, so
  // this is an on-chain invoice on that same store. Never the platform's, in any case.
  payment_method: string,
  address: string,
  lightning_payment_hash: string;
  // Reusable BOLT12 offer, if the lawyer has one configured — a supplementary way to
  // pay, decoupled from payment_method's verification tier above.
  bolt12_offer: string | null;
}



export interface Props {
  lawyerId: string;
  onInvoiceCreated: (invoiceId: number, paymentMethod: string, lightningPaymentHash: string) => void, // parent persists pendingPayment with this id
  onPaid: (invoiceId: number) => void;            // → parent switches to 'return' view
  // Alternative to onPaid for lud16_manual_confirm: fires once a payment-proof screenshot
  // has uploaded successfully. Parent still switches to 'return' view, but the booking
  // lands awaiting lawyer review instead of an auto-confirmed payment.
  onProofSubmitted: (invoiceId: number, proofKey: string) => void;
  // Alternative to onPaid for a client who paid via the BOLT12 offer instead of the
  // invoice's own BOLT11. Parent must record this distinctly (payment_tier:
  // "nwc_offer_match") rather than reusing whatever tier the original invoice had —
  // it's a weaker, heuristic match that must not bypass lawyer review.
  onOfferPaid: (invoiceId: number) => void;
  onError: (msg: string) => void;
  onBack: () => void;
}

const POLL_MS = 4000;

/** Modal for booking a slot: Lightning invoice (QR/verify) or Pro Bono code; fetches user, invoice, validates and books. */
export default function LightningPaymentModal({
  lawyerId, onInvoiceCreated, onPaid, onProofSubmitted, onOfferPaid, onError, onBack,
}: Props ) {
  const [inv, setInv] = useState<LightningInvoiceResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preimage, setPreimage] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [offerCopied, setOfferCopied] = useState(false);
  const [checkingOffer, setCheckingOffer] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const paidRef = useRef(false);
  // Caches the in-flight generate-invoice request so StrictMode's double-invoked
  // effect (dev) reuses ONE request instead of firing a duplicate that trips the
  // paywall's per-wallet cooldown (429).
  const invoiceReqRef = useRef<Promise<LightningInvoiceResponse> | null>(null);
  const stopPoll = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };

  const checkOnce = useCallback(async (invoiceId: number) => {
    const res = await fetch(`${PAYWALL_SERVER_URL}/check-payment?invoice_id=${invoiceId}`);
    const data = await res.json();
    if (data.paid === true && !paidRef.current) { paidRef.current = true; stopPoll(); onPaid(invoiceId); }
    else if (data.expired === true) { stopPoll(); onError("This Lightning invoice expired. Please start again."); }
  }, [onPaid, onError]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Dedupe: create the request once; both StrictMode invocations await it.
        if (!invoiceReqRef.current) {
          invoiceReqRef.current = (async () => {
            const res = await fetch(`${PAYWALL_SERVER_URL}/generate-invoice?lawyer_id=${lawyerId}`);
            if (!res.ok) throw new Error((await res.json()).error || "Failed to create invoice");
            return res.json() as Promise<LightningInvoiceResponse>;
          })();
        }
        const data = await invoiceReqRef.current;
        if (cancelled) return;
        setInv(data);
        onInvoiceCreated(data.id, data.payment_method, data.lightning_payment_hash);   // let parent persist booking context + this id
        pollRef.current = setInterval(() => checkOnce(data.id).catch(() => {}), POLL_MS);
      } catch (e) {
        invoiceReqRef.current = null;   // genuine failure — allow a fresh retry next mount
        if (!cancelled) onError(e instanceof Error ? e.message : "Failed to create invoice");
      }
    })();
    return () => { cancelled = true; stopPoll(); };
  }, [lawyerId, checkOnce, onError, onInvoiceCreated]);

  const manualCheck = async () => {
    if (!inv) return;
    setChecking(true);
    try { await checkOnce(inv.id); } catch { /* transient */ } finally { setChecking(false); }
  };

  // Tier "lud16_manual_confirm": the lawyer's wallet has no LUD-21 verify and no BTCPay
  // invoice exists, so there's nothing the server can auto-poll — the client self-reports
  // having paid. Not cryptographically confirmed; the lawyer can still check their own
  // wallet's history and cancel the booking if the claim was false.
  const confirmManualPayment = async () => {
    if (!inv || !preimage.trim()) return;
    setChecking(true);
    setConfirmError(null);
    try {
      const res = await fetch(
        `${PAYWALL_SERVER_URL}/confirm-manual-payment?invoice_id=${inv.id}&preimage=${encodeURIComponent(preimage.trim())}`
      );
      const data = await res.json();
      if (res.ok && data.paid === true && !paidRef.current) {
        paidRef.current = true; stopPoll(); onPaid(inv.id);
      } else if (!res.ok) {
        setConfirmError(data.error || "Could not confirm payment. Check your preimage and try again.");
      }
    } catch {
      setConfirmError("Network error — please try again.");
    } finally {
      setChecking(false);
    }
  };

  // BOLT12 offer: best-effort confirmation via the lawyer's NWC connection (amount +
  // time-window heuristic match — see /confirm-offer-payment). Only works when the
  // lawyer has NWC configured; the caller falls back to the manual/screenshot UX
  // (already rendered below) if this reports no match.
  const confirmOfferPayment = async () => {
    if (!inv) return;
    setCheckingOffer(true);
    setOfferError(null);
    try {
      const res = await fetch(`${PAYWALL_SERVER_URL}/confirm-offer-payment?invoice_id=${inv.id}`);
      const data = await res.json();
      if (data.paid === true && !paidRef.current) {
        paidRef.current = true; stopPoll(); onOfferPaid(inv.id);
      } else {
        setOfferError(data.reason || "No matching payment found yet. Try again in a moment, or use the invoice above instead.");
      }
    } catch {
      setOfferError("Network error — please try again.");
    } finally {
      setCheckingOffer(false);
    }
  };

  // Alternative to confirmManualPayment for wallets (e.g. Wallet of Satoshi) that never
  // expose a preimage to the payer: upload a screenshot of the payment instead, and let
  // the lawyer review it via their existing booking Confirm/Decline action.
  const handleProofFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // allow re-selecting the same file later
    if (!inv || !file) return;
    setUploadingProof(true);
    setProofError(null);
    try {
      const proofKey = await uploadPaymentProof(file);
      onProofSubmitted(inv.id, proofKey);
    } catch (err) {
      setProofError(extractApiError(err));
    } finally {
      setUploadingProof(false);
    }
  };

  if (!inv) {
    return (
      <Box sx={{ textAlign: "center", py: 6 }}>
        <CircularProgress sx={{ mb: 2 }} />
        <Typography color="text.secondary">Generating invoice…</Typography>
      </Box>
    );
  }

  const isOnchainFallback = inv.payment_method === "lawyer_onchain_fallback";

  if (isOnchainFallback) {
    // The lawyer's Lightning wallet doesn't support LUD-21, so this settles on-chain on
    // the LAWYER'S OWN BTCPay store instead — never a platform-custodied invoice.
    return (
      <Stack spacing={2}>
        <Alert severity="info">
          This lawyer's wallet doesn't support instant Lightning confirmation, so pay this on-chain
          Bitcoin address instead — it goes directly to the lawyer, not through MIL - Online.
        </Alert>
        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 2, textAlign: "center" }}>
          {inv.qr_svg
            ? <div dangerouslySetInnerHTML={{ __html: inv.qr_svg }} />
            : <Alert severity="warning">QR unavailable — use the address below.</Alert>}
        </Box>
        <TextField
          label="Bitcoin Address — click to copy" value={inv.address} fullWidth size="small"
          onClick={() => { navigator.clipboard.writeText(inv.address); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
          title="Click to copy"
          sx={{ cursor: "pointer", "& .MuiInputBase-root, & input": { cursor: "pointer" } }}
          slotProps={{
            htmlInput: {
              readOnly: true, style: { fontFamily: "monospace", fontSize: "0.72rem", cursor: "pointer" },
            },
            input: {
              readOnly: true,
              endAdornment: (
                <InputAdornment position="end">
                  {copied ? <CheckCircleIcon color="success" /> : <ContentCopyIcon fontSize="small" color="action" />}
                </InputAdornment>
              ),
            },
          }}
        />
        <Stack spacing={1}>
          {inv.checkout_url && (
            <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={inv.checkout_url} target="_blank" rel="noopener noreferrer">
              Open payment page
            </Button>
          )}
          <Button variant="contained" onClick={manualCheck} disabled={checking}
            startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
            {checking ? "Checking…" : "I've paid — check now"}
          </Button>
          <Button variant="text" color="inherit" onClick={() => { stopPoll(); onBack(); }}>Back</Button>
        </Stack>
      </Stack>
    );
  }

  const isManualConfirm = inv.payment_method === "lud16_manual_confirm";
  // nip57_zap_verify auto-confirms via a relay-published zap receipt, but that receipt
  // can be slow/flaky to arrive from a custodial wallet's backend. Some wallets (e.g.
  // Wallet of Satoshi, under an "advanced" section) expose the payment preimage even
  // without full manual-confirm-tier support, so offer it here as a supplementary
  // alternative alongside the auto-check — not a replacement for it. Reuses the same
  // /confirm-manual-payment endpoint and confirmManualPayment() as lud16_manual_confirm:
  // that endpoint only checks verify_url/lawyer_invoice/user_payment_hash shape (which a
  // nip57_zap row already satisfies) and validates against lawyer_payment_hash, which
  // nip57_zap rows also set — no backend change needed.
  const isNip57Zap = inv.payment_method === "nip57_zap_verify";

  return (
      <Stack spacing={2}>
      {isManualConfirm ? (
        <Alert severity="warning">
          Pay the invoice below, then paste the payment preimage from your wallet to confirm.
          Most wallets show it after a payment completes (e.g. LND's "payment details" screen,
          or an "advanced" view in Alby/Zeus).
        </Alert>
      ) : (
        <Alert severity="info">Scan with any Lightning wallet, or open the invoice in your wallet.</Alert>
      )}

      <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 2, textAlign: "center" }}>
        {inv.qr_svg
          ? <div dangerouslySetInnerHTML={{ __html: inv.qr_svg }} />
          : <Alert severity="warning">QR unavailable — use the invoice string or "Open in wallet".</Alert>}
      </Box>
      <TextField
        label="Lightning Invoice — click to copy" value={inv.bolt11} fullWidth size="small"
        onClick={() => { navigator.clipboard.writeText(inv.bolt11); setCopied(true); setTimeout(() => setCopied(false), 1500); }}
        title="Click to copy"
        sx={{ cursor: "pointer", "& .MuiInputBase-root, & input": { cursor: "pointer" } }}
        slotProps={{
          htmlInput: {
            readOnly: true, style: { fontFamily: "monospace", fontSize: "0.72rem", cursor: "pointer" },
          },
          input: {
            readOnly: true,
            endAdornment: (
              <InputAdornment position="end">
                {copied ? <CheckCircleIcon color="success" /> : <ContentCopyIcon fontSize="small" color="action" />}
              </InputAdornment>
            ),
          },
        }}
      />
      <Stack spacing={1}>
        <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={`lightning:${inv.bolt11}`}>
          Open in wallet
        </Button>
        {isManualConfirm ? (
          <>
            <TextField
              label="Payment preimage (hex)" value={preimage} fullWidth size="small"
              onChange={(e) => setPreimage(e.target.value)}
              placeholder="64-character hex string from your wallet"
              sx={{ "& input": { fontFamily: "monospace", fontSize: "0.8rem" } }}
            />
            {confirmError && <Alert severity="error">{confirmError}</Alert>}
            <Button variant="contained" color="warning" onClick={confirmManualPayment}
              disabled={checking || !preimage.trim()}
              startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <CheckCircleIcon />}>
              {checking ? "Confirming…" : "I've paid — confirm"}
            </Button>

            <Divider>or</Divider>

            <Alert severity="info" sx={{ fontSize: "0.85rem" }}>
              No preimage in your wallet? (Wallet of Satoshi and similar apps never show
              one.) Upload a screenshot of the payment instead — the lawyer will review it
              and confirm your booking.
            </Alert>
            {proofError && <Alert severity="error">{proofError}</Alert>}
            <Button variant="outlined" color="warning" component="label" disabled={uploadingProof}
              startIcon={uploadingProof ? <CircularProgress size={16} color="inherit" /> : <UploadFileIcon />}>
              {uploadingProof ? "Uploading…" : "Upload payment screenshot"}
              <input type="file" accept="image/*" hidden onChange={handleProofFileChange} />
            </Button>
          </>
        ) : (
          <>
            <Button variant="contained" onClick={manualCheck} disabled={checking}
              startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
              {checking ? "Checking…" : "I've paid — check now"}
            </Button>

            {isNip57Zap && (
              <>
                <Divider>or</Divider>
                <Alert severity="info" sx={{ fontSize: "0.85rem" }}>
                  Verification runs automatically in the background, but if it's slow to
                  pick up your payment, some wallets (e.g. Wallet of Satoshi, under the
                  payment's "advanced" details) show a preimage you can paste here instead.
                </Alert>
                <TextField
                  label="Payment preimage (hex)" value={preimage} fullWidth size="small"
                  onChange={(e) => setPreimage(e.target.value)}
                  placeholder="64-character hex string from your wallet"
                  sx={{ "& input": { fontFamily: "monospace", fontSize: "0.8rem" } }}
                />
                {confirmError && <Alert severity="error">{confirmError}</Alert>}
                <Button variant="outlined" color="warning" onClick={confirmManualPayment}
                  disabled={checking || !preimage.trim()}
                  startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <CheckCircleIcon />}>
                  {checking ? "Confirming…" : "I've paid — confirm with preimage"}
                </Button>
              </>
            )}
          </>
        )}

        {inv.bolt12_offer && (
          <>
            <Divider>or pay via BOLT12 offer</Divider>
            <TextField
              label="BOLT12 offer — click to copy" value={inv.bolt12_offer} fullWidth size="small"
              onClick={() => { navigator.clipboard.writeText(inv.bolt12_offer!); setOfferCopied(true); setTimeout(() => setOfferCopied(false), 1500); }}
              title="Click to copy"
              sx={{ cursor: "pointer", "& .MuiInputBase-root, & input": { cursor: "pointer" } }}
              slotProps={{
                htmlInput: {
                  readOnly: true, style: { fontFamily: "monospace", fontSize: "0.72rem", cursor: "pointer" },
                },
                input: {
                  readOnly: true,
                  endAdornment: (
                    <InputAdornment position="end">
                      {offerCopied ? <CheckCircleIcon color="success" /> : <ContentCopyIcon fontSize="small" color="action" />}
                    </InputAdornment>
                  ),
                },
              }}
            />
            {offerError && <Alert severity="warning" sx={{ fontSize: "0.85rem" }}>{offerError}</Alert>}
            <Button variant="outlined" color="warning" onClick={confirmOfferPayment} disabled={checkingOffer}
              startIcon={checkingOffer ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
              {checkingOffer ? "Checking…" : "I've paid via the offer — check now"}
            </Button>
          </>
        )}

        <Button variant="text" color="inherit" onClick={() => { stopPoll(); onBack(); }}>Back</Button>
      </Stack>
    </Stack>
  );
}
