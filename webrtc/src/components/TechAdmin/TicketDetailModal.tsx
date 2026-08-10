import { useEffect, useState } from "react";
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip,
  CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  MenuItem, Select, Stack, Tab, Tabs, TextField, Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { formatLogEntries } from "../ErrorHandling/clientLogBuffer";
import {
  ESCALATION_URGENCIES, EscalationUrgency, parseAttachedLogs, SEVERITY_COLOR,
  TicketAction, TicketEscalationHistoryItem, TicketItem,
} from "./ticketTypes";

export interface TicketDetailModalProps {
  open: boolean;
  /** Fetches GET /api/tickets/{id} on open — the board list no longer carries the heavy
   * attached_logs/diagnostic_context payloads, so the modal always fetches its own detail. */
  ticketId: number | null;
  /** Null if unavailable from the caller's auth context. When null, actions are shown
   * permissively and left to the backend's 403/409 responses to gate — see TechAdminDashboard. */
  currentUserId: number | null;
  isHead: boolean;
  onClose: () => void;
  onActionComplete: (action: TicketAction, ticketId: number) => void;
}

const DELIVERY_STATUS_COLOR: Record<string, "success" | "error" | "warning" | "default"> = {
  github_issue: "success",
  logged_fallback: "warning",
  failed: "error",
};

function LogPre({ text }: { text: string }) {
  return (
    <Box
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
      {text}
    </Box>
  );
}

interface ResolveTicketDialogProps {
  open: boolean;
  ticketId: number;
  onCancel: () => void;
  onResolved: () => void;
}

function ResolveTicketDialog({ open, ticketId, onCancel, onResolved }: ResolveTicketDialogProps) {
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await api.post(`/api/tickets/${ticketId}/resolve`, { resolution_notes: notes.trim() });
      showAlert("Ticket resolved", "success");
      onResolved();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>Resolve Ticket</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField
            label="Resolution notes"
            required
            multiline
            minRows={4}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            helperText="What was the fix? This is stored on the ticket permanently."
            fullWidth
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={submitting}>Cancel</Button>
        <Button
          variant="contained"
          onClick={handleSubmit}
          disabled={submitting || !notes.trim()}
          startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
        >
          {submitting ? "Resolving…" : "Resolve"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

interface EscalateTicketDialogProps {
  open: boolean;
  ticket: TicketItem;
  onCancel: () => void;
  onEscalated: () => void;
}

function EscalateTicketDialog({ open, ticket, onCancel, onEscalated }: EscalateTicketDialogProps) {
  const [title, setTitle] = useState(ticket.title);
  const [body, setBody] = useState("");
  const [urgency, setUrgency] = useState<EscalationUrgency>("high");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(ticket.title);
      setBody("");
      setUrgency("high");
      setError(null);
    }
  }, [open, ticket.title]);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const resp = await api.post(`/api/tickets/${ticket.id}/escalate`, { title, body, urgency });
      showAlert(
        `Escalated — delivery: ${resp.data.escalation_delivery_status}${
          resp.data.escalation_reference_url ? ` (${resp.data.escalation_reference_url})` : ""
        }`,
        "success"
      );
      onEscalated();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={submitting ? undefined : onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>Escalate to Maintainers</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info">
            The reporter's description, the attached client logs and the server logs captured
            with this ticket are sent to the maintainer team automatically. Escalating also
            tightens the SLA deadline to 24 hours.
          </Alert>
          <TextField
            label="Escalation title"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            fullWidth
          />
          <TextField
            label="What the maintainers need to know"
            required
            multiline
            minRows={4}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            fullWidth
          />
          <Select value={urgency} onChange={(e) => setUrgency(e.target.value as EscalationUrgency)} size="small">
            {ESCALATION_URGENCIES.map((u) => (
              <MenuItem key={u.value} value={u.value}>{u.label}</MenuItem>
            ))}
          </Select>
          <Typography variant="caption" color="text.secondary">
            If MAINTAINER_GITHUB_TOKEN/MAINTAINER_ESCALATION_REPO aren't set on the backend,
            this logs instead of filing a real GitHub issue.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel} disabled={submitting}>Cancel</Button>
        <Button
          variant="contained"
          color="warning"
          onClick={handleSubmit}
          disabled={submitting || !title.trim() || !body.trim()}
          startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
        >
          {submitting ? "Escalating…" : "Submit Escalation"}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function TicketDetailModal({
  open,
  ticketId,
  currentUserId,
  isHead,
  onClose,
  onActionComplete,
}: TicketDetailModalProps) {
  const [tab, setTab] = useState<"overview" | "logs" | "escalation">("overview");
  const [ticket, setTicket] = useState<TicketItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [escalateOpen, setEscalateOpen] = useState(false);

  const [history, setHistory] = useState<TicketEscalationHistoryItem[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || ticketId === null) {
      setTicket(null);
      setTab("overview");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .get<TicketItem>(`/api/tickets/${ticketId}`)
      .then((r) => {
        if (!cancelled) setTicket(r.data);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(extractApiError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ticketId]);

  // Reset history whenever the ticket changes so a second ticket doesn't show the first one's
  // history; fetched lazily, only once the Escalation tab is first opened.
  useEffect(() => {
    setHistory(null);
    setHistoryError(null);
  }, [ticketId]);

  useEffect(() => {
    if (!open || ticketId === null || tab !== "escalation" || history !== null) return;
    let cancelled = false;
    setHistoryLoading(true);
    api
      .get<TicketEscalationHistoryItem[]>(`/api/tickets/${ticketId}/escalation-history`)
      .then((r) => {
        if (!cancelled) setHistory(r.data ?? []);
      })
      .catch((err) => {
        if (!cancelled) setHistoryError(extractApiError(err));
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, ticketId, tab, history]);

  const runAction = async (action: TicketAction, payload?: unknown) => {
    if (!ticket) return;
    setBusy(true);
    setActionError(null);
    try {
      await api.post(`/api/tickets/${ticket.id}/${action}`, payload ?? {});
      showAlert(`Ticket ${action} succeeded`, "success");
      onActionComplete(action, ticket.id);
    } catch (err) {
      setActionError(extractApiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const parsedLogs = ticket ? parseAttachedLogs(ticket.attached_logs) : null;

  // currentUserId is often unavailable (see TicketDetailModalProps) — when null, be
  // permissive and let the backend's 403 (escalate)/409 (claim/resolve conflicts) do the
  // actual gating, surfacing its message rather than silently hiding the button.
  const isAssigneeOrUnknown =
    ticket !== null && (currentUserId === null || ticket.assignee_tech_admin_id === currentUserId);
  const canClaim = ticket?.status === "free" && ticket.assignee_tech_admin_id === null;
  const canUnclaim = ticket?.status === "ongoing" && isAssigneeOrUnknown;
  const canResolve = ticket !== null && ticket.status !== "resolved" && (isAssigneeOrUnknown || isHead);
  // Escalation is assignee-only even for Head — escalate_ticket returns Forbidden otherwise.
  const canEscalate = ticket?.status === "ongoing" && isAssigneeOrUnknown;

  const hasValidScreenshot =
    typeof ticket?.screenshot_key === "string" && ticket.screenshot_key.startsWith("data:image/");

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
        {loading && (
          <DialogContent sx={{ display: "flex", justifyContent: "center", p: 6 }}>
            <CircularProgress />
          </DialogContent>
        )}

        {!loading && loadError && (
          <DialogContent>
            <Alert severity="error">{loadError}</Alert>
          </DialogContent>
        )}

        {!loading && !loadError && ticket && (
          <>
            <DialogTitle>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <Typography variant="h6" component="span">#{ticket.id} {ticket.title}</Typography>
                <Chip size="small" color={SEVERITY_COLOR[ticket.severity] ?? "default"} label={ticket.severity} />
                {ticket.is_urgent && <Chip size="small" color="warning" label="Urgent" />}
                {ticket.needs_attention && <Chip size="small" color="error" label="Overdue" />}
                <Chip size="small" label={ticket.status} />
                <Chip size="small" variant="outlined" label={`by ${ticket.reporter_role}`} />
              </Stack>
            </DialogTitle>

            <Tabs value={tab} onChange={(_e, v) => setTab(v)} variant="fullWidth" sx={{ borderBottom: 1, borderColor: "divider" }}>
              <Tab label="Overview" value="overview" />
              <Tab label="Logs" value="logs" />
              <Tab
                label={`Escalation${history && history.length > 0 ? ` (${history.length})` : ""}`}
                value="escalation"
              />
            </Tabs>

            <DialogContent dividers sx={{ minHeight: 420 }}>
              {tab === "overview" && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">Reported</Typography>
                    <Typography variant="body2">
                      {new Date(ticket.created_at).toLocaleString()} — reporter{" "}
                      {ticket.reporter_user_id ?? "(deleted account)"}
                    </Typography>
                  </Stack>
                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">Assignee</Typography>
                    <Typography variant="body2">
                      {ticket.assignee_tech_admin_id ?? "Unassigned"}
                    </Typography>
                  </Stack>
                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">Due</Typography>
                    <Typography variant="body2" color={ticket.needs_attention ? "error" : "text.primary"}>
                      {ticket.due_date ? new Date(ticket.due_date).toLocaleString() : "—"}
                    </Typography>
                  </Stack>
                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">Updated</Typography>
                    <Typography variant="body2">{new Date(ticket.updated_at).toLocaleString()}</Typography>
                  </Stack>
                  {ticket.resolved_at && (
                    <Stack spacing={0.5}>
                      <Typography variant="caption" color="text.secondary">Resolved</Typography>
                      <Typography variant="body2">{new Date(ticket.resolved_at).toLocaleString()}</Typography>
                    </Stack>
                  )}

                  <Divider />

                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">Description</Typography>
                    <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>{ticket.body}</Typography>
                  </Stack>

                  {(ticket.resolution_notes || ticket.resolved_at) && (
                    <Stack spacing={0.5}>
                      <Typography variant="caption" color="text.secondary">Resolution</Typography>
                      <Typography variant="body2" sx={{ whiteSpace: "pre-wrap" }}>
                        {ticket.resolution_notes ?? "(no notes recorded)"}
                      </Typography>
                    </Stack>
                  )}

                  {hasValidScreenshot && (
                    <Stack spacing={0.5}>
                      <Typography variant="caption" color="text.secondary">Screenshot</Typography>
                      <Box
                        component="img"
                        src={ticket.screenshot_key as string}
                        alt="Reporter screenshot"
                        sx={{ maxWidth: "100%", maxHeight: 360, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
                      />
                    </Stack>
                  )}
                </Stack>
              )}

              {tab === "logs" && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  {parsedLogs ? (
                    <>
                      <Typography variant="caption" color="text.secondary">
                        Mode: {parsedLogs.mode === "latest_error" ? "Latest error only" : "Last 20 entries"} · collected{" "}
                        {new Date(parsedLogs.collected_at).toLocaleString()}
                      </Typography>
                      <Accordion defaultExpanded>
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                          Client logs ({parsedLogs.client.length})
                        </AccordionSummary>
                        <AccordionDetails>
                          <LogPre text={formatLogEntries(parsedLogs.client) || "No client-side logs were captured."} />
                        </AccordionDetails>
                      </Accordion>
                      <Accordion defaultExpanded>
                        <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                          Server logs ({parsedLogs.server.length})
                        </AccordionSummary>
                        <AccordionDetails>
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                            Captured on the backend at ticket creation.
                          </Typography>
                          <LogPre
                            text={
                              parsedLogs.server
                                .map((e) => `${e.ts}  ${e.level}  ${e.target ?? ""}: ${e.message}`)
                                .join("\n") || "No server errors were captured at filing time."
                            }
                          />
                        </AccordionDetails>
                      </Accordion>
                    </>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      No logs were attached to this ticket.
                    </Typography>
                  )}

                  {ticket.log_text && (
                    <Accordion>
                      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                        Legacy pasted log text
                      </AccordionSummary>
                      <AccordionDetails>
                        <LogPre text={ticket.log_text} />
                      </AccordionDetails>
                    </Accordion>
                  )}
                </Stack>
              )}

              {tab === "escalation" && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  {ticket.escalated_at ? (
                    <Stack spacing={1}>
                      <Typography variant="subtitle2">Current escalation</Typography>
                      <Typography variant="body2">{ticket.escalation_title}</Typography>
                      <Typography variant="body2" color="text.secondary">{ticket.escalation_body}</Typography>
                      <Stack direction="row" spacing={1}>
                        {ticket.escalation_urgency && (
                          <Chip size="small" label={ticket.escalation_urgency} />
                        )}
                        {ticket.escalation_delivery_status && (
                          <Chip
                            size="small"
                            color={DELIVERY_STATUS_COLOR[ticket.escalation_delivery_status] ?? "default"}
                            label={ticket.escalation_delivery_status}
                          />
                        )}
                      </Stack>
                      {ticket.escalation_reference_url && (
                        <Typography variant="caption">
                          <a href={ticket.escalation_reference_url} target="_blank" rel="noreferrer">
                            {ticket.escalation_reference_url}
                          </a>
                        </Typography>
                      )}
                    </Stack>
                  ) : (
                    <Typography variant="body2" color="text.secondary">
                      This ticket has not been escalated.
                    </Typography>
                  )}

                  <Divider />

                  <Typography variant="subtitle2">Escalation history</Typography>
                  {historyLoading && <CircularProgress size={20} />}
                  {historyError && <Alert severity="warning">{historyError}</Alert>}
                  {history && history.length === 0 && !historyLoading && (
                    <Typography variant="body2" color="text.secondary">No prior escalations.</Typography>
                  )}
                  {history && history.length > 0 && (
                    <Stack spacing={1.5}>
                      {history.map((h) => (
                        <Box key={h.id} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1.5 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>{h.title}</Typography>
                          <Typography variant="body2" color="text.secondary">{h.body}</Typography>
                          <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                            <Chip size="small" label={h.urgency} />
                            <Chip size="small" label={h.delivery_status} />
                          </Stack>
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            {new Date(h.created_at).toLocaleString()}
                          </Typography>
                        </Box>
                      ))}
                    </Stack>
                  )}
                </Stack>
              )}

              {actionError && <Alert severity="error" sx={{ mt: 2 }}>{actionError}</Alert>}
            </DialogContent>

            <DialogActions>
              <Button onClick={onClose}>Close</Button>
              {canClaim && (
                <Button variant="contained" disabled={busy} onClick={() => runAction("claim")}>
                  Claim
                </Button>
              )}
              {canUnclaim && (
                <Button disabled={busy} onClick={() => runAction("unclaim")}>
                  Unclaim
                </Button>
              )}
              {canEscalate && (
                <Button color="warning" disabled={busy} onClick={() => setEscalateOpen(true)}>
                  Escalate…
                </Button>
              )}
              {canResolve && (
                <Button variant="contained" disabled={busy} onClick={() => setResolveOpen(true)}>
                  Resolve…
                </Button>
              )}
            </DialogActions>
          </>
        )}
      </Dialog>

      {ticket && (
        <ResolveTicketDialog
          open={resolveOpen}
          ticketId={ticket.id}
          onCancel={() => setResolveOpen(false)}
          onResolved={() => {
            setResolveOpen(false);
            onActionComplete("resolve", ticket.id);
          }}
        />
      )}

      {ticket && (
        <EscalateTicketDialog
          open={escalateOpen}
          ticket={ticket}
          onCancel={() => setEscalateOpen(false)}
          onEscalated={() => {
            setEscalateOpen(false);
            onActionComplete("escalate", ticket.id);
          }}
        />
      )}
    </>
  );
}

export default TicketDetailModal;
