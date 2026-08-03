import { useEffect, useState, useCallback } from "react";
import {
  Box, Typography, Tabs, Tab, Card, Stack, Chip, Button,
  ToggleButton, ToggleButtonGroup, Divider, CircularProgress,
} from "@mui/material";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { getActiveAuthContext, getNamespacedAccountInfo } from "../Utils/AuthContext";
import TicketDetailModal from "./TicketDetailModal";
import { SEVERITY_COLOR, TicketBucket, TicketListItem } from "./ticketTypes";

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
 * Tech Admin / Super Admin / Paralegal ticket board: buckets tickets by status, and opens a
 * TicketDetailModal for the full description, logs, resolution notes, and escalation history.
 * Also surfaces the Head Tech Admin approval queue for new Tech Admin accounts.
 */
function TechAdminDashboard() {
  const activeRole = getActiveAuthContext();
  const accountInfo = getNamespacedAccountInfo(activeRole);
  // Super admin already has Head-Tech-Admin-equivalent power on the backend
  // (see require_head_tech_admin), so treat it as Head here too.
  const isHead = activeRole === "super_admin" || Boolean(accountInfo?.isHeadTechAdmin);
  // Not available from accountInfo today (see TicketDetailModalProps) — the modal falls back
  // to permissive gating and lets the backend's 403/409 responses do the real enforcement.
  const currentUserId: number | null = null;

  const [bucket, setBucket] = useState<TicketBucket>("free");
  const [urgentOnly, setUrgentOnly] = useState(false);
  const [tickets, setTickets] = useState<TicketListItem[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);

  const [pending, setPending] = useState<PendingTechAdmin[]>([]);
  const [loadingPending, setLoadingPending] = useState(false);

  const fetchTickets = useCallback(async () => {
    setLoadingTickets(true);
    try {
      const resp = await api.get<TicketListItem[]>("/api/tickets", { params: { bucket, urgent_only: urgentOnly } });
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

  const claimFromCard = async (ticketId: number) => {
    try {
      await api.post(`/api/tickets/${ticketId}/claim`, {});
      showAlert("Ticket claimed", "success");
      fetchTickets();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  // Fewer params than TicketDetailModalProps.onActionComplete declares is fine — a callback
  // that ignores arguments its type offers is structurally assignable.
  const handleActionComplete = () => {
    setSelectedTicketId(null);
    fetchTickets();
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
      <Typography variant="h4" sx={{ fontWeight: 700, mb: 0.5 }}>Ticket Board</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {isHead ? "Logged in as Head Tech Admin" : "Logged in as Tech Admin"} — {bucket} bucket.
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

        <Stack spacing={1.5}>
          {tickets.map((t) => (
            <Box
              key={t.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedTicketId(t.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") setSelectedTicketId(t.id);
              }}
              sx={{
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1,
                p: 1.5,
                cursor: "pointer",
                "&:hover": { bgcolor: "action.hover" },
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5, flexWrap: "wrap" }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                  #{t.id} {t.title}
                </Typography>
                <Chip size="small" color={SEVERITY_COLOR[t.severity] ?? "default"} label={t.severity} />
                {t.needs_attention && <Chip size="small" color="warning" label="Overdue" />}
                <Chip size="small" label={t.status} />
                {t.is_urgent && <Chip size="small" color="error" variant="outlined" label="Urgent" />}
              </Stack>

              <Typography
                variant="body2"
                color="text.secondary"
                sx={{
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical",
                  overflow: "hidden",
                  mb: 0.5,
                }}
              >
                {t.body}
              </Typography>

              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <Typography variant="caption" color="text.secondary">
                  by {t.reporter_role} · filed {new Date(t.created_at).toLocaleDateString()}
                  {t.due_date ? ` · due ${new Date(t.due_date).toLocaleDateString()}` : ""}
                </Typography>
                {t.has_attached_logs && <Chip size="small" variant="outlined" label="Logs" />}
                {t.screenshot_key && <Chip size="small" variant="outlined" label="Screenshot" />}
              </Stack>

              {bucket === "free" && (
                <Box sx={{ mt: 1 }}>
                  <Button
                    size="small"
                    variant="contained"
                    onClick={(e) => {
                      e.stopPropagation();
                      claimFromCard(t.id);
                    }}
                  >
                    Claim
                  </Button>
                </Box>
              )}
            </Box>
          ))}
        </Stack>
      </Card>

      <TicketDetailModal
        open={selectedTicketId !== null}
        ticketId={selectedTicketId}
        currentUserId={currentUserId}
        isHead={isHead}
        onClose={() => setSelectedTicketId(null)}
        onActionComplete={handleActionComplete}
      />
    </Box>
  );
}

export default TechAdminDashboard;
