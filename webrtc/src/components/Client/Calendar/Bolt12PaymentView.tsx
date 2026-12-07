// Shows a client the Lightning invoice for a lawyer's offer and takes the receipt their wallet
// gives after paying. When it fails, the receipt is refused with "This receipt doesn't match the
// invoice" and the booking stays unpaid. This runs when the client has picked Lightning offer
// and the invoice is made. A wallet that can't pay lni1 invoices can't pay it at all.
import { useState } from "react";
import { Box, Button, TextField, Typography } from "@mui/material";
import type { Bolt12Invoice } from "./pendingPayment";
import { PayLayout, AmountBlock, CopyField, Notice, formatDeadline, fieldLabelSx } from "./paymentScreenParts";
import { paywallFetch } from "../../Utils/paywallClient";

/** Waiting view for a Lightning offer invoice. MoreInLaw can't see the lawyer's node, so the
 * receipt the client pastes is the only proof of payment; the paywall checks it against the
 * invoice's payment hash. There is no "Open in wallet": no link scheme opens lni1 yet. */
export default function Bolt12PaymentView({ invoice, paymentId, expired = false, compact = false, footerBg, onPaid }: {
  invoice: Bolt12Invoice; paymentId: number; expired?: boolean; compact?: boolean; footerBg?: string;
  onPaid: (r: { paymentHash: string; amountSats: number }) => void;
}) {
  const [receipt, setReceipt] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const deadline = invoice.expiresAt ? formatDeadline(invoice.expiresAt) : null;

  const check = async () => {
    setChecking(true);
    setError(null);
    try {
      const res = await paywallFetch(`/submit-bolt12-receipt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_id: paymentId, preimage: receipt.trim() }),
      });
      const body = await res.json();
      if (res.ok && body.paid === true) {
        onPaid({ paymentHash: body.payment_hash, amountSats: body.amount_sats });
        return;
      }
      setError(body.error || "The receipt couldn't be checked. Try again.");
    } catch {
      setError("The receipt couldn't be checked. Try again.");
    } finally {
      setChecking(false);
    }
  };

  const checkButton = (
    <Button variant="contained" fullWidth={compact} onClick={() => void check()} disabled={checking || !receipt.trim()} sx={{ minHeight: 48, textTransform: "none" }}>
      {checking ? "Checking…" : "Check receipt"}
    </Button>
  );
  const walletNote = compact
    ? "Needs a Lightning Fork wallet that takes lni1 invoices."
    : "Pay it in a Lightning Fork wallet that takes lni1 invoices, such as the Lightning Fork dashboard (Send). It goes straight to the lawyer's own node.";

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, textAlign: "left" }}>
      <PayLayout
        compact={compact}
        footerBg={footerBg}
        qrSvg={invoice.qrSvg}
        qrCaption="Scan with a Lightning Fork wallet"
        footer={compact ? checkButton : undefined}
        lead={
          <>
            <AmountBlock
              label="You pay"
              sats={invoice.amountSats}
              sub={
                <Typography variant="body2" color="text.secondary">
                  {compact ? "The full fee, straight to the lawyer" : "The full consultation fee, straight to the lawyer"}
                </Typography>
              }
            />
            {compact && <Notice tone="info">{walletNote}</Notice>}
          </>
        }
      >
        <CopyField label="Lightning invoice (BOLT12)" value={invoice.invoice} copyLabel="Copy Lightning invoice" />
        {!compact && <Notice tone="info">{walletNote}</Notice>}

        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25 }}>
          <Typography component="h3" sx={{ ...fieldLabelSx, fontSize: 15, color: "text.primary" }}>Paste your receipt</Typography>
          {!compact && (
            <Typography variant="body2" color="text.secondary">
              After paying, your wallet shows a &quot;Proof of payment&quot; (64 characters). Copy it with the wallet&apos;s copy
              button and paste it here.
            </Typography>
          )}
          <TextField
            label="Payment receipt"
            value={receipt}
            onChange={(e) => { setReceipt(e.target.value); setError(null); }}
            size="small"
            fullWidth
            error={Boolean(error)}
            helperText={error ?? (compact ? undefined : "We check it against this invoice. Nothing is sent anywhere else.")}
            slotProps={{ htmlInput: { spellCheck: false, autoComplete: "off", style: { fontFamily: "monospace" } } }}
          />
          {!compact && <Box>{checkButton}</Box>}
        </Box>

        {expired
          ? <Notice tone="warning">This invoice has expired. If you already paid it, paste your receipt.</Notice>
          : deadline && <Notice tone="warning">This invoice expires at <strong>{deadline}</strong>.</Notice>}
      </PayLayout>
    </Box>
  );
}
