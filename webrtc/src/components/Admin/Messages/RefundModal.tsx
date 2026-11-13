// Lets a lawyer pay back a client whose paid booking was cancelled, from the Refund button in
// Messages. A refund paid by hand shows where to send it and "I have sent this refund"; an older
// Lightning refund shows an invoice to pay. This runs when the lawyer presses Refund. They would
// report "No refunds are owed", an invoice that never appears, or a refund that will not close.
import { useState, useEffect, useRef, useCallback } from "react";
import {
  Dialog, DialogTitle, DialogContent, DialogActions,
  Box, Stack, Button, Typography, TextField, InputAdornment,
  Alert, CircularProgress, List, ListItemButton, ListItemText,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import api, { extractApiError } from "../../Utils/apiClient";
import { paywallFetch } from "../../Utils/paywallClient";
import { showAlert } from "../../Utils/AlertContext";
import RefundPayPanel from "../RefundPayPanel";

/** Mirrors the Rust `OwedRefund` struct (structs/database.rs) — snake_case, no rename. */
interface OwedRefund {
  id: number;
  slot_id: number;
  amount_sats: number;
  status: string;
  original_rail: string;
  destination_lnaddr: string | null;
  verification_method: string | null;
  refund_bolt11: string | null;
  /** What the client pasted, for a hand-paid refund. */
  refund_destination: string | null;
  /** True when the lawyer pays by hand and marks it sent; such a refund is never minted
   *  (the paywall answers REFUND_WRONG_RAIL). */
  relayed: boolean;
  start_time: string | null;
}

interface MintedInvoice {
  bolt11: string;
  qr_svg: string;
  verification_method: string | null;
  amount_sats: number;
  destination_lnaddr: string | null;
}

/** Only the LUD-21 tier can be polled — the preimage tier's `/check` always reports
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
 * Pays out a cancelled booking's refund from the lawyer's own wallet.
 *
 * The platform never held the original payment (Lightning settles straight to the lawyer;
 * on-chain is forwarded within ~60s), so this brokers rather than transfers: it mints a
 * BOLT11 against the CLIENT's lightning address for the lawyer to pay, then confirms
 * settlement. Confirmation is the whole point of the flow — the client is told the refund
 * was sent only when we can actually prove it (LUD-21 verify or a matching preimage),
 * never on the lawyer's unverified word.
 *
 * A hand-paid refund (`relayed`, on-chain or XBTPay Lightning) is the exception: nothing is
 * minted: a Lightning refund closes on the lawyer's word and an on-chain one is followed on the
 * network, through `RefundPayPanel`.
 */
export default function RefundModal({
  open,
  onClose,
  peerNpub,
  clientName,
}: {
  open: boolean;
  onClose: () => void;
  peerNpub: string;
  clientName: string;
}) {
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState("");
  const [refunds, setRefunds] = useState<OwedRefund[]>([]);
  const [selected, setSelected] = useState<OwedRefund | null>(null);

  const [minting, setMinting] = useState(false);
  const [invoice, setInvoice] = useState<MintedInvoice | null>(null);
  // Set when minting can't produce an invoice. Both cases are terminal for this modal:
  // there is nothing to verify, so nothing is ever auto-announced to the client.
  const [mintError, setMintError] = useState<{ code: string; message: string } | null>(null);

  const [preimage, setPreimage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [preimageError, setPreimageError] = useState("");

  const settledRef = useRef(false);
  // Tracks which refund id a mint request has already been sent for. Using state
  // (`minting`) for this guard doesn't work: `setMinting(true)` inside the effect below
  // would itself flip a value the effect depends on, re-triggering the effect (cleanup +
  // rerun) before the fetch can possibly resolve — which marks the original, real fetch
  // `cancelled` within milliseconds every time, so its eventual (successful) response is
  // always discarded and `minting` never gets reset. A ref sidesteps that self-retrigger.
  const mintStartedForIdRef = useRef<number | null>(null);

  // ── load the refunds owed to this client ──────────────────────────────────
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setListError("");
    api.get<OwedRefund[]>(`/db_api/refunds/owed/${encodeURIComponent(peerNpub)}`)
      .then(({ data }) => {
        if (cancelled) return;
        setRefunds(data);
        // Auto-select the only one; otherwise let the lawyer pick which booking.
        if (data.length === 1) setSelected(data[0]);
      })
      .catch((err) => { if (!cancelled) setListError(extractApiError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, peerNpub]);

  // Reset everything on close so reopening never shows a previous client's invoice.
  useEffect(() => {
    if (open) return;
    setRefunds([]);
    setSelected(null);
    setInvoice(null);
    setMintError(null);
    setMinting(false);
    setPreimage("");
    setPreimageError("");
    settledRef.current = false;
    mintStartedForIdRef.current = null;
  }, [open]);

  const announceSettled = useCallback(async (amountSats: number) => {
    if (settledRef.current) return;
    settledRef.current = true;
    // The client's bell notification (refund_settled) is written by the paywall when it settles.
    showAlert(`Refund of ${amountSats.toLocaleString()} sats confirmed. The client has been notified.`, "success");
    onClose();
  }, [onClose]);

  // `announceSettled` is rebuilt whenever the parent passes a new `onClose` identity
  // (LawyerMessages re-renders often — chat polling, websocket ticks — and doesn't
  // memoize the callback it passes down). Reading it via a ref, instead of listing it
  // as a dependency below, keeps those unrelated re-renders from tearing down and
  // rebuilding the mint/poll effects mid-flight: a torn-down effect marks its in-flight
  // fetch `cancelled`, so a real, successful response arrives to a no-op `.then` and
  // `minting`/settlement-polling gets stuck forever even though the invoice minted fine.
  const announceSettledRef = useRef(announceSettled);
  useEffect(() => { announceSettledRef.current = announceSettled; }, [announceSettled]);

  // ── mint on selection ─────────────────────────────────────────────────────
  useEffect(() => {
    if (!open || !selected || selected.relayed || invoice || mintError) return;
    if (mintStartedForIdRef.current === selected.id) return;
    mintStartedForIdRef.current = selected.id;
    let cancelled = false;
    setMinting(true);
    paywallFetch(`/refund/${selected.id}/mint`, { method: "POST" })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok) {
          if (data.status === "settled") {
            void announceSettledRef.current(selected.amount_sats);
            return;
          }
          setInvoice({
            bolt11: data.bolt11,
            qr_svg: data.qr_svg ?? "",
            verification_method: data.verification_method ?? null,
            amount_sats: data.amount_sats ?? selected.amount_sats,
            destination_lnaddr: data.destination_lnaddr ?? selected.destination_lnaddr,
          });
        } else {
          setMintError({
            code: data.code ?? "REFUND_MINT_FAILED",
            message: data.error ?? "Could not mint a refund invoice.",
          });
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setMintError({ code: "REFUND_MINT_FAILED", message: String(e) });
        }
      })
      .finally(() => { if (!cancelled) setMinting(false); });
    return () => { cancelled = true; };
  }, [open, selected, invoice, mintError]);

  // ── poll for settlement (LUD-21 or NIP-57; preimage has no auto-check) ────
  useEffect(() => {
    if (
      !open ||
      !invoice ||
      (invoice.verification_method !== "lud21" && invoice.verification_method !== "nip57") ||
      !selected
    )
      return;
    let polls = 0;
    const interval = setInterval(async () => {
      if (polls++ >= MAX_POLLS) { clearInterval(interval); return; }
      try {
        const res = await paywallFetch(`/refund/${selected.id}/check`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === "settled") {
          clearInterval(interval);
          void announceSettledRef.current(invoice.amount_sats);
        }
      } catch {
        // Transient network/relay error — the next tick retries.
      }
    }, POLL_MS);
    return () => clearInterval(interval);
  }, [open, invoice, selected]);

  const submitPreimage = async () => {
    if (!selected || !preimage.trim()) return;
    setConfirming(true);
    setPreimageError("");
    try {
      const res = await paywallFetch(`/refund/${selected.id}/confirm-preimage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preimage: preimage.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === "settled") {
        void announceSettled(invoice?.amount_sats ?? selected.amount_sats);
      } else {
        setPreimageError(data.error ?? "Could not confirm that preimage.");
      }
    } catch (e) {
      setPreimageError(String(e));
    } finally {
      setConfirming(false);
    }
  };

  const renderBody = () => {
    if (loading) {
      return <Stack sx={{ alignItems: "center", py: 3 }}><CircularProgress size={28} /></Stack>;
    }
    if (listError) return <Alert severity="error">{listError}</Alert>;
    if (refunds.length === 0) {
      return <Alert severity="info">No refunds are owed to {clientName}.</Alert>;
    }

    // More than one cancelled booking awaiting a refund — pick which one.
    if (!selected) {
      return (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            {refunds.length} refunds are owed to {clientName}. Choose one to pay.
          </Typography>
          <List dense disablePadding>
            {refunds.map((r) => (
              <ListItemButton key={r.id} onClick={() => setSelected(r)} divider>
                <ListItemText
                  primary={`${r.amount_sats.toLocaleString()} sats`}
                  secondary={r.start_time
                    ? `Booking of ${new Date(r.start_time).toLocaleString()}`
                    : `Booking #${r.slot_id}`}
                />
              </ListItemButton>
            ))}
          </List>
        </>
      );
    }

    if (selected.relayed) {
      return (
        <RefundPayPanel
          refund={selected}
          clientName={clientName}
          startTime={selected.start_time}
          onClose={onClose}
          onSettled={(r) => {
            const sats = r.amount_sats.toLocaleString("en-US");
            showAlert(
              r.status === "settled"
                ? `Refund of ${sats} sats marked as sent. ${clientName} has been told.`
                : `Refund of ${sats} sats marked as paid. MoreInLaw will tell you both when it confirms.`,
              "success",
            );
            onClose();
          }}
        />
      );
    }

    if (minting) {
      return (
        <Stack spacing={1} sx={{ alignItems: "center", py: 3 }}>
          <CircularProgress size={28} />
          <Typography variant="caption" color="text.secondary">
            Minting an invoice on the client's wallet…
          </Typography>
        </Stack>
      );
    }

    // Nothing could be minted. Show whatever destination we do know so the lawyer can pay
    // out of band — but with no invoice there is no payment hash and no verify URL, so
    // settlement cannot be proven and nothing is announced to the client.
    if (mintError) {
      const lnaddr = selected.destination_lnaddr;
      return (
        <Stack spacing={2}>
          {mintError.code === "REFUND_NO_DESTINATION" || !lnaddr ? (
            <Alert severity="warning">
              Client wallet information not provided — {clientName} hasn't saved a Lightning
              address yet. Ask them to add one in their wallet settings, then reopen this.
            </Alert>
          ) : (
            <>
              <Alert severity="warning">
                Couldn't mint an invoice on the client's wallet ({mintError.message}). Pay this
                Lightning address directly instead.
              </Alert>
              <Typography variant="subtitle2">
                Refund owed: <strong>{selected.amount_sats.toLocaleString()} sats</strong>
              </Typography>
              <CopyField label="Client's Lightning address — click to copy" value={lnaddr} />
              <Button variant="outlined" startIcon={<OpenInNewIcon />} component="a" href={`lightning:${lnaddr}`}>
                Open in wallet
              </Button>
            </>
          )}
          <Alert severity="info" sx={{ fontSize: "0.8rem" }}>
            Because no invoice was minted, this refund can't be verified automatically — it
            stays open, and the client isn't told it was sent. Message them yourself once paid.
          </Alert>
        </Stack>
      );
    }

    if (!invoice) return null;

    return (
      <Stack spacing={2}>
        <Typography variant="subtitle2">
          Refund owed: <strong>{invoice.amount_sats.toLocaleString()} sats</strong>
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
            Watching the client's wallet for settlement — this closes itself once the refund
            lands, and the client is notified automatically.
          </Alert>
        ) : (
          <Alert severity="info" sx={{ fontSize: "0.8rem" }}>
            The client's wallet can't be polled for settlement, so paste the payment preimage
            your wallet returns to confirm it.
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
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>Refund {clientName}</DialogTitle>
      <DialogContent>{renderBody()}</DialogContent>
      {/* The hand-paid panel carries its own Close beside its actions, as one row. */}
      {!selected?.relayed && (
        <DialogActions>
          <Button onClick={onClose}>Close</Button>
        </DialogActions>
      )}
    </Dialog>
  );
}
