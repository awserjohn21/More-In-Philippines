// PaymentReturn.tsx
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, Typography, Button, CircularProgress, Alert, Stack } from "@mui/material";
import { PAYWALL_SERVER_URL } from "../../../config/api";
import api from "../../Utils/apiClient";
import { readPendingPayment, updatePendingPayment, clearPendingPayment } from "./pendingPayment";
import { notifyLawyer, bookingDmBody, onchainHireDmBody } from "./notifyLawyer";

type ReturnState = "checking" | "success" | "expired" | "pending" | "error";

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10; // ~30s bounded re-check on return

export default function PaymentReturn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const lawyerId = params.get("lawyer_id") ?? "";

  const [state, setState] = useState<ReturnState>("checking");
  const [message, setMessage] = useState("Confirming your payment…");
  const [isHire, setIsHire] = useState(false);

  // Guard against React StrictMode double-invoke / re-entry booking twice.
  const completedRef = useRef(false);
  const bookingRef = useRef(false);

  useEffect(() => {
    if (!lawyerId) {
      setState("error");
      setMessage("Missing payment context. Return to the calendar and try again.");
      return;
    }
    const pending = readPendingPayment(lawyerId);
    if (!pending) {
      setState("error");
      setMessage("No payment in progress was found. If you already paid, check your bookings.");
      return;
    }
    setIsHire(pending.isHire);

    let cancelled = false;
    let polls = 0;

    const checkUrl =
      pending.method === "lightning"
        ? `${PAYWALL_SERVER_URL}/check-payment?invoice_id=${pending.invoiceId}`
        : `${PAYWALL_SERVER_URL}/check-onchain-payment?payment_id=${pending.invoiceId}`;

    const complete = async (data: { amount_received_sats?: number; txid?: string | null }) => {
      if (completedRef.current) return;
      completedRef.current = true;

      // Book the slot exactly once (skip for hire flow / already booked / no slot times).
      if (!pending.isHire && !pending.booked && pending.slotStartISO && pending.slotEndISO && !bookingRef.current) {
        bookingRef.current = true;
        try {
          await api.post("/db_api/add_booked_slot", {
            start_time: new Date(pending.slotStartISO).toISOString(),
            end_time: new Date(pending.slotEndISO).toISOString(),
            lawyer_id: parseInt(pending.lawyerId, 10),
          });
          updatePendingPayment(pending.lawyerId, { booked: true });
        } catch (e) {
          // Payment succeeded even if booking errored — don't block success.
          console.error("add_booked_slot failed on return:", e);
        }
      }

      // Best-effort DM to the lawyer.
      if (pending.lawyerNpub) {
        try {
          const body = pending.isHire
            ? onchainHireDmBody({ amountSats: data?.amount_received_sats, txid: data?.txid })
            : bookingDmBody({ timeSlotDisplay: pending.timeSlotDisplay, selectedDateISO: pending.selectedDateISO });
          await notifyLawyer(pending.lawyerNpub, body);
        } catch (e) {
          console.error("notifyLawyer failed on return:", e);
        }
      }

      clearPendingPayment(pending.lawyerId);
      if (!cancelled) {
        setState("success");
        setMessage(pending.isHire ? "Payment confirmed — you've hired this lawyer." : "Payment confirmed and your slot is booked.");
      }
    };

    const poll = async () => {
      polls += 1;
      try {
        const res = await fetch(checkUrl);
        const data = await res.json();
        if (data.paid === true) { await complete(data); return; }
        if (data.expired === true) {
          if (cancelled) return;
          clearPendingPayment(pending.lawyerId);
          setState("expired");
          setMessage("This payment expired before it was confirmed. Please start again.");
          return;
        }
      } catch (e) {
        console.error("PaymentReturn poll error:", e); // transient — keep retrying
      }
      if (polls >= MAX_POLLS) {
        if (!cancelled) {
          setState("pending");
          setMessage("Payment is still processing. We'll confirm it automatically — you can also re-check.");
        }
        return;
      }
      if (!cancelled) setTimeout(poll, POLL_INTERVAL_MS);
    };

    poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lawyerId]);

  const goToBookings = () => navigate(`/lawyers/${lawyerId}/bookings`);
  const recheck = () => window.location.reload(); // pending record is still present → effect re-runs

  return (
    <Dialog
    open={true}
    >
      <DialogContent>
      {state === "checking" && (
        <Stack spacing={2} sx={{ alignItems: "center" }}>
          <CircularProgress />
          <Typography variant="h5" sx={{color: "text.primary"}}>{message}</Typography>
        </Stack>
      )}
      {state === "success" && (
        <Stack spacing={3} sx={{ alignItems: "center" }}>
          <Typography variant="h4" sx ={{color:"text.primary"}}>✅ {message}</Typography>
          <Button variant="contained" onClick={goToBookings}>{isHire ? "Back to lawyer" : "View calendar"}</Button>
        </Stack>
      )}
      {state === "pending" && (
        <Stack spacing={3} sx={{ alignItems: "center", width: "100%" }}>
          <Alert
            severity="info"
            sx={{ width: "100%", color: "info.dark", "& .MuiAlert-icon": { color: "info.dark" } }}
          >{message}</Alert>
          <Stack direction="row" spacing={2}>
            <Button variant="contained" onClick={recheck}>Re-check</Button>
            <Button variant="outlined" onClick={goToBookings}>Back to calendar</Button>
          </Stack>
        </Stack>
      )}
      {(state === "expired" || state === "error") && (
        <Stack spacing={3} sx={{ alignItems: "center", width: "100%" }}>
          <Alert
            severity={state === "expired" ? "warning" : "error"}
            sx={{
              width: "100%",
              color: state === "expired" ? "warning.dark" : "error.dark",
              "& .MuiAlert-icon": { color: state === "expired" ? "warning.dark" : "error.dark" },
            }}
          >{message}</Alert>
          <Button variant="contained" onClick={goToBookings}>Back to calendar</Button>
        </Stack>
      )}
      </DialogContent>
    </Dialog>
  );
}
