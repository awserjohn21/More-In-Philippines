import { useEffect, useState, useCallback } from "react";
import {
  Box, Typography, Tabs, Tab, Card, Stack, Chip, Button, TextField,
  ToggleButton, ToggleButtonGroup, Divider, Alert, CircularProgress,
} from "@mui/material";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { getActiveAuthContext, getNamespacedAccountInfo } from "../Utils/AuthContext";

type Bucket = "free" | "ongoing" | "resolved" | "escalated";

interface TicketItem {
  id: number;
  title: string;
  body: string;
  is_urgent: boolean;
  status: string;
  assignee_tech_admin_id: number | null;
  needs_attention: boolean;
  escalation_delivery_status: string | null;
  escalation_reference_url: string | null;
  log_text: string | null;
  screenshot_key: string | null;
  reporter_role: string;
  severity: string;
}

const SEVERITY_COLOR: Record<string, "error" | "warning" | "info" | "default"> = {
  critical: "error",
  grave: "error",
  serious: "warning",
  normal: "info",
  minor: "default",
  wishlist: "default",
};

interface PendingTechAdmin {
  user_id: number;
  npub: string;
  full_name: string | null;
  department: string | null;
  approval_status: string;
  /** Set when a Host has withdrawn the account's access. Orthogonal to approval_status. */
  deactivated_at: string | null;
}

/**
 * PROOF OF CONCEPT — a single-page throwaway dashboard for exercising the Tech Admin
 * backend (ticket board + approvals) before the real TechAdmin/* frontend lands.
 */
function TechAdminDashboard() {
  const activeRole = getActiveAuthContext();
  const accountInfo = getNamespacedAccountInfo(activeRole);
  // Super admin already has Head-Tech-Admin-equivalent power on the backend
  // (see require_head_tech_admin), so treat it as Head here too.
  const isHead = activeRole === "super_admin" || Boolean(accountInfo?.isHeadTechAdmin);

  const [bucket, setBucket] = useState<Bucket>("free");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [tickets, setTickets] = useState<TicketItem[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);

  const [pending, setPending] = useState<PendingTechAdmin[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);

  const [escalatingId, setEscalatingId] = useState<number | null>(null);
  const [escalationTitle, setEscalationTitle] = useState("");
  const [escalationBody, setEscalationBody] = useState("");
  const [escalationUrgency, setEscalationUrgency] = useState("high");

  const fetchTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const resp = await api.get("/api/tickets", { params: { bucket, urgent_only: urgentOnly } });
      setTickets(resp.data ?? []);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setLoadingTickets(false);
    }
  }, [bucket, urgentOnly]);

  const fetchPending = useCallback(async () => {
    if (!isHead) return;
    setLoadingPending(true);
    try {
      const resp = await api.get("/api/techadmin/pending");
      setPending(resp.data ?? []);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setLoadingPending(false);
    }
  }, [isHead]);

  useEffect(() => { fetchTickets(); }, [fetchTickets]);
  useEffect(() => { fetchPending(); }, [fetchPending]);

  const deleteTechAdmin = async (npub: string) => {
    if (!window.confirm(
      "Permanently delete this account? This cannot be undone. " +
      "Accounts with any activity history must be deactivated instead."
    )) return;

    try {
      await api.delete(`/api/techadmin/pending/${encodeURIComponent(npub)}/delete`);
      showAlert("Tech admin deleted", "success");
      fetchPending();
    } catch (err) {
      // The backend refuses to erase an account that filed, was assigned, escalated or issued
      // anything — the reversible action (deactivate) now lives on the accounts tab, which is
      // Super-Admin-only, so this pending-queue Delete just surfaces the reason.
      showAlert(extractApiError(err), "danger");
    }
  };

  const act = async (action: string, ticketId: number, body?: unknown) => {
    try {
      await api.post(`/api/tickets/${ticketId}/${action}`, body ?? {});
      showAlert(`Ticket ${action} succeeded`, "success");
      fetchTickets();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  const submitEscalation = async (ticketId: number) => {
    try {
      const resp = await api.post(`/api/tickets/${ticketId}/escalate`, {
        title: escalationTitle,
        body: escalationBody,
        urgency: escalationUrgency,
      });
      showAlert(
        `Escalated — delivery: ${resp.data.escalation_delivery_status}${resp.data.escalation_reference_url ? ` (${resp.data.escalation_reference_url})` : ""}`,
        "success"
      );
      setEscalatingId(null);
      setEscalationTitle("");
      setEscalationBody("");
      fetchTickets();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  const approveTechAdmin = async (npub: string) => {
    try {
      await api.post(`/api/techadmin/pending/${npub}/approve`);
      showAlert("Tech admin approved", "success");
      fetchPending();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  const rejectTechAdmin = async (npub: string) => {
    try {
      await api.post(`/api/techadmin/pending/${npub}/reject`, {});
      showAlert("Tech admin rejected", "success");
      fetchPending();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  return (
    <Box sx={{ maxWidth: 900, mx: "auto", p: 3 }}>
      <Typography variant="h4" sx={{ fontWeight: 700, mb: 0.5 }}>Tech Admin Dashboard (POC)</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        Throwaway UI for testing the backend — {isHead ? "logged in as Head Tech Admin" : "logged in as Tech Admin"}.
      </Typography>

      {isHead && (
        <Card sx={{ p: 2, mb: 3 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>Pending Tech Admin Approvals</Typography>
          {loadingPending && <CircularProgress size={20} />}
          {!loadingPending && pending.length === 0 && (
            <Typography variant="body2" color="text.secondary">No pending applications.</Typography>
          )}
          <Stack spacing={1}>
            {pending.map((p) => (
              <Box key={p.npub} sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1.5 }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{p.full_name ?? "(no name)"}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>{p.npub}</Typography>
                  {p.department && <Chip size="small" label={p.department} sx={{ ml: 1 }} />}
                  {p.deactivated_at && <Chip size="small" color="warning" label="Deactivated" sx={{ ml: 1 }} />}
                </Box>
                <Stack direction="row" spacing={1}>
                  <Button size="small" variant="contained" onClick={() => approveTechAdmin(p.npub)}>Approve</Button>
                  <Button size="small" variant="outlined" color="error" onClick={() => rejectTechAdmin(p.npub)}>Reject</Button>
                  <Button size="small" variant="text" color="error" onClick={() => deleteTechAdmin(p.npub)}>Delete</Button>
                </Stack>
              </Box>
            ))}
          </Stack>
        </Card>
      )}

      <Card sx={{ p: 2 }}>
        <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
          <Tabs value={bucket} onChange={(_e, v) => setBucket(v)}>
            <Tab label="Free" value="free" />
            <Tab label="Ongoing" value="ongoing" />
            <Tab label="Resolved" value="resolved" />
            <Tab label="Escalated" value="escalated" />
          </Tabs>
          <ToggleButtonGroup size="small" value={urgentOnly ? "urgent" : null} exclusive onChange={() => setUrgentOnly((v) => !v)}>
            <ToggleButton value="urgent">Urgent only</ToggleButton>
          </ToggleButtonGroup>
        </Stack>

        <Divider sx={{ mb: 2 }} />

        {loadingTickets && <CircularProgress size={20} />}
        {!loadingTickets && tickets.length === 0 && (
          <Typography variant="body2" color="text.secondary">No tickets in this bucket.</Typography>
        )}

        <Stack spacing={2}>
          {tickets.map((t) => (
            <Box key={t.id} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, p: 2 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>#{t.id} {t.title}</Typography>
                <Chip size="small" color={SEVERITY_COLOR[t.severity] ?? "default"} label={t.severity} />
                {t.needs_attention && <Chip size="small" color="warning" label="Overdue" />}
                <Chip size="small" label={t.status} />
                <Chip size="small" variant="outlined" label={`by ${t.reporter_role}`} />
              </Stack>
              <Typography variant="body2" sx={{ mb: 1 }}>{t.body}</Typography>
              {t.log_text && (
                <Box component="pre" sx={{ bgcolor: "grey.100", p: 1, borderRadius: 1, fontSize: "0.75rem", overflowX: "auto", mb: 1 }}>
                  {t.log_text}
                </Box>
              )}
              {t.escalation_reference_url && (
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                  Escalation: {t.escalation_delivery_status} —{" "}
                  <a href={t.escalation_reference_url} target="_blank" rel="noreferrer">{t.escalation_reference_url}</a>
                </Typography>
              )}

              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
                {bucket === "free" && <Button size="small" variant="contained" onClick={() => act("claim", t.id)}>Claim</Button>}
                {bucket === "ongoing" && (
                  <>
                    <Button size="small" onClick={() => act("unclaim", t.id)}>Unclaim</Button>
                    <Button size="small" variant="contained" onClick={() => act("resolve", t.id, { resolution_notes: "Resolved via POC UI" })}>Resolve</Button>
                    <Button size="small" color="warning" onClick={() => setEscalatingId(t.id)}>Escalate</Button>
                  </>
                )}
              </Stack>

              {escalatingId === t.id && (
                <Stack spacing={1} sx={{ mt: 2, p: 1.5, bgcolor: "grey.50", borderRadius: 1 }}>
                  <TextField size="small" label="Escalation title" value={escalationTitle} onChange={(e) => setEscalationTitle(e.target.value)} />
                  <TextField size="small" label="Escalation notes" multiline rows={2} value={escalationBody} onChange={(e) => setEscalationBody(e.target.value)} />
                  <TextField size="small" label="Urgency" value={escalationUrgency} onChange={(e) => setEscalationUrgency(e.target.value)} />
                  <Stack direction="row" spacing={1}>
                    <Button size="small" variant="contained" onClick={() => submitEscalation(t.id)}>Submit Escalation</Button>
                    <Button size="small" onClick={() => setEscalatingId(null)}>Cancel</Button>
                  </Stack>
                  <Alert severity="info" sx={{ fontSize: "0.75rem" }}>
                    If MAINTAINER_GITHUB_TOKEN/MAINTAINER_ESCALATION_REPO aren't set on the backend, this logs instead of filing a real GitHub issue.
                  </Alert>
                </Stack>
              )}
            </Box>
          ))}
        </Stack>
      </Card>
    </Box>
  );
}

export default TechAdminDashboard;
