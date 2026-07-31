// PaymentReturnView.tsx — confirmation UI + book/notify, no router. Reused in-modal and by the route.
import { useEffect, useRef, useState } from "react";
import { Typography, Button, CircularProgress, Alert, Stack } from "@mui/material";
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";
import { updatePendingPayment, clearPendingPayment, type PendingPayment } from "./pendingPayment";
import { notifyLawyer, bookingDmBody, onchainHireDmBody } from "./notifyLawyer";

type ReturnState = "checking" | "success" | "expired" | "pending" | "error";
const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10;

export default function PaymentReturnView({
  pending, onDone, doneLabel,
}: { pending: PendingPayment; onDone: () => void; doneLabel?: string }) {
  const [state, setState] = useState<ReturnState>("checking");
  const [message, setMessage] = useState("Confirming your payment…");
  const completedRef = useRef(false);
  const bookingRef = useRef(false);

  useEffect(() => {
    let cancelled = false; let polls = 0;
    const checkUrl = pending.method === "lightning"
      ? `${PAYWALL_SERVER_URL}/check-payment?invoice_id=${pending.invoiceId}`
      : `${PAYWALL_SERVER_URL}/check-onchain-payment?payment_id=${pending.invoiceId}`;

    const complete = async (data: { amount_received_sats?: number; txid?: string | null }) => {
      // Run the one-time side-effects (booking, DM, clear) once. completedRef persists
      // across React StrictMode's double effect-invoke; bookingRef guards the POST.
      if (!completedRef.current) {
        completedRef.current = true;
        if (!pending.isHire && !pending.booked && pending.slotStartISO && pending.slotEndISO && !bookingRef.current) {
          bookingRef.current = true;
          try {
            // Bound the booking POST: payment is already settled server-side, so the
            // confirm screen MUST reach success even if the backend is slow/unauthorized.
            // A hang here would drop the user back on the bookable page (→ double-book).
            const timedOut = Symbol("timeout");
            const outcome = await Promise.race([
              api.post("/db_api/add_booked_slot", {
                start_time: new Date(pending.slotStartISO).toISOString(),
                end_time: new Date(pending.slotEndISO).toISOString(),
                lawyer_id: parseInt(pending.lawyerId, 10),
                ...(pending.paymentTier ? { payment_tier: pending.paymentTier } : {}),
                ...(pending.lightningPaymentHash ? { lightning_payment_hash: pending.lightningPaymentHash } : {}),
              }).then(() => "ok" as const),
              new Promise<typeof timedOut>((r) => setTimeout(() => r(timedOut), 8000)),
            ]);
            if (outcome === "ok") updatePendingPayment(pending.lawyerId, { booked: true });
          } catch (e) { console.error("add_booked_slot failed on return:", e); }
        }
        if (pending.lawyerNpub) {
          const body = pending.isHire
            ? onchainHireDmBody({ amountSats: data?.amount_received_sats, txid: data?.txid })
            : bookingDmBody({ timeSlotDisplay: pending.timeSlotDisplay, selectedDateISO: pending.selectedDateISO });
          void notifyLawyer(pending.lawyerNpub, body).catch((e) => console.error("notifyLawyer failed on return:", e));
        }
        clearPendingPayment(pending.lawyerId);
      }
      // ALWAYS surface success — never gate on the per-run `cancelled` flag. Under
      // StrictMode the first (immediately-cancelled) run wins the completedRef race, so
      // gating here left the live run to early-return and success was never shown
      // (permanent spinner). setState after a real unmount is a safe no-op in React 18.
      setState("success");
      setMessage(pending.isHire ? "Payment confirmed — you've hired this lawyer." : "Payment confirmed and your slot is booked.");
    };

    const poll = async () => {
      polls += 1;
      try {
        const res = await fetch(checkUrl); const data = await res.json();
        if (data.paid === true) { await complete(data); return; }
        if (data.expired === true) { if (cancelled) return; clearPendingPayment(pending.lawyerId); setState("expired"); setMessage("This payment expired before it was confirmed."); return; }
      } catch (e) { console.error("PaymentReturn poll error:", e); }
      if (polls >= MAX_POLLS) { if (!cancelled) { setState("pending"); setMessage("Payment is still processing. We'll confirm it automatically — you can also re-check."); } return; }
      if (!cancelled) setTimeout(poll, POLL_INTERVAL_MS);
    };
    poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.lawyerId]);

  // …render the same 4 states as today (checking/success/pending/expired-error),
  // but call onDone() from the buttons instead of navigate(). Use doneLabel for the primary button.
  return (
    <Stack spacing={3} sx={{ alignItems: "center", width: "100%" }}>
      {state === "checking" && (<><CircularProgress /><Typography variant="h6">{message}</Typography></>)}
      {state === "success" && (<><CheckCircleOutlinedIcon sx={{fontSize: 150, color: "success.main"}}></CheckCircleOutlinedIcon><Typography variant="h5">{message}</Typography>
        <Button variant="contained" onClick={onDone}>{doneLabel ?? "Done"}</Button></>)}
      {state === "pending" && (<><Alert severity="info" sx={{ width: "100%" }}>{message}</Alert>
        <Stack direction="row" spacing={2}>
          <Button variant="contained" onClick={() => window.location.reload()}>Re-check</Button>
          <Button variant="outlined" onClick={onDone}>Close</Button>
        </Stack></>)}
      {(state === "expired" || state === "error") && (<><Alert severity={state === "expired" ? "warning" : "error"} sx={{ width: "100%" }}>{message}</Alert>
        <Button variant="contained" onClick={onDone}>Close</Button></>)}
    </Stack>
  );
}
