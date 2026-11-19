// The "done" screen after a booking or a pro bono request in the phone app: in the booking sheet,
// and as its own page at /app/booking-done when the booking page was opened full screen. After a
// Bitcoin payment it also lists who the consultation is with, when, and what was paid.
import { useLocation } from "react-router-dom";
import { Box, Button, Typography } from "@mui/material";
import CheckRoundedIcon from "@mui/icons-material/CheckRounded";
import { useAppNavigate } from "../../hooks/useAppNavigate";

// `next: "requests"` after a pro bono request: its Done leads to Requests, not Consultations.
export type FinishedState = {
  title?: string;
  message?: string;
  notice?: string;
  steps?: string[];
  rows?: { label: string; value: string }[];
  cancelBy?: string;
  next?: "requests";
};

// A flow that finished (booking sent, certificate submitted) says so here instead of handing the
// user to /consultations or /home, which are other menu items of the embedding app.
export function Finished({ onDone, doneLabel = "Done" }: { onDone: (notice?: string) => void; doneLabel?: string }) {
  const { state } = useLocation();
  const { notice, ...shown } = (state ?? {}) as FinishedState;
  return <FinishedView {...shown} doneLabel={doneLabel} onDone={() => onDone(notice)} />;
}

/** The same screen with its content passed in, for a page that finishes without navigating. */
export function FinishedView({
  title,
  message,
  steps,
  rows,
  cancelBy,
  doneLabel = "Done",
  onDone,
}: Omit<FinishedState, "notice"> & { doneLabel?: string; onDone: () => void }) {
  return (
    <Box sx={{ textAlign: "center", p: 3, display: "grid", gap: 1.5, justifyItems: "center" }}>
      <Box sx={{ width: 64, height: 64, borderRadius: "50%", border: "1.5px solid", borderColor: "success.main", color: "success.main", display: "grid", placeItems: "center" }}>
        <CheckRoundedIcon sx={{ fontSize: 30 }} />
      </Box>
      <Typography variant="h5" component="h2" sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontWeight: 600 }}>{title ?? "All done"}</Typography>
      {steps && steps.length > 0 && (
        <Box component="ol" sx={{ m: 0, p: 0, listStyle: "none", display: "grid", gap: 1.5, textAlign: "left", width: "100%" }}>
          {steps.map((step, i) => (
            <Box component="li" key={step} sx={{ display: "flex", gap: 1.5, alignItems: "flex-start" }}>
              <Box aria-hidden sx={{ width: 26, height: 26, borderRadius: "50%", bgcolor: "action.hover", display: "grid", placeItems: "center", fontWeight: 600, fontSize: 13, flex: "none" }}>
                {i + 1}
              </Box>
              <Typography variant="body1">{step}</Typography>
            </Box>
          ))}
        </Box>
      )}
      {message && <Typography variant="body1" sx={{ whiteSpace: "pre-line" }}>{message}</Typography>}
      {cancelBy && <Typography variant="body1">Cancel by <Box component="strong" sx={{ fontWeight: 600 }}>{cancelBy}</Box>.</Typography>}
      {rows && rows.length > 0 && (
        <Box component="dl" sx={{ m: 0, width: "100%", textAlign: "left", borderTop: 1, borderColor: "divider" }}>
          {rows.map((row) => (
            <Box key={row.label} sx={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 2, py: 1.5, borderBottom: 1, borderColor: "divider" }}>
              <Typography component="dt" variant="body2" color="text.secondary">{row.label}</Typography>
              <Typography component="dd" sx={{ m: 0, fontSize: 15, textAlign: "right", minWidth: 0 }}>{row.value}</Typography>
            </Box>
          ))}
        </Box>
      )}
      <Button variant="contained" fullWidth sx={{ minHeight: 48, textTransform: "none" }} onClick={onDone}>{doneLabel}</Button>
    </Box>
  );
}

/** /app/booking-done opened as a page: no sheet to close, so Done goes to Consultations, or to
 *  Requests after a pro bono request. */
export default function EmbedFinishedPage() {
  const navigate = useAppNavigate();
  const requests = (useLocation().state as FinishedState | null)?.next === "requests";
  return (
    <Box sx={{ minHeight: "70dvh", display: "grid", alignContent: "center" }}>
      <Finished
        doneLabel={requests ? "Go to Requests" : "Go to Consultations"}
        onDone={() => navigate(requests ? "/requests" : "/consultations", { replace: true })}
      />
    </Box>
  );
}
