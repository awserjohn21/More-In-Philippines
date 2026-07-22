// PaymentReturn.tsx
import { useNavigate, useSearchParams } from "react-router-dom";
import { Dialog, DialogContent, Alert, Button, Stack } from "@mui/material";
import { readPendingPayment } from "./pendingPayment";
import PaymentReturnView from "./PaymentReturnView";

type ReturnState = "checking" | "success" | "expired" | "pending" | "error";

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 10; // ~30s bounded re-check on return

export default function PaymentReturn() {
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const lawyerId = params.get("lawyer_id") ?? "";

  const pending = lawyerId ? readPendingPayment(lawyerId) : null;
  return (
    <Dialog
    open={true}
    >
      <DialogContent>
      {pending ? (
          <PaymentReturnView
            pending={pending}
            doneLabel={pending.isHire ? "Back to lawyer" : "View calendar"}
            onDone={() => navigate(`/lawyers/${lawyerId}/bookings`)}
          />
        ) : (
          <Stack spacing={2} sx={{ alignItems: "center" }}>
            <Alert severity="error">No payment in progress. If you already paid, check your bookings.</Alert>
            <Button variant="contained" onClick={() => navigate(`/lawyers/${lawyerId}/bookings`)}>Back to calendar</Button>
          </Stack>
        )}
      </DialogContent>
    </Dialog>
  );
}
