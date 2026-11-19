// Shows a client the QR code and details for paying a lawyer's XBTPay invoice over Lightning
// or on-chain, with the full fee. When it fails the client sees no code to scan. This runs
// when the client has picked XBTPay and the invoice is made, and while the payment is awaited.
// Paying from a regular Bitcoin wallet sends the wrong coin, so the payment is never seen.
// On a phone the amount comes first and "Open in wallet" stays at the bottom of the screen.
import { useState, type ReactNode } from "react";
import { Box, Typography } from "@mui/material";
import type { XbtpayInvoice } from "./pendingPayment";
import {
  PayLayout, AmountBlock, CopyField, OpenInWalletButton, MethodTabs, PaymentSteps, Notice,
  formatDeadline, monoSx, type PayWay,
} from "./paymentScreenParts";

function FeeLine({ amountBtc }: { amountBtc: string }) {
  return (
    <Typography variant="body2" color="text.secondary">
      <Box component="span" sx={monoSx}>{amountBtc} XBT</Box> · the full consultation fee
    </Typography>
  );
}

/** Waiting view for an XBTPay invoice. Lightning is the default when the invoice has it: it
 * confirms in seconds. The tabs only exist when both ways really are on the invoice. */
export default function XbtpayPaymentView({ invoice, compact = false, footerBg }: {
  invoice: XbtpayInvoice; compact?: boolean; footerBg?: string;
}) {
  const hasLightning = Boolean(invoice.bolt11 && invoice.lightningQrSvg);
  const hasChain = Boolean(invoice.address && invoice.qrSvg);
  const [picked, setPicked] = useState<PayWay>(hasLightning ? "lightning" : "onchain");
  const way: PayWay = picked === "lightning" && !hasLightning ? "onchain" : picked === "onchain" && !hasChain ? "lightning" : picked;
  const sats = invoice.amountSats.toLocaleString();
  const deadline = invoice.expiresAt ? formatDeadline(invoice.expiresAt) : null;
  const expiry = deadline ? <Notice tone="warning">This invoice expires at <strong>{deadline}</strong>.</Notice> : null;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 2.5, textAlign: "left" }}>
      {hasLightning && hasChain && <MethodTabs value={way} onChange={setPicked} />}

      {way === "lightning" ? (
        <LightningScreen invoice={invoice} expiry={expiry} lightningOnly={!hasChain} compact={compact} footerBg={footerBg} />
      ) : (
        <PayLayout
          compact={compact}
          footerBg={footerBg}
          qrSvg={invoice.qrSvg ?? ""}
          qrCaption="Scan with a wallet that holds XBT"
          steps={
            <PaymentSteps compact={compact} steps={compact ? [
              { label: "Waiting", note: deadline ? `Pay by\n${deadline}` : "We'll see it here.", state: "current" },
              { label: "Detected", note: "Booking secured", state: "todo" },
              { label: "Confirmed", note: "After 1 block", state: "todo" },
            ] : [
              { label: "Waiting for payment", note: deadline ? `Pay before ${deadline}.` : "We'll detect it here automatically.", state: "current" },
              { label: "Detected", note: "Your booking is secured the moment we see it.", state: "todo" },
              { label: "Confirmed", note: "After 1 block on the network.", state: "todo" },
            ]} />
          }
          footer={compact && invoice.bip21 ? <OpenInWalletButton fullWidth href={invoice.bip21} /> : undefined}
          lead={<AmountBlock label="You pay" sats={invoice.amountSats} sub={<FeeLine amountBtc={invoice.amountBtc} />} />}
        >
          <CopyField wrap label="Lawyer's XBTPay address" value={invoice.address ?? ""} copyLabel="Copy address" />
          <Notice tone="warning">A regular Bitcoin wallet will send the wrong coin.</Notice>
          <Notice tone="info">
            Send exactly {sats} sats, in one payment. This address is unique to your booking, so the full fee is shown.
          </Notice>
          {!compact && invoice.bip21 && <OpenInWalletButton href={invoice.bip21} />}
          {expiry}
        </PayLayout>
      )}
    </Box>
  );
}

function LightningScreen({ invoice, expiry, lightningOnly, compact, footerBg }: {
  invoice: XbtpayInvoice; expiry: ReactNode; lightningOnly: boolean; compact: boolean; footerBg?: string;
}) {
  // A Lightning-only store is the lawyer's node alone, so say so rather than naming the store.
  const about = (
    <Notice tone="info">
      {lightningOnly
        ? "This lawyer takes Lightning only. It's paid straight to their own node, and your wallet must support XBT Lightning."
        : "Paid straight to the lawyer's own XBTPay store. Your wallet must support XBT Lightning."}
    </Notice>
  );
  const wallet = invoice.lightningUri ? <OpenInWalletButton fullWidth={compact} href={invoice.lightningUri} /> : null;
  return (
    <PayLayout
      compact={compact}
      footerBg={footerBg}
      qrSvg={invoice.lightningQrSvg ?? ""}
      qrCaption="Scan with a Lightning wallet"
      steps={
        <PaymentSteps compact={compact} steps={compact ? [
          { label: "Waiting", note: "We'll see it here.", state: "current" },
          { label: "Paid", note: "Settles at once.", state: "todo" },
        ] : [
          { label: "Waiting for payment", note: "We'll detect it here automatically.", state: "current" },
          { label: "Paid", note: "Lightning settles at once, so there's no confirming step.", state: "todo" },
        ]} />
      }
      footer={compact ? wallet : undefined}
      lead={
        <>
          <AmountBlock label="You pay" sats={invoice.amountSats} sub={<FeeLine amountBtc={invoice.amountBtc} />} />
          {compact && about}
        </>
      }
    >
      <CopyField label="Lightning invoice" value={invoice.bolt11 ?? ""} copyLabel="Copy Lightning invoice" />
      {!compact && about}
      {!compact && wallet}
      {expiry}
    </PayLayout>
  );
}
