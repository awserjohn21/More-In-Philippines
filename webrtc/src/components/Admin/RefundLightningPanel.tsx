// Shows a lawyer how to pay back an older Lightning booking: an invoice on the client's wallet to
// pay, then a box for the payment preimage that proves it. This runs when the lawyer opens a refund
// notification and lands on the booking page. They would report an invoice that never appears,
// "hasn't saved a Lightning address yet", or a refund that will not close.
import { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, InputAdornment, Stack, TextField, Typography,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import { paywallFetch } from "../Utils/paywallClient";
import { showAlert } from "../Utils/AlertContext";
import type { RelayedRefund } from "./RefundPayPanel";

interface MintedInvoice {
  bolt11: string;
  qr_svg: string;
  verification_method: string | null;
  amount_sats: number;
}

/** Only the LUD-21 and NIP-57 tiers can be polled — the preimage tier's `/check` always reports
 *  unsettled by design (paywall refund.rs's `_ => false` arm), so polling it would spin
 *  forever. That tier settles solely through the preimage box below. */
const POLL_MS = 4000;
const MAX_POLLS = 150;

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <TextField
      label={label}
      value={value}
      fullWidth
      size="small"
      onClick={() => {
        navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      title="Click to copy"
      sx={{ cursor: "pointer", "& .MuiInputBase-root, & input": { cursor: "pointer" } }}
      slotProps={{
        htmlInput: {
          readOnly: true,
          style: { fontFamily: "monospace", fontSize: "0.72rem", cursor: "pointer" },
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
  );
}

/**
 * The lawyer's side of a Lightning refund that is not paid by hand (`relayed: false`).
 *
 * The platform never held the original payment, so this brokers rather than transfers: it mints a
 * BOLT11 against the CLIENT's lightning address for the lawyer to pay, then confirms settlement.
 * The client is told the refund was sent only when that can be proven (LUD-21 verify or a matching
 * preimage), never on the lawyer's unverified word.
 */
export default function RefundLightningPanel({
  refund,
  clientName,
  onSettled,
}: {
  refund: RelayedRefund;
  clientName: string;
  onSettled: (refund: RelayedRefund) => void;
}) {
  const settledAlready = refund.status === "settled";
  const [minting, setMinting] = useState(false);
  const [invoice, setInvoice] = useState<MintedInvoice | null>(null);
  // Terminal: with no invoice there is nothing to verify, so nothing is announced to the client.
  const [mintError, setMintError] = useState<{ code: string; message: string } | null>(null);
  const [preimage, setPreimage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [preimageError, setPreimageError] = useState("");
  const settledRef = useRef(false);
  // Mint once per refund, and keep its answer while the panel is mounted. A per-run `cancelled`
  // flag lost the answer under StrictMode: the first run's cleanup cancelled the only request, and
  // this guard stopped the second run from sending another, so "Minting…" never went away.
  const mintStartedForIdRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // The booking page re-renders on every live booking change; a ref keeps those from tearing down
  // the mint and poll effects mid-flight.
  const onSettledRef = useRef(onSettled);
  useEffect(() => { onSettledRef.current = onSettled; }, [onSettled]);

  const announceSettled = (amountSats: number) => {
    if (settledRef.current) return;
    settledRef.current = true;
    // The client's bell notification (refund_settled) is written by the paywall when it settles.
    showAlert(`Refund of ${amountSats.toLocaleString("en-US")} sats confirmed. The client has been notified.`, "success");
    onSettledRef.current({ ...refund, status: "settled" });
  };
  const announceRef = useRef(announceSettled);
  useEffect(() => { announceRef.current = announceSettled; });

  useEffect(() => {
    if (settledAlready || mintStartedForIdRef.current === refund.id) return;
    mintStartedForIdRef.current = refund.id;
    setMinting(true);
    paywallFetch(`/refund/${refund.id}/mint`, { method: "POST" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!mountedRef.current) return;
        if (res.ok) {
          if (data.status === "settled") {
            announceRef.current(refund.amount_sats);
            return;
          }
          setInvoice({
            bolt11: data.bolt11,
            qr_svg: data.qr_svg ?? "",
            verification_method: data.verification_method ?? null,
            amount_sats: data.amount_sats ?? refund.amount_sats,
          });
        } else {
          setMintError({ code: data.code ?? "REFUND_MINT_FAILED", message: data.error ?? "Could not mint a refund invoice." });
        }
      })
      .catch((e) => { if (mountedRef.current) setMintError({ code: "REFUND_MINT_FAILED", message: String(e) }); })
      .finally(() => { if (mountedRef.current) setMinting(false); });
  }, [refund.id, refund.amount_sats, settledAlready]);

  useEffect(() => {
    if (!invoice || (invoice.verification_method !== "lud21" && invoice.verification_method !== "nip57")) return;
    let polls = 0;
    const interval = setInterval(async () => {
      if (polls++ >= MAX_POLLS) { clearInterval(interval); return; }
      try {
        const res = await paywallFetch(`/refund/${refund.id}/check`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "settled") {
          clearInterval(interval);
          announceRef.current(invoice.amount_sats);
        }
      } catch {
        // Transient network/relay error — the next tick retries.
      }
    }, POLL_MS);
    return () => clearInterval(interval);
  }, [invoice, refund.id]);

  const submitPreimage = async () => {
    if (!preimage.trim()) return;
    setConfirming(true);
    setPreimageError("");
    try {
      const res = await paywallFetch(`/refund/${refund.id}/confirm-preimage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preimage: preimage.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === "settled") {
        announceSettled(invoice?.amount_sats ?? refund.amount_sats);
      } else {
        setPreimageError(data.error ?? "Could not confirm that preimage.");
      }
    } catch (e) {
      setPreimageError(String(e));
    } finally {
      setConfirming(false);
    }
  };

  const sats = refund.amount_sats.toLocaleString("en-US");

  if (settledAlready) {
    return <Alert severity="success">Refund of {sats} sats sent. {clientName} has been told.</Alert>;
  }

  if (minting) {
    return (
      <Stack spacing={1} sx={{ alignItems: "center", py: 3 }}>
        <CircularProgress size={28} />
        <Typography variant="caption" color="text.secondary">Minting an invoice on the client's wallet…</Typography>
      </Stack>
    );
  }

  if (mintError) {
    return (
      <Stack spacing={2}>
        {mintError.code === "REFUND_NO_DESTINATION" ? (
          <Alert severity="warning">
            {clientName} hasn&apos;t saved a Lightning address yet. Ask them to add one in their wallet
            settings, then open this booking again.
          </Alert>
        ) : (
          <Alert severity="warning">Couldn&apos;t mint an invoice on the client&apos;s wallet ({mintError.message}).</Alert>
        )}
        <Alert severity="info" sx={{ fontSize: "0.8rem" }}>
          Because no invoice was minted, this refund can&apos;t be verified automatically. It stays open,
          and the client isn&apos;t told it was sent.
        </Alert>
      </Stack>
    );
  }

  if (!invoice) return null;

  return (
    <Stack spacing={2}>
      <Typography variant="subtitle2">
        Refund owed to {clientName}: <strong>{invoice.amount_sats.toLocaleString("en-US")} sats</strong>
      </Typography>

      <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 2, textAlign: "center" }}>
        {invoice.qr_svg
          ? <div dangerouslySetInnerHTML={{ __html: invoice.qr_svg }} />
          : <Alert severity="warning">QR unavailable — use the invoice string or "Open in wallet".</Alert>}
      </Box>

      <CopyField label="Refund invoice — click to copy" value={invoice.bolt11} />

      <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={`lightning:${invoice.bolt11}`}>
        Open in wallet
      </Button>

      {invoice.verification_method === "lud21" ? (
        <Alert severity="info" icon={<CircularProgress size={16} />} sx={{ fontSize: "0.8rem" }}>
          Watching the client's wallet for settlement — this closes itself once the refund lands, and
          the client is notified automatically.
        </Alert>
      ) : (
        <Alert severity="info" sx={{ fontSize: "0.8rem" }}>
          The client's wallet can't be polled for settlement, so paste the payment preimage your
          wallet returns to confirm it.
        </Alert>
      )}

      <Stack spacing={1}>
        <TextField
          label="Payment preimage (hex) — already paid it?"
          value={preimage}
          onChange={(e) => setPreimage(e.target.value)}
          size="small"
          fullWidth
          slotProps={{ htmlInput: { style: { fontFamily: "monospace", fontSize: "0.72rem" } } }}
        />
        {preimageError && <Alert severity="warning" sx={{ fontSize: "0.8rem" }}>{preimageError}</Alert>}
        <Button
          variant="contained"
          onClick={submitPreimage}
          disabled={confirming || !preimage.trim()}
          startIcon={confirming ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          {confirming ? "Confirming…" : "Confirm refund with preimage"}
        </Button>
      </Stack>
    </Stack>
  );
}
