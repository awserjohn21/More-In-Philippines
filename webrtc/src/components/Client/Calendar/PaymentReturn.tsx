// PaymentReturn.tsx
//
// Landing route after a BTCPay hosted checkout redirect. The polling/settle logic
// lives entirely in PaymentReturnView (which deliberately calls onDone() rather
// than navigating itself, so it can serve both this route and PaymentModal's
// in-flow 'return' step). This file only supplies the destination.
import { useNavigate, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, Alert, Button, Stack } from "@mui/material";
import { readPendingPayment } from "./pendingPayment";
import PaymentReturnView from "./PaymentReturnView";
import { usePageTitle } from "../../Chat/unreadTitle";

export default function PaymentReturn() {
  usePageTitle("Payment");
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const lawyerId = params.get("lawyer_id") ?? "";

  const pending = lawyerId ? readPendingPayment(lawyerId) : null;

  // A completed booking belongs on the client's Bookings page, not the legacy
  // per-lawyer calendar. "Hire this lawyer" has no booking to show, so it still
  // returns to that lawyer's page.
  const isHire = pending?.isHire === true;
  const doneLabel = isHire ? "Back to lawyer" : "View my consultations";
  const donePath = isHire ? `/lawyers/${lawyerId}/bookings` : "/consultations";

  return (
    <Dialog open={true} slotProps={{ paper: { sx: { borderRadius: 3 } } }}>
      <DialogContent>
        {pending ? (
          <PaymentReturnView
            pending={pending}
            doneLabel={doneLabel}
            onDone={() => navigate(donePath)}
          />
        ) : (
          <Stack spacing={2} sx={{ alignItems: "center" }}>
            <Alert severity="error">
              No payment in progress. If you already paid, check your bookings.
            </Alert>
            <Button
              variant="contained"
              onClick={() => navigate("/consultations")}
              sx={{ textTransform: "none", fontWeight: 600 }}
            >
              View my consultations
            </Button>
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}
