import { useState } from "react";
import {
  Alert, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Fab, MenuItem, Select, Stack, TextField, Typography,
} from "@mui/material";
import ReportProblemIcon from "@mui/icons-material/ReportProblem";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { useTokenState } from "../States/AuthStates";
import { getRecentErrors } from "./errorRingBuffer";

const SEVERITIES = [
  { value: "critical", label: "Critical — system down / data loss" },
  { value: "grave", label: "Grave — major function broken" },
  { value: "serious", label: "Serious — significant impact, workaround exists" },
  { value: "normal", label: "Normal — everyday bug" },
  { value: "minor", label: "Minor — cosmetic issue" },
  { value: "wishlist", label: "Wishlist — feature request" },
];

const MAX_DIAGNOSTIC_CONTEXT_BYTES = 16 * 1024;

/**
 * Floating "Report an Issue" action, mounted once at the app root. Available to every
 * authenticated role (client, lawyer, paralegal, tech_admin, super_admin) — supersedes the
 * lawyer-only BugReportPage.tsx for the reporting path. Debian reportbug-style: open
 * submission, severity levels, auto-collected diagnostic context.
 */
function EscalationWidget() {
  const accessToken = useTokenState((state) => state.accessToken);
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState("normal");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only authenticated sessions can file a ticket (create_ticket requires a bearer token) —
  // no point showing the widget to a guest.
  if (!accessToken) return null;

  const handleClose = () => {
    if (submitting) return;
    setOpen(false);
    setTitle("");
    setBody("");
    setSeverity("normal");
    setError(null);
  };

  const buildDiagnosticContext = () => {
    let recentErrors = getRecentErrors();
    let context = {
      userAgent: navigator.userAgent,
      route: window.location.pathname,
      appVersion: (import.meta as { env?: { VITE_APP_VERSION?: string } }).env?.VITE_APP_VERSION ?? "unknown",
      timestamp: new Date().toISOString(),
      recentErrors,
    };
    // Server caps diagnostic_context at 16 KB — trim recentErrors client-side first so a
    // pathological error message can't get the whole submission rejected.
    while (JSON.stringify(context).length > MAX_DIAGNOSTIC_CONTEXT_BYTES && recentErrors.length > 0) {
      recentErrors = recentErrors.slice(1);
      context = { ...context, recentErrors };
    }
    return context;
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await api.post("/api/tickets", {
        title,
        body,
        severity,
        diagnostic_context: buildDiagnosticContext(),
      });
      showAlert("Issue reported — thank you.", "success");
      handleClose();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Fab
        color="primary"
        size="medium"
        onClick={() => setOpen(true)}
        sx={{ position: "fixed", bottom: 24, right: 24, zIndex: 1300 }}
        aria-label="Report an issue"
      >
        <ReportProblemIcon />
      </Fab>

      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle>Report an Issue</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Browser, current page, and recent console errors are attached automatically.
            </Typography>
            <TextField
              label="Title"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              fullWidth
            />
            <TextField
              label="Description"
              required
              multiline
              minRows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              fullWidth
            />
            <Select value={severity} onChange={(e) => setSeverity(e.target.value)} size="small">
              {SEVERITIES.map((s) => (
                <MenuItem key={s.value} value={s.value}>{s.label}</MenuItem>
              ))}
            </Select>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleClose} disabled={submitting}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleSubmit}
            disabled={submitting || !title || !body}
            startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {submitting ? "Submitting…" : "Submit"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

export default EscalationWidget;
