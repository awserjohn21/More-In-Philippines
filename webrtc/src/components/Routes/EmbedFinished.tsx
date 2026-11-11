// The "done" screen after a booking or a pro bono request in the phone app: in the booking sheet,
// and as its own page at /app/booking-done when the booking page was opened full screen.
import { useLocation } from "react-router-dom";
import { Box, Button, Typography } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { useAppNavigate } from "../../hooks/useAppNavigate";

export type FinishedState = { title?: string; message?: string; notice?: string };

// A flow that finished (booking sent, certificate submitted) says so here instead of handing the
// user to /consultations or /home, which are other menu items of the embedding app.
export function Finished({ onDone, doneLabel = "Done" }: { onDone: (notice?: string) => void; doneLabel?: string }) {
  const { state } = useLocation();
  const { title, message, notice } = (state ?? {}) as FinishedState;
  return (
    <Box sx={{ textAlign: "center", p: 3, display: "grid", gap: 1.5, justifyItems: "center" }}>
      <Box sx={{ width: 64, height: 64, borderRadius: "50%", border: "1.5px solid", borderColor: "success.main", color: "success.main", display: "grid", placeItems: "center" }}>
        <CheckRoundedIcon sx={{ fontSize: 30 }} />
      </Box>
      <Typography variant="h5" component="h2" sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 600 }}>{title ?? "All done"}</Typography>
      {message && <Typography variant="body1" sx={{ whiteSpace: "pre-line" }}>{message}</Typography>}
      <Button variant="contained" fullWidth sx={{ minHeight: 48, textTransform: "none" }} onClick={() => onDone(notice)}>{doneLabel}</Button>
    </Box>
  );
}

/** /app/booking-done opened as a page: no sheet to close, so Done goes to Consultations. */
export default function EmbedFinishedPage() {
  const navigate = useAppNavigate();
  return (
    <Box sx={{ minHeight: "70dvh", display: "grid", alignContent: "center" }}>
      <Finished doneLabel="Go to Consultations" onDone={() => navigate("/consultations", { replace: true })} />
    </Box>
  );
}
