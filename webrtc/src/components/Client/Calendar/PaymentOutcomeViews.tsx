// Tells a client their Bitcoin payment was seen and the consultation is booked.
// It shows first while the network confirms the payment, then once it is paid, with the
// amount and a reference. When it fails the client pays but sees no confirmation. This runs
// when the user's payment is detected and again when it settles.
import type { ReactNode } from "react";
import { Box, Typography, Button, Alert } from "@mui/material";
import { alpha, keyframes } from "@mui/material/styles";
import CheckIcon from "@mui/icons-material/Check";
import { PaymentSteps, fieldLabelSx, monoSx } from "./paymentScreenParts";

const paidPulse = (colour: string) => keyframes`
  0% { box-shadow: 0 0 0 0 ${colour}; }
  70% { box-shadow: 0 0 0 16px rgba(0,0,0,0); }
  100% { box-shadow: 0 0 0 0 rgba(0,0,0,0); }
`;

const forwardDelayed = (
  <Alert severity="warning" sx={{ textAlign: "left" }}>
    Your payment is confirmed, but forwarding it to the lawyer is delayed.
    This is retried automatically — no action needed from you.
  </Alert>
);

/** An on-chain payment the paywall has seen but the network hasn't confirmed. `oneBlock` is
 * true for XBTPay, which settles after one block; the static route's count is a setting. */
export function PaymentDetectedView({ amountSats, txid, oneBlock, forwardError, onClose }: {
  amountSats: number | null; txid: string | null; oneBlock: boolean; forwardError: string | null; onClose: () => void;
}) {
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 3, textAlign: "left" }}>
      <Box role="status" sx={{ display: "flex", flexDirection: "column", gap: 1, maxWidth: 600 }}>
        <Typography variant="h3" sx={{ m: 0, fontSize: 32, lineHeight: 1.15 }}>Your booking is confirmed.</Typography>
        <Typography sx={{ fontSize: 15, lineHeight: 1.6 }}>
          We saw your payment{amountSats != null ? ` of ${amountSats.toLocaleString()} sats` : ""}. The network still has to
          confirm it{oneBlock ? ", which takes one block" : ""}. You can safely close this window: the lawyer has your
          booking either way.
        </Typography>
      </Box>
      <PaymentSteps steps={[
        { label: "Sent", state: "done" },
        { label: "Detected", note: "Booking secured", state: "done" },
        { label: "Confirming", note: oneBlock ? "0 of 1 block" : "Waiting for the network", state: "current" },
      ]} />
      {txid && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 0.75 }}>
          <Typography component="span" sx={fieldLabelSx}>Transaction</Typography>
          {/* Plain text: a public explorer link may point at the wrong chain or network. */}
          <Typography variant="body2" sx={{ ...monoSx, wordBreak: "break-all" }}>{txid}</Typography>
        </Box>
      )}
      {forwardError && forwardDelayed}
      <Button variant="outlined" onClick={onClose} sx={{ minHeight: 48 }}>Close</Button>
    </Box>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 3 }}>
      <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
      <Typography component="dd" sx={{ m: 0, fontSize: 15, textAlign: "right", minWidth: 0 }}>{children}</Typography>
    </Box>
  );
}

const rowSx = { py: 1.75, borderBottom: 1, borderColor: "divider" } as const;

/** The settled payment. `paidVia` is only sent for XBTPay; anything else was paid on-chain. */
export function PaymentPaidView({ when, amountSats, paidVia, reference, forwardError, onDone }: {
  when: string; amountSats: number | null; paidVia: "onchain" | "lightning" | null; reference: string | null;
  forwardError: string | null; onDone: () => void;
}) {
  const lightning = paidVia === "lightning";
  return (
    <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3.5 }}>
      <Box role="status" sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 1.75, textAlign: "center", maxWidth: 520 }}>
        <Box aria-hidden sx={(t) => {
          const glow = alpha(t.palette.success.main, 0.45);
          return {
            width: 76, height: 76, boxSizing: "border-box", borderRadius: 999, border: 4, borderColor: "success.main",
            bgcolor: "success.light", color: "success.main", display: "inline-flex", alignItems: "center", justifyContent: "center",
            animation: `${paidPulse(glow)} 1.8s ease-out infinite`,
            "@media (prefers-reduced-motion: reduce)": { animation: "none", boxShadow: `0 0 0 6px ${alpha(t.palette.success.main, 0.2)}` },
          };
        }}>
          <CheckIcon sx={{ fontSize: 40 }} />
        </Box>
        <Typography variant="overline" color="text.secondary" sx={{ mt: 0.75, lineHeight: 1.6 }}>Payment received</Typography>
        <Typography variant="h2" sx={{ m: 0, fontSize: 40, lineHeight: 1.1 }}>You&apos;re booked.</Typography>
        <Typography sx={{ fontSize: 15, lineHeight: 1.6 }}>
          A receipt has been sent and your consultation is on the calendar. The lawyer has been told.
        </Typography>
      </Box>

      <Box component="dl" sx={{ m: 0, width: "100%", maxWidth: 560, display: "flex", flexDirection: "column", borderTop: 1, borderColor: "divider" }}>
        {when && <Box sx={rowSx}><Row label="Consultation">{when}</Row></Box>}
        {amountSats != null && (
          <Box sx={rowSx}><Row label="Paid"><Box component="span" sx={{ fontWeight: 600 }}>{amountSats.toLocaleString()} sats</Box></Row></Box>
        )}
        <Box sx={rowSx}>
          <Row label="Method">
            {lightning ? "Lightning, straight to the lawyer's own node" : paidVia === "onchain" ? "On-chain, confirmed in 1 block" : "On-chain"}
          </Row>
        </Box>
        {reference && (
          <Box sx={{ ...rowSx, display: "flex", flexDirection: "column", gap: 0.5 }}>
            <Row label="Reference"><Box component="span" sx={{ ...monoSx, fontSize: 14, wordBreak: "break-all" }}>{reference}</Box></Row>
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "right", lineHeight: 1.5 }}>
              {lightning ? "The Lightning payment hash. Lightning has no blockchain transaction."
                : paidVia === "onchain" ? "The XBT transaction ID." : "The Bitcoin transaction ID."}
            </Typography>
          </Box>
        )}
      </Box>

      {forwardError && forwardDelayed}
      <Button variant="contained" onClick={onDone} sx={{ width: "100%", maxWidth: 560, minHeight: 48 }}>Done</Button>
    </Box>
  );
}
