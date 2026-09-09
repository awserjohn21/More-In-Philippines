// PaymentReturnView.tsx — confirmation UI + book/notify, no router. Reused in-modal and by the route.
import { useEffect, useRef, useState } from "react";
import { Typography, Button, CircularProgress, Alert, Stack, Box, LinearProgress } from "@mui/material";
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import api from "../../Utils/apiClient";
import { paywallFetch } from "../../Utils/paywallClient";
import { updatePendingPayment, clearPendingPayment, type PendingPayment } from "./pendingPayment";
import { notifyLawyer, bookingDmBody, onchainHireDmBody } from "../../Utils/notifyMessaging";

type ReturnState = "checking" | "success" | "expired" | "pending" | "error" | "awaiting_lawyer" | "declined";
const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10;
// Slower cadence for the lawyer-review wait — there's no urgency (the client already
// submitted their proof), matching the on-chain confirmation poll's pace.
const LAWYER_REVIEW_POLL_MS = 15000;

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

  // A payment-proof screenshot means the client paid somewhere check-payment can't see —
  // either the lud16_manual_confirm tier (no preimage ever exposed), or the external-zap
  // page offered alongside ANY tier (lud21_direct included): paying there settles outside
  // MIL - Online entirely, so the original invoice's own verify_url/check-payment poll would
  // never resolve, regardless of how strong that tier's auto-verification normally is. Not
  // gated on paymentTier — a proof screenshot always means "needs the lawyer's manual
  // review," whatever tier the invoice itself was assigned (matches calendar.tsx's
  // settleQuietly, which already keys on paymentProofKey alone). Claim the slot right away
  // (attorney_confirmed lands false regardless) and wait for the lawyer's own
  // Confirm/Decline action instead of a payment confirmation.
  const isProofReview = pending.method === "lightning" && !!pending.paymentProofKey;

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
            ...(pending.paymentProofKey ? { payment_proof_key: pending.paymentProofKey } : {}),
          }).then(() => "ok" as const),
          new Promise<typeof timedOut>((r) => setTimeout(() => r(timedOut), 8000)),
        ]);
        if (outcome === "ok") { updatePendingPayment(pending.lawyerId, { booked: true }); return true; }
        return false;
      } catch (e) { console.error("add_booked_slot failed on return:", e); return false; }
    };

    const complete = async (data: { amount_received_sats?: number; txid?: string | null }) => {
      // Run the one-time side-effects (booking, DM, clear) once. completedRef persists
      // across React StrictMode's double effect-invoke; bookingRef guards the POST.
      if (!completedRef.current) {
        completedRef.current = true;
        bookOkRef.current = await bookSlot();
        if (bookOkRef.current) {
          if (pending.lawyerNpub && !pending.notified) {
            const body = pending.isHire
              ? onchainHireDmBody({ amountSats: data?.amount_received_sats, txid: data?.txid })
              : bookingDmBody({ timeSlotDisplay: pending.timeSlotDisplay, selectedDateISO: pending.selectedDateISO });
            void notifyLawyer(pending.lawyerNpub, body).catch((e) => console.error("notifyLawyer failed on return:", e));
            updatePendingPayment(pending.lawyerId, { notified: true });
          }
          clearPendingPayment(pending.lawyerId);
        }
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

    const awaitLawyerReview = async () => {
      if (!completedRef.current) {
        completedRef.current = true;
        bookOkRef.current = await bookSlot();
        if (bookOkRef.current && pending.lawyerNpub && !pending.notified) {
          void notifyLawyer(pending.lawyerNpub, bookingDmBody({
            timeSlotDisplay: pending.timeSlotDisplay, selectedDateISO: pending.selectedDateISO,
          })).catch((e) => console.error("notifyLawyer failed on return:", e));
          updatePendingPayment(pending.lawyerId, { notified: true });
        }
      }
      if (cancelled) return;
      if (bookOkRef.current === false) {
        setState("error");
        setMessage("We couldn't confirm your booking after payment. Please contact support before trying again.");
        return;
      }
      setState("awaiting_lawyer");
      setMessage("Screenshot submitted — waiting for the lawyer to review and confirm your booking.");

      let sawBooked = false;
      let consecutiveMisses = 0;
      // A single missed poll (transient network hiccup, read-after-write lag right after
      // the booking landed) isn't evidence the lawyer declined — require a few consecutive
      // misses before treating the slot as gone, so one glitchy poll can't get misread as
      // "declined" and permanently clear the client's pending-payment state.
      const DECLINE_MISS_THRESHOLD = 3;
      const reviewPoll = async () => {
        try {
          const { data } = await api.get<LawyerBookingSlot[]>(`/db_api/get_my_bookings/${pending.lawyerId}`);
          const mine = data.find((b) =>
            pending.slotStartISO && pending.slotEndISO &&
            new Date(b.start_time).getTime() === new Date(pending.slotStartISO).getTime() &&
            new Date(b.end_time).getTime() === new Date(pending.slotEndISO).getTime()
          );
          if (mine) {
            sawBooked = true;
            consecutiveMisses = 0;
            if (mine.attorney_confirmed) {
              if (cancelled) return;
              clearPendingPayment(pending.lawyerId);
              setState("success");
              setMessage("The lawyer confirmed your booking — you're all set.");
              return;
            }
          } else if (sawBooked) {
            consecutiveMisses += 1;
            if (consecutiveMisses >= DECLINE_MISS_THRESHOLD) {
              // Missing from the booked list for several polls in a row — the lawyer
              // declined and the slot was freed.
              if (cancelled) return;
              clearPendingPayment(pending.lawyerId);
              setState("declined");
              setMessage("The lawyer declined this booking. The slot has been released — please pick another time or contact them directly.");
              return;
            }
          }
        } catch (e) {
          // A failed request tells us nothing about the booking's state — don't count it
          // toward the decline threshold.
          console.error("PaymentReturn lawyer-review poll error:", e);
        }
        if (!cancelled) setTimeout(reviewPoll, LAWYER_REVIEW_POLL_MS);
      };
      reviewPoll();
    };

    if (isProofReview) { awaitLawyerReview(); return () => { cancelled = true; }; }

    const poll = async () => {
      polls += 1;
      try {
        const res = await paywallFetch(checkPath); const data = await res.json();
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

  // …render the same states as today (checking/success/pending/expired-error), plus
  // awaiting_lawyer (progress bar, mirrors OnchainPaymentModal's staged confirmation view)
  // and declined for the screenshot-review sub-path — but call onDone() from the buttons
  // instead of navigate(). Use doneLabel for the primary button.
  return (
    <Stack spacing={3} sx={{ alignItems: "center", width: "100%", py: 2 }}>
      {state === "checking" && (
        <>
          <CircularProgress />
          <Typography variant="h6" sx={{ fontWeight: 600, textAlign: "center" }}>{message}</Typography>
        </>
      )}
      {state === "awaiting_lawyer" && (
        <>
          <Typography variant="h6" sx={{ fontWeight: 600 }}>Awaiting lawyer confirmation</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>{message}</Typography>
          <Box sx={{ maxWidth: 360, width: "100%" }}>
            <LinearProgress variant="determinate" value={33} color="primary" />
            <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
              <Typography variant="caption" color="text.secondary">Submitted</Typography>
              <Typography variant="caption" color="text.secondary">Confirmed</Typography>
            </Box>
          </Box>
          <Button onClick={onDone} sx={{ textTransform: "none" }}>Close — I&apos;ll check later</Button>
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
      {state === "declined" && (
        <>
          <Alert severity="warning" sx={{ width: "100%" }}>{message}</Alert>
          <Button variant="contained" onClick={onDone} sx={{ textTransform: "none", fontWeight: 600 }}>Close</Button>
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
