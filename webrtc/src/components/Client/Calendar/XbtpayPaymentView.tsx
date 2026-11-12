// Shows a client the QR code and details for paying a lawyer's XBTPay invoice over Lightning
// or on-chain, with the full fee. When it fails the client sees no code to scan. This runs
// when the client has picked XBTPay and the invoice is made, and while the payment is awaited.
// Paying from a regular Bitcoin wallet sends the wrong coin, so the payment is never seen.
import { useState } from "react";
import { Box, Typography } from "@mui/material";
import type { XbtpayInvoice } from "./pendingPayment";
import {
  PayLayout, AmountBlock, CopyField, OpenInWalletButton, MethodTabs, PaymentSteps, Notice, formatDeadline, type PayWay,
} from "./paymentScreenParts";

/** Waiting view for an XBTPay invoice. Lightning is the default when the invoice has it: it
 * confirms in seconds. The tabs only exist when both ways really are on the invoice. */
export default function XbtpayPaymentView({ invoice }: { invoice: XbtpayInvoice }) {
  const hasLightning = Boolean(invoice.bolt11 && invoice.lightningQrSvg);
  const hasChain = Boolean(invoice.address && invoice.qrSvg);
  const [picked, setPicked] = useState<PayWay>(hasLightning ? "lightning" : "onchain");
  const way: PayWay = picked === "lightning" && !hasLightning ? "onchain" : picked === "onchain" && !hasChain ? "lightning" : picked;
  const sats = invoice.amountSats.toLocaleString();
  const deadline = invoice.expiresAt ? formatDeadline(invoice.expiresAt) : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, textAlign: "left" }}>
      {hasLightning && hasChain && <MethodTabs value={way} onChange={setPicked} />}

      {way === "lightning" ? (
        <PayLayout
          qrSvg={invoice.lightningQrSvg ?? ""}
          qrCaption="Scan with a Lightning wallet"
          steps={
            <PaymentSteps steps={[
              { label: "Waiting for payment", note: "We'll detect it here automatically.", state: "current" },
              { label: "Paid", note: "Lightning settles at once, so there's no confirming step.", state: "todo" },
            ]} />
          }
        >
          <AmountBlock label="You pay" sats={invoice.amountSats}
            sub={<Typography variant="body2" color="text.secondary">{invoice.amountBtc} XBT · the full consultation fee</Typography>} />
          <CopyField label="Lightning invoice" value={invoice.bolt11 ?? ""} copyLabel="Copy Lightning invoice" />
          <Notice tone="info">
            Paid straight to the lawyer&apos;s own XBTPay store. Your wallet must support XBT Lightning.
          </Notice>
          {invoice.lightningUri && <OpenInWalletButton href={invoice.lightningUri} />}
          {deadline && <Notice tone="warning">This invoice expires at <strong>{deadline}</strong>.</Notice>}
        </PayLayout>
      ) : (
        <PayLayout
          qrSvg={invoice.qrSvg ?? ""}
          qrCaption="Scan with a wallet that holds XBT"
          steps={
            <PaymentSteps steps={[
              { label: "Waiting for payment", note: deadline ? `Pay before ${deadline}.` : "We'll detect it here automatically.", state: "current" },
              { label: "Detected", note: "Your booking is secured the moment we see it.", state: "todo" },
              { label: "Confirmed", note: "After 1 block on the network.", state: "todo" },
            ]} />
          }
        >
          <AmountBlock label="You pay" sats={invoice.amountSats}
          sub={<Typography variant="body2" color="text.secondary">{invoice.amountBtc} XBT · the full consultation fee</Typography>} />
          <CopyField wrap label="Lawyer's XBTPay address" value={invoice.address ?? ""} copyLabel="Copy address" />
          <Notice tone="warning">A regular Bitcoin wallet will send the wrong coin.</Notice>
          <Notice tone="info">
            Send exactly {sats} sats, in one payment. This address is unique to your booking, so the full fee is shown.
          </Notice>
            {invoice.bip21 && <OpenInWalletButton href={invoice.bip21} />}
            {deadline && <Notice tone="warning">This invoice expires at <strong>{deadline}</strong>.</Notice>}
        </PayLayout>
      )}
    </Box>
  );
}
