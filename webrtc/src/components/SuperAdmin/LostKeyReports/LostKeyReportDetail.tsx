import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle,
  Divider, Skeleton, Stack, TextField, Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader, SectionRule } from "../hostChrome";
import {
  declineLostKeyReport, fetchLostKeyReport, LOST_KEYS_PATH, LostKeyReportDetail as Detail,
  reinstateLostKeyReport, shortNpub, STATUS_LABEL, statusColor,
} from "./lostKeyReportsApi";

const NOTE_MAX = 500;

type Action = "reinstate" | "decline";

const ACTION_COPY: Record<Action, { title: string; body: string; confirm: string }> = {
  reinstate: {
    title: "Reinstate this key?",
    body:
      "The report was a mistake. The key can sign in again, and the lawyer verifies again in VD " +
      "before they are treated as verified.",
    confirm: "Reinstate key",
  },
  decline: {
    title: "Decline this report?",
    body:
      "The key stays marked as lost and cannot sign in. The lawyer can still verify with a new key " +
      "and be moved over.",
    confirm: "Decline report",
  },
};

/** One lost-key report: who, what it touches, the audit trail, and the decision. */
export default function LostKeyReportDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [report, setReport] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      setReport(await fetchLostKeyReport(id));
    } catch (e) {
      setError(extractApiError(e));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  const closeDialog = () => { setAction(null); setNote(""); setActionError(null); };

  const confirm = async () => {
    if (!report || !action) return;
    setBusy(true);
    setActionError(null);
    try {
      const run = action === "reinstate" ? reinstateLostKeyReport : declineLostKeyReport;
      await run(report.id, note.trim());
      showAlert(action === "reinstate" ? "Key reinstated." : "Report declined.", "success");
      closeDialog();
      await load();
    } catch (e) {
      setActionError(extractApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Button
      startIcon={<ArrowBackIcon />}
      onClick={() => navigate(LOST_KEYS_PATH)}
      sx={{ mb: 2, textTransform: "none", ml: -1 }}
    >
      Back to lost-key reports
    </Button>
  );

  if (loading && !report) return <Box>{back}<Skeleton variant="rounded" height={240} /></Box>;
  if (error || !report) return <Box>{back}<Alert severity="error">{error ?? "Report not found"}</Alert></Box>;

  const pending = report.status === "pending";
  const { affected } = report;

  return (
    <Box sx={{ maxWidth: 860 }}>
      {back}
      <HostPageHeader
        title={report.lawyer_name ?? shortNpub(report.current_npub)}
        eyebrow="Lost-key report"
        right={<Chip size="small" label={STATUS_LABEL[report.status]} color={statusColor(report.status)} />}
      />

      <Typography variant="body2" sx={{ mb: 0.5 }}>
        Reported {new Date(report.reported_at).toLocaleString()} for key{" "}
        <span title={report.reported_npub}>{shortNpub(report.reported_npub)}</span>.
      </Typography>
      {report.status !== "pending" && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
          {STATUS_LABEL[report.status]}
          {report.decided_by ? ` by ${report.decided_by.name ?? shortNpub(report.decided_by.npub)}` : ""}
          {report.decided_at ? ` on ${new Date(report.decided_at).toLocaleString()}` : ""}.
          {report.new_npub ? ` New key: ${shortNpub(report.new_npub)}.` : ""}
          {report.decision_note ? ` Note: ${report.decision_note}` : ""}
        </Typography>
      )}

      {pending && (
        <Alert severity="warning" sx={{ my: 2 }}>
          <strong>Reinstate key</strong>: the report was a mistake; the key can sign in again and the
          lawyer verifies again in VD. <strong>Move to new account</strong>: the lawyer verified with a
          new key; link it to keep their history, and the old key stays refused.
        </Alert>
      )}

      <SectionRule label="What this touches" />
      <Stack spacing={0.5} sx={{ mb: 1 }}>
        <Typography variant="body2">
          Upcoming bookings: <strong>{affected.upcoming_bookings.length}</strong>
        </Typography>
        {affected.upcoming_bookings.map((b) => (
          <Typography key={b.slot_id} variant="caption" color="text.secondary" sx={{ pl: 2 }}>
            {new Date(b.start_time).toLocaleString()} ({b.status})
          </Typography>
        ))}
        <Typography variant="body2">
          Bookings awaiting payment: <strong>{affected.payments.pending_slots}</strong> · Open refunds:{" "}
          <strong>{affected.payments.open_refunds}</strong>
        </Typography>
        <Typography variant="body2">
          Open chats: <strong>{affected.open_chats}</strong>
        </Typography>
      </Stack>

      <SectionRule label="Possible new accounts" />
      {report.link_candidates.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No pending application from another account matches this lawyer's roll number.
        </Typography>
      ) : (
        <Stack spacing={1}>
          {report.link_candidates.map((c) => (
            <Box
              key={c.submission_id}
              sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}
            >
              <Typography variant="body2">
                {c.name ?? shortNpub(c.npub)} · applied {new Date(c.submitted_at).toLocaleDateString()}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                sx={{ textTransform: "none" }}
                onClick={() => navigate(`/superadmin/lawyers/${encodeURIComponent(c.npub)}`)}
              >
                Review &amp; link
              </Button>
            </Box>
          ))}
        </Stack>
      )}

      <SectionRule label="Audit trail" />
      {report.audit.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No events yet.</Typography>
      ) : (
        <Stack divider={<Divider flexItem />} spacing={1}>
          {report.audit.map((a) => (
            <Box key={a.id}>
              <Typography variant="body2">{a.message}</Typography>
              <Typography variant="caption" color="text.secondary">
                {new Date(a.occurred_at).toLocaleString()} · {a.event_type}
                {a.actor_role ? ` · ${a.actor_role}` : ""}
              </Typography>
            </Box>
          ))}
        </Stack>
      )}

      {pending && (
        <Stack direction="row" spacing={1.5} sx={{ mt: 4 }}>
          <Button variant="contained" sx={{ textTransform: "none" }} onClick={() => setAction("reinstate")}>
            Reinstate key
          </Button>
          <Button variant="outlined" color="error" sx={{ textTransform: "none" }} onClick={() => setAction("decline")}>
            Decline
          </Button>
        </Stack>
      )}

      <Dialog open={action !== null} onClose={busy ? undefined : closeDialog} fullWidth maxWidth="xs">
        {action && (
          <>
            <DialogTitle>{ACTION_COPY[action].title}</DialogTitle>
            <DialogContent>
              <DialogContentText sx={{ mb: 2 }}>{ACTION_COPY[action].body}</DialogContentText>
              <TextField
                label="Note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                fullWidth
                multiline
                minRows={2}
                slotProps={{ htmlInput: { maxLength: NOTE_MAX } }}
              />
              {actionError && <Alert severity="error" sx={{ mt: 2 }}>{actionError}</Alert>}
            </DialogContent>
            <DialogActions>
              <Button onClick={closeDialog} disabled={busy}>Cancel</Button>
              <Button
                onClick={confirm}
                disabled={busy}
                variant="contained"
                color={action === "decline" ? "error" : "primary"}
              >
                {ACTION_COPY[action].confirm}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </Box>
  );
}
