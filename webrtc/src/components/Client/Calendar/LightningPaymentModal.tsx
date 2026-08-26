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
import ImageIcon from "@mui/icons-material/Image";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import InsertDriveFileIcon from "@mui/icons-material/InsertDriveFile";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { paywallFetch } from "../../Utils/paywallClient";

interface PresignedUploadResponse {
  upload_url: string;
  file_key: string;
}

function fileTypeIcon(fileType: string) {
  if (fileType === "application/pdf") return <PictureAsPdfIcon color="action" />;
  if (fileType.startsWith("image/")) return <ImageIcon color="action" />;
  return <InsertDriveFileIcon color="action" />;
}

/** Read-only horizontal preview of the currently-selected proof file: an icon for its
 * type plus its name, or "No file selected". Does not open the file picker itself —
 * pair it with the existing upload Button. */
function ProofFilePreview({ file, uploading }: { file: File | null; uploading: boolean }) {
  return (
    <Box sx={{
      display: "flex", alignItems: "center", gap: 1.5, px: 1.5, py: 3,
      border: 1, borderColor: "divider", borderRadius: 1,
    }}>
      {uploading ? <CircularProgress size={20} /> : file ? fileTypeIcon(file.type) : <UploadFileIcon color="disabled" fontSize="large" />}
      <Typography variant="body2" color={file ? "text.primary" : "text.secondary"} noWrap sx={{ flexGrow: 1, minWidth: 0 }}>
        {uploading ? "Uploading…" : file ? file.name : "No file selected"}
      </Typography>
    </Box>
  );
}

/** Uploads a payment-proof screenshot via the presigned upload flow — always goes to
 * the platform's managed cloud storage, never a user-configurable Blossom server. */
async function uploadPaymentProof(file: File): Promise<string> {
  const fileType = file.type || "image/jpeg";
  const uploadRes = await api.post<PresignedUploadResponse>("/api/payment_proof_upload", { file_type: fileType });
  await axios.put(uploadRes.data.upload_url, file, { headers: { "Content-Type": fileType } });
  return uploadRes.data.file_key;
}


export interface LightningInvoiceResponse {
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
  total_amount_sats: number;
  // Reusable BOLT12 offer, if the lawyer has one configured — a supplementary way to
  // pay, decoupled from payment_method's verification tier above.
  bolt12_offer: string | null;
  // QR for bolt12_offer above; shown as the primary QR when present.
  bolt12_qr_svg: string | null;
  // Lawyer's own wallet provider's public pay/zap page (e.g. https://getalby.com/name),
  // only set when the lawyer's lightning address is on an allowlisted domain. Payment
  // there settles outside MIL - Online entirely, so it can't be auto-verified — the UI
  // routes straight to manual proof review instead of polling.
  external_zap_url: string | null;
  // Display name of the provider above (e.g. "Alby"), for UI copy.
  external_zap_provider: string | null;
}



export interface Props {
  lawyerId: string;
  // When set, reopens directly into this cached invoice (from a prior generate-invoice
  // call) instead of minting a new one — generate-invoice has no lookup-by-id, so a
  // page reload must resume from what was already persisted, not re-fetch.
  resumeInvoice?: { invoice: LightningInvoiceResponse; viewMode?: "bolt12" | "bolt11" | "zap" };
  // Fires whenever the invoice/bolt11/bolt12/zap sub-view changes, so the parent can
  // persist it — a reload should resume into the same sub-view the client left off on.
  onViewModeChange?: (mode: "bolt12" | "bolt11" | "zap") => void;
  onInvoiceCreated: (invoiceId: number, paymentMethod: string, lightningPaymentHash: string, invoice: LightningInvoiceResponse) => void, // parent persists pendingPayment with this id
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
  lawyerId, resumeInvoice, onViewModeChange, onInvoiceCreated, onPaid, onProofSubmitted, onOfferPaid, onError, onBack,
}: Props ) {
  const [inv, setInv] = useState<LightningInvoiceResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const [preimage, setPreimage] = useState("");
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [offerCopied, setOfferCopied] = useState(false);
  const [checkingOffer, setCheckingOffer] = useState(false);
  const [offerError, setOfferError] = useState<string | null>(null);
  // Which QR/flow is primary: BOLT12 offer (default, when the lawyer has one), BOLT11
  // (the fallback a client can switch to via "Not working? Pay with BOLT11 instead"), or
  // "zap" — the lawyer's own wallet provider's public pay page, opened externally.
  const [viewMode, setViewMode] = useState<"bolt12" | "bolt11" | "zap">("bolt12");

  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const paidRef = useRef(false);
  // Caches the in-flight generate-invoice request so StrictMode's double-invoked
  // effect (dev) reuses ONE request instead of firing a duplicate that trips the
  // paywall's per-wallet cooldown (429).
  const invoiceReqRef = useRef<Promise<LightningInvoiceResponse> | null>(null);
  const stopPoll = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };

  const checkOnce = useCallback(async (invoiceId: number) => {
    const res = await paywallFetch(`/check-payment?invoice_id=${invoiceId}`);
    const data = await res.json();
    if (data.paid === true && !paidRef.current) { paidRef.current = true; stopPoll(); onPaid(invoiceId); }
    else if (data.expired === true) { stopPoll(); onError("This Lightning invoice expired. Please start again."); }
  }, [onPaid, onError]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Resuming a reload: reopen against the invoice already cached in pendingPayment,
        // never re-mint one — generate-invoice has no lookup-by-id, so calling it again
        // here would create a brand-new, unrelated invoice.
        if (resumeInvoice) {
          const data = resumeInvoice.invoice;
          setInv(data);
          setViewMode(resumeInvoice.viewMode ?? (!data.bolt11 && !data.bolt12_offer && data.external_zap_url ? "zap" : "bolt12"));
          if (data.bolt11 || data.address) {
            pollRef.current = setInterval(() => checkOnce(data.id).catch(() => {}), POLL_MS);
          }
          return;
        }
        // Dedupe: create the request once; both StrictMode invocations await it.
        if (!invoiceReqRef.current) {
          invoiceReqRef.current = (async () => {
            const res = await paywallFetch(`/generate-invoice?lawyer_id=${lawyerId}`);
            if (!res.ok) throw new Error((await res.json()).error || "Failed to create invoice");
            return res.json() as Promise<LightningInvoiceResponse>;
          })();
        }
        const data = await invoiceReqRef.current;
        if (cancelled) return;
        setInv(data);
        // No bolt11/bolt12 could be auto-mintable for this wallet at all — the zap page
        // (if the lawyer's lud16 address has one) is the only option left, so load
        // straight into it instead of a bolt11/bolt12 view that has nothing to show.
        if (!data.bolt11 && !data.bolt12_offer && data.external_zap_url) setViewMode("zap");
        onInvoiceCreated(data.id, data.payment_method, data.lightning_payment_hash, data);   // let parent persist booking context + this id
        // Nothing to auto-poll when there's no bolt11/address at all (external_zap_only).
        if (data.bolt11 || data.address) {
          pollRef.current = setInterval(() => checkOnce(data.id).catch(() => {}), POLL_MS);
        }
      } catch (e) {
        invoiceReqRef.current = null;   // genuine failure — allow a fresh retry next mount
        if (!cancelled) onError(e instanceof Error ? e.message : "Failed to create invoice");
      }
    })();
    return () => { cancelled = true; stopPoll(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lawyerId, checkOnce, onError, onInvoiceCreated]);

  // Report sub-view changes so the parent can persist which one to resume into.
  useEffect(() => { onViewModeChange?.(viewMode); }, [viewMode, onViewModeChange]);

  // Resuming into BOLT12: unlike bolt11/bolt12's own poll, a BOLT12-offer payment is
  // never auto-detected — even in the normal, non-reload flow the client has to click
  // "I've paid via the offer — check now" themselves. On resume, try it once
  // automatically so a reload doesn't cost the client a payment they already made and
  // just hadn't clicked to confirm yet.
  const autoOfferCheckRef = useRef(false);
  useEffect(() => {
    if (!resumeInvoice || !inv || autoOfferCheckRef.current) return;
    if (viewMode !== "bolt12" || !inv.bolt12_offer) return;
    autoOfferCheckRef.current = true;
    void confirmOfferPayment();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeInvoice, inv, viewMode]);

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
      const res = await paywallFetch("/confirm-manual-payment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoice_id: inv.id, preimage: preimage.trim() }),
      });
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
      const res = await paywallFetch(`/confirm-offer-payment?invoice_id=${inv.id}`);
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
    setProofFile(file);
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
        <Typography variant="subtitle2" align="center">
          Consultation fee: {inv.total_amount_sats.toLocaleString()} sats
        </Typography>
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
            <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={inv.checkout_url} target="_blank" rel="noopener noreferrer" sx={{ textTransform: "none" }}>
              Open payment page
            </Button>
          )}
          <Button variant="contained" onClick={manualCheck} disabled={checking}
            startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}
            sx={{ textTransform: "none", fontWeight: 600 }}>
            {checking ? "Checking…" : "I've paid — check now"}
          </Button>
          <Button onClick={() => { stopPoll(); onBack(); }} sx={{ textTransform: "none" }}>← Back</Button>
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
  const hasBolt12 = Boolean(inv.bolt12_offer && inv.bolt12_qr_svg);
  const showBolt12 = hasBolt12 && viewMode === "bolt12";
  const hasZap = Boolean(inv.external_zap_url && inv.external_zap_provider);

  // Zap view: the lawyer's own wallet provider hosts a public pay page (e.g.
  // getalby.com/name). Payment there settles entirely outside MIL - Online, so unlike
  // the bolt11/bolt12 views above there's nothing to auto-poll or preimage-check —
  // this reuses the manual screenshot-proof UI only (same handleProofFileChange /
  // uploadPaymentProof / onProofSubmitted as the lud16_manual_confirm tier).
  if (hasZap && viewMode === "zap") {
    return (
      <Stack spacing={2}>
        <Alert severity="warning">
          This opens {inv.external_zap_provider}&apos;s own payment page in a new tab — payment
          happens outside MIL - Online and can&apos;t be verified automatically. After paying,
          come back here and upload a screenshot so the lawyer can confirm your booking.
        </Alert>
        <Typography variant="subtitle2">
          Consultation fee: <strong>{inv.total_amount_sats.toLocaleString()} sats</strong>
        </Typography>
        <Button variant="contained" startIcon={<OpenInNewIcon />} component="a"
          href={inv.external_zap_url!} target="_blank" rel="noopener noreferrer">
          Open {inv.external_zap_provider} to pay
        </Button>

        <Divider></Divider>
        <Typography variant="subtitle1"><strong>Payment Proof</strong></Typography>
        {proofError && <Alert severity="error">{proofError}</Alert>}
        <ProofFilePreview file={proofFile} uploading={uploadingProof} />
        <Button variant="outlined" color="warning" component="label" disabled={uploadingProof}
          startIcon={uploadingProof ? <CircularProgress size={16} color="inherit" /> : <UploadFileIcon />}>
          {uploadingProof ? "Uploading…" : proofFile ? "Change payment screenshot" : "Upload payment screenshot"}
          <input type="file" accept="image/*" hidden onChange={handleProofFileChange} />
        </Button>

        {Boolean(inv.bolt11 || hasBolt12) && (
          <>
            <Divider>or</Divider>
            <Button variant="outlined" color="inherit" size="small"
              onClick={() => setViewMode(hasBolt12 ? "bolt12" : "bolt11")}>
              Pay with invoice payment instead
            </Button>
          </>
        )}
        <Button variant="text" color="inherit" onClick={() => { stopPoll(); onBack(); }}>Back</Button>
      </Stack>
    );
  }

  return (
      <Stack spacing={2}>
      {showBolt12 ? (
        <Alert severity="info">Scan with a BOLT12-compatible wallet, or open the offer in your wallet.</Alert>
      ) : isManualConfirm ? (
        <Alert severity="warning">
          Pay the invoice below, then paste the payment preimage from your wallet to confirm.
          Most wallets show it after a payment completes (e.g. LND's "payment details" screen,
          or an "advanced" view in Alby/Zeus).
        </Alert>
      ) : (
        <Alert severity="info">Scan with any Lightning wallet, or open the invoice in your wallet.</Alert>
      )}

      <Typography variant="subtitle2">
        Consultation fee: <strong>{inv.total_amount_sats.toLocaleString()} sats</strong>
      </Typography>
      {showBolt12 && (
        <Typography variant="caption"> Enter this amount in your wallet when paying via the offer</Typography>
      )}

      <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 2, textAlign: "center" }}>
        {showBolt12
          ? <div dangerouslySetInnerHTML={{ __html: inv.bolt12_qr_svg! }} />
          : inv.qr_svg
            ? <div dangerouslySetInnerHTML={{ __html: inv.qr_svg }} />
            : <Alert severity="warning">QR unavailable — use the invoice string or "Open in wallet".</Alert>}
      </Box>
      {showBolt12 ? (
        <TextField
          label="BOLT12 offer — click to copy" value={inv.bolt12_offer!} fullWidth size="small"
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
      ) : (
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
      )}
      <Stack spacing={1}>
        <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a"
          href={showBolt12 ? `lightning:${inv.bolt12_offer}` : `lightning:${inv.bolt11}`}>
          Open in wallet
        </Button>
        {showBolt12 ? (
          <>
            {offerError && <Alert severity="warning" sx={{ fontSize: "0.85rem" }}>{offerError}</Alert>}
            <Button variant="contained" onClick={confirmOfferPayment} disabled={checkingOffer}
              startIcon={checkingOffer ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
              {checkingOffer ? "Checking…" : "I've paid via the offer — check now"}
            </Button>
          </>
        ) : isManualConfirm ? (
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
            <ProofFilePreview file={proofFile} uploading={uploadingProof} />
        <Button variant="outlined" color="warning" component="label" disabled={uploadingProof}
          startIcon={uploadingProof ? <CircularProgress size={16} color="inherit" /> : <UploadFileIcon />}>
          {uploadingProof ? "Uploading…" : proofFile ? "Change payment screenshot" : "Upload payment screenshot"}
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

        {(hasBolt12 || hasZap) && (
          <>
          <Divider>or</Divider>
          <Stack direction="row" spacing={1} sx={{width: "100%"}}>
            {hasBolt12 && (
                <Button variant="outlined" color="inherit" size="small"
                  sx={{ flex: 1, py: 2}}
                  onClick={() => setViewMode(showBolt12 ? "bolt11" : "bolt12")}>
                  {showBolt12 ? "Pay with BOLT11" : "Back to BOLT12 offer"}
                </Button>
            )}
            {hasZap && (
                <Button variant="contained" color="warning" size="small" sx={{ flex: 1, py: 2 }} onClick={() => setViewMode("zap")}>
                  pay manually via {inv.external_zap_provider} zap
                </Button>
            )}
            </Stack>
          </>
        )}


        <Button variant="text" color="inherit" onClick={() => { stopPoll(); onBack(); }}>Back</Button>
      </Stack>
    </Stack>
  );
}
