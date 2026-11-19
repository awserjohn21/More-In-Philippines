// Tells a client their payment went through and books the slot: "Confirming your payment…", then
// "Payment confirmed and your slot is booked." This runs when a client finishes paying, in the
// booking dialog or after coming back from checkout. They would report a spinner that never ends,
// "This payment expired before it was confirmed.", or a paid slot that was not booked.
import { useEffect, useRef, useState } from "react";
import { Typography, Button, CircularProgress, Alert, Stack } from "@mui/material";
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import api from "../../Utils/apiClient";
import { paywallFetch } from "../../Utils/paywallClient";
import { updatePendingPayment, clearPendingPayment, type PendingPayment } from "./pendingPayment";

type ReturnState = "checking" | "success" | "expired" | "pending" | "error";
const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10;

/**
 * A row from `GET /db_api/get_my_bookings/{lawyerId}` — the caller's own bookings with one
 * lawyer (Rust `LawyerTimeSlot`, filtered server-side to `status = 'booked'`).
 *
 * `status` is typed as `string` rather than the `'booked'` literal the query guarantees: the
 * client calendar still branches on `"cancelled"` here, and a literal type would turn that dead
 * branch into a compile error, forcing a behaviour change out of what is only a typing pass.
 * The dead branch is reported separately.
 */
export interface LawyerBookingSlot {
  id: number;
  start_time: string;
  end_time: string;
  status: string;
  attorney_confirmed: boolean;
}

export default function PaymentReturnView({
  pending, onDone, doneLabel,
}: { pending: PendingPayment; onDone: () => void; doneLabel?: string }) {
  const [state, setState] = useState<ReturnState>("checking");
  const [message, setMessage] = useState("Confirming your payment…");
  const completedRef = useRef(false);
  const bookingRef = useRef(false);
  const bookOkRef = useRef<boolean | null>(null);

  useEffect(() => {
    let cancelled = false; let polls = 0;
    const checkPath = pending.method === "lightning"
      ? `/check-payment?invoice_id=${pending.invoiceId}`
      : `/check-onchain-payment?payment_id=${pending.invoiceId}`;

    const bookSlot = async (): Promise<boolean> => {
      if (pending.isHire || pending.booked || !pending.slotStartISO || !pending.slotEndISO || bookingRef.current) {
        return true;
      }
      bookingRef.current = true;
      try {
        // Bound the booking POST: a hang here must not strand the user on a spinner.
        const timedOut = Symbol("timeout");
        const outcome = await Promise.race([
          api.post("/db_api/add_booked_slot", {
            start_time: new Date(pending.slotStartISO).toISOString(),
            end_time: new Date(pending.slotEndISO).toISOString(),
            lawyer_id: parseInt(pending.lawyerId, 10),
            // invoice_id backs the `invoices` table only — on-chain's pending.invoiceId
            // points at the separate btcpay_onchain_payments table, so it's never sent
            // here; on-chain bookings land pending lawyer review, same as before.
            ...(pending.method === "lightning" ? { invoice_id: pending.invoiceId } : {}),
          }).then(() => "ok" as const),
          new Promise<typeof timedOut>((r) => setTimeout(() => r(timedOut), 8000)),
        ]);
        if (outcome === "ok") { updatePendingPayment(pending.lawyerId, { booked: true }); return true; }
        return false;
      } catch (e) { console.error("add_booked_slot failed on return:", e); return false; }
    };

    const complete = async () => {
      // Run the one-time side-effects (booking, clear) once. completedRef persists across React
      // StrictMode's double effect-invoke; bookingRef guards the POST. The lawyer hears about it
      // from the server (booking_created, and payment_received for an on-chain payment).
      if (!completedRef.current) {
        completedRef.current = true;
        bookOkRef.current = await bookSlot();
        if (bookOkRef.current) clearPendingPayment(pending.lawyerId);
      }
      // ALWAYS surface success — never gate on the per-run `cancelled` flag. Under
      // StrictMode the first (immediately-cancelled) run wins the completedRef race, so
      // gating here left the live run to early-return and success was never shown
      // (permanent spinner). setState after a real unmount is a safe no-op in React 18.
      // pro-bono/hire paths never call bookSlot (it short-circuits to true), so treat null as booked.
      const booked = bookOkRef.current ?? true;
      setState("success");
      setMessage(
        booked
          ? (pending.isHire ? "Payment confirmed — you've hired this lawyer." : "Payment confirmed and your slot is booked.")
          : "Payment confirmed — finalizing your booking. If this doesn't resolve shortly, please contact support."
      );
    };

    const poll = async () => {
      polls += 1;
      try {
        const res = await paywallFetch(checkPath); const data = await res.json();
        if (data.paid === true) { await complete(); return; }
        if (data.expired === true) { if (cancelled) return; clearPendingPayment(pending.lawyerId); setState("expired"); setMessage("This payment expired before it was confirmed."); return; }
      } catch (e) { console.error("PaymentReturn poll error:", e); }
      if (polls >= MAX_POLLS) { if (!cancelled) { setState("pending"); setMessage("Payment is still processing. We'll confirm it automatically — you can also re-check."); } return; }
      if (!cancelled) setTimeout(poll, POLL_INTERVAL_MS);
    };
    poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.lawyerId]);

  // Calls onDone() from the buttons instead of navigate(); doneLabel names the primary button.
  return (
    <Stack spacing={3} sx={{ alignItems: "center", width: "100%", py: 2 }}>
      {state === "checking" && (
        <>
          <CircularProgress />
          <Typography variant="h6" sx={{ fontWeight: 600, textAlign: "center" }}>{message}</Typography>
        </>
      )}
      {state === "success" && (
        <>
          <CheckCircleOutlinedIcon sx={{ fontSize: 64, color: "success.main" }} />
          <Typography variant="h6" sx={{ fontWeight: 600, textAlign: "center" }}>{message}</Typography>
          <Button variant="contained" onClick={onDone} sx={{ textTransform: "none", fontWeight: 600 }}>
            {doneLabel ?? "Done"}
          </Button>
        </>
      )}
      {state === "pending" && (
        <>
          <Alert severity="info" sx={{ width: "100%" }}>{message}</Alert>
          <Stack direction="row" spacing={1.5}>
            <Button variant="contained" onClick={() => window.location.reload()} sx={{ textTransform: "none", fontWeight: 600 }}>
              Re-check
            </Button>
            <Button onClick={onDone} sx={{ textTransform: "none" }}>Close</Button>
          </Stack>
        </>
      )}
      {(state === "expired" || state === "error") && (
        <>
          <Alert severity={state === "expired" ? "warning" : "error"} sx={{ width: "100%" }}>{message}</Alert>
          <Button variant="contained" onClick={onDone} sx={{ textTransform: "none", fontWeight: 600 }}>Close</Button>
        </>
      )}
    </Stack>
  );
}
