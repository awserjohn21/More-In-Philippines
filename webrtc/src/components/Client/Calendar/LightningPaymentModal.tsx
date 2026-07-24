// LightningPaymentModal.tsx
import { useState, useEffect, useRef, useCallback } from "react";
import {
  Box, Typography, Card,
  CardActionArea, CardContent, Button, Stack, Alert, TextField, Checkbox,
  FormControlLabel, CircularProgress, Divider, List, ListItem, ListItemText, InputAdornment
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import RefreshIcon from "@mui/icons-material/Refresh";
import BoltIcon from "@mui/icons-material/Bolt";
import CurrencyBitcoinIcon from "@mui/icons-material/CurrencyBitcoin";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import ErrorIcon from "@mui/icons-material/Error";
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";
import { persistPendingPayment, type PaymentMethod } from "./pendingPayment";


interface LightningInvoiceResponse {
  id: number;
  checkout_url: string,
  bolt11: string,
  qr_svg: string,
}



// --- Pending-invoice persistence ---
// A reload/network blip while a Lightning QR is on screen must not orphan the invoice —
// the client could pay it without the UI ever noticing. We persist just enough to
// rehydrate and resume polling; the invoice itself isn't re-generated, only re-watched.
const PENDING_INVOICE_KEY_PREFIX = "autodrafter.pendingInvoice.";

export interface Props {
  lawyerId: string;
  onInvoiceCreated: (invoiceId: number) => void, // parent persists pendingPayment with this id
  onPaid: (invoiceId: number) => void;            // → parent switches to 'return' view
  onError: (msg: string) => void;
  onBack: () => void;
}

const POLL_MS = 4000;

/** Modal for booking a slot: Lightning invoice (QR/verify) or Pro Bono code; fetches user, invoice, validates and books. */
export default function LightningPaymentModal({
  lawyerId, onInvoiceCreated, onPaid, onError, onBack,
}: Props ) {
  const [inv, setInv] = useState<LightningInvoiceResponse | null>(null);
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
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
        onInvoiceCreated(data.id);   // let parent persist booking context + this id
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

  if (!inv) {
    return (
      <Box sx={{ textAlign: "center", py: 6 }}>
        <CircularProgress sx={{ mb: 2 }} />
        <Typography color="text.secondary">Generating Lightning invoice…</Typography>
      </Box>
    );
  }
    return (

      <Stack spacing={2}>
      <Alert severity="info">Scan with any Lightning wallet, or open the invoice in your wallet.</Alert>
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
          // endAdornment belongs on the OutlinedInput (`input` slot), NOT the raw <input>
          // (`htmlInput`) — putting it there drops it and warns in the console.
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
        <Button variant="contained" onClick={manualCheck} disabled={checking}
          startIcon={checking ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}>
          {checking ? "Checking…" : "I've paid — check now"}
        </Button>
        <Button variant="text" color="inherit" onClick={() => { stopPoll(); onBack(); }}>Back</Button>
      </Stack>
    </Stack>
  );
}

