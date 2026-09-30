import { useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Fab, MenuItem, Select, Stack, Tab, Tabs, TextField, ToggleButton,
  ToggleButtonGroup, Typography,
} from "@mui/material";
import ReportProblemIcon from "@mui/icons-material/ReportProblem";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { useTokenState } from "../States/AuthStates";
import { getAppVersion } from "./appVersion";
import {
  ClientLogEntry,
  formatLogEntries,
  getRecentLogs,
  trimLogsToByteBudget,
} from "./clientLogBuffer";
import { getPeerSummaries, toEscalationDigest } from "../Video/sessionDiagnostics";

const SEVERITIES = [
  { value: "critical", label: "Critical — system down / data loss" },
  { value: "grave", label: "Grave — major function broken" },
  { value: "serious", label: "Serious — significant impact, workaround exists" },
  { value: "normal", label: "Normal — everyday bug" },
  { value: "minor", label: "Minor — cosmetic issue" },
  { value: "wishlist", label: "Wishlist — feature request" },
];

/** Which GitHub repo this ticket should be routed to. Defaults to "maintainer" -- the
 * server (`guess_target_repo`) applies the same default when this field is omitted, so an
 * untouched dropdown and a legacy client that doesn't send this field behave identically.
 * The reporter's choice here is final -- the backend doesn't silently override it. */
const TARGET_REPOS = [
  { value: "maintainer", label: "MIL - Online developers (software bug)" },
  { value: "host", label: "This deployment's operator (account/data/service issue)" },
];

type ClientLogMode = "latest_error" | "last_20";

/** Mirrors the backend's MAX_CLIENT_LOG_BYTES (support_tickets.rs) so the client trims to the
 * same budget the server would otherwise reject. */
const MAX_CLIENT_LOGS_BYTES = 32 * 1024;
const MAX_DIAGNOSTIC_CONTEXT_BYTES = 16 * 1024;

interface LogAttachmentPanelProps {
  mode: ClientLogMode;
  onModeChange: (mode: ClientLogMode) => void;
  entries: ClientLogEntry[];
  droppedCount: number;
}

function LogAttachmentPanel({ mode, onModeChange, entries, droppedCount }: LogAttachmentPanelProps) {
  const preview = formatLogEntries(entries);

  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <ToggleButtonGroup
        size="small"
        exclusive
        value={mode}
        onChange={(_e, value) => value && onModeChange(value)}
      >
        <ToggleButton value="latest_error">Latest error only</ToggleButton>
        <ToggleButton value="last_20">Last 20 entries</ToggleButton>
      </ToggleButtonGroup>

      <Alert severity="info" icon={false}>
        Server-side logs from the backend are collected and attached automatically when you
        submit. You don't need to paste anything.
      </Alert>

      <Box
        data-testid="log-preview"
        component="pre"
        sx={{
          m: 0,
          p: 1.5,
          bgcolor: "grey.100",
          borderRadius: 1,
          fontFamily: "monospace",
          fontSize: "0.75rem",
          lineHeight: 1.5,
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          maxHeight: 240,
          overflowY: "auto",
        }}
      >
        {preview || "No client-side logs were captured in this session."}
      </Box>

      <Typography variant="caption" color="text.secondary">
        Attached: {entries.length} client log {entries.length === 1 ? "entry" : "entries"}
        {droppedCount > 0 ? ` · ${droppedCount} older omitted to stay within the size limit` : ""}
      </Typography>
    </Stack>
  );
}

/**
 * Floating "Report an Issue" action, mounted once at the app root. Available to every
 * authenticated role (client, lawyer, paralegal, super_admin) — the sole ticket-filing path
 * now (the lawyer-only BugReportPage and super_admin-only DebugCreateTicket were removed as
 * redundant/broken duplicates). Every ticket is filed as a GitHub issue by the backend's
 * outbox worker — there is no more in-platform ticket board to route to (issue #272 / AD-100
 * removed the Tech Admin role along with it). Debian reportbug-style:
 * open submission, severity levels, auto-collected client + server logs.
 */
function EscalationWidget() {
  const accessToken = useTokenState((state) => state.accessToken);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"details" | "logs">("details");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState("normal");
  const [targetRepo, setTargetRepo] = useState("maintainer");
  const [logMode, setLogMode] = useState<ClientLogMode>("last_20");
  const [logSnapshot, setLogSnapshot] = useState<ClientLogEntry[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Snapshot on open, not on submit: without this, the preview could show one set of entries
  // and the actual POST send a different one if something logged while the dialog was open.
  useEffect(() => {
    if (open) setLogSnapshot(getRecentLogs(20));
  }, [open]);

  // Hooks must run unconditionally, so this stays above the accessToken early return below.
  const { entries: logEntries, droppedCount } = useMemo(() => {
    let base: ClientLogEntry[];
    if (logMode === "latest_error") {
      const latest = [...logSnapshot].reverse().find((e) => e.level === "error" || e.level === "fatal");
      base = latest ? [latest] : [];
    } else {
      base = logSnapshot;
    }
    const trimmed = trimLogsToByteBudget(base, MAX_CLIENT_LOGS_BYTES);
    return { entries: trimmed, droppedCount: base.length - trimmed.length };
  }, [logSnapshot, logMode]);

  // Only authenticated sessions can file a ticket (create_ticket requires a bearer token) —
  // no point showing the widget to a guest.
  if (!accessToken) return null;

  const handleClose = () => {
    if (submitting) return;
    setOpen(false);
    setTab("details");
    setTitle("");
    setBody("");
    setSeverity("normal");
    setTargetRepo("maintainer");
    setLogMode("last_20");
    setLogSnapshot([]);
    setError(null);
  };

  const buildDiagnosticContext = () => {
    // recentErrors used to live here, but it's now redundant with client_logs and would
    // double the payload — keep just enough to debug "which build, which page" questions.
    let context: Record<string, unknown> = {
      userAgent: navigator.userAgent,
      route: window.location.pathname,
      appVersion: getAppVersion(),
      timestamp: new Date().toISOString(),
      clientLogMode: logMode,
      clientLogCount: logEntries.length,
    };
    // Only when this tab has actually been in a video room this page load — sessionDiagnostics
    // is a global recorder, so an empty getPeerSummaries() means "never joined one," not
    // "joined and saw nobody." Omitting it then avoids attaching a content-free
    // `{roomId:"unknown",peers:[]}` blob to every ticket filed from an unrelated page.
    // toEscalationDigest() already strips addresses and self-budgets to 8KB, since this can
    // reach a public GitHub issue — see sessionDiagnostics.ts's module header.
    if (getPeerSummaries().length > 0) {
      try {
        context.videoDiagnostics = JSON.parse(toEscalationDigest());
      } catch {
        // toEscalationDigest() swallows its own errors and returns "" on failure; JSON.parse("")
        // throws. Either way, a missing video digest must not break ticket filing.
      }
    }
    // Belt-and-braces: navigator.userAgent is attacker-influenceable in a hostile browser and
    // the server 400s the whole submission on overflow, so drop it rather than fail to file.
    if (JSON.stringify(context).length > MAX_DIAGNOSTIC_CONTEXT_BYTES) {
      const rest = { ...context };
      delete rest.userAgent;
      context = rest;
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
        target_repo: targetRepo,
        client_logs: logEntries,
        log_capture_mode: logMode,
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
        // Clear of whatever owns the bottom of the page. It has to float — every
        // authenticated role can file, including on pages with no top bar to live in — so the
        // offset is what keeps it out of the way: a chat composer on phones, and the session
        // room's 82px control band on desktop, where it sat over the left end of the bar.
        sx={{ position: "fixed", bottom: { xs: 92, sm: 96 }, left: 24, zIndex: 1300 }}
        aria-label="Report an issue"
      >
        <ReportProblemIcon />
      </Fab>

      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle>Report an Issue</DialogTitle>
        <Tabs
          value={tab}
          onChange={(_e, value) => setTab(value)}
          variant="fullWidth"
          sx={{ borderBottom: 1, borderColor: "divider" }}
        >
          <Tab label="Details" value="details" id="escalation-tab-details" aria-controls="escalation-panel-details" />
          <Tab
            label={`Logs (${logEntries.length})`}
            value="logs"
            id="escalation-tab-logs"
            aria-controls="escalation-panel-logs"
          />
        </Tabs>
        <DialogContent sx={{ minHeight: 340 }}>
          {tab === "details" && (
            <Stack
              spacing={2}
              sx={{ mt: 1 }}
              role="tabpanel"
              id="escalation-panel-details"
              aria-labelledby="escalation-tab-details"
            >
              <Typography variant="body2" color="text.secondary">
                Your browser's recent logs and the backend's recent logs are attached
                automatically — see the Logs tab to preview and choose how much to send.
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
              <Select value={targetRepo} onChange={(e) => setTargetRepo(e.target.value)} size="small">
                {TARGET_REPOS.map((t) => (
                  <MenuItem key={t.value} value={t.value}>{t.label}</MenuItem>
                ))}
              </Select>
            </Stack>
          )}
          {tab === "logs" && (
            <Box role="tabpanel" id="escalation-panel-logs" aria-labelledby="escalation-tab-logs">
              <LogAttachmentPanel
                mode={logMode}
                onModeChange={setLogMode}
                entries={logEntries}
                droppedCount={droppedCount}
              />
            </Box>
          )}
          {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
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
