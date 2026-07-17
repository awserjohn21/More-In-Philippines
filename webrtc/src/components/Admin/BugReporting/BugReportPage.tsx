import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Box, Card, Typography, TextField, Button, Stack, Checkbox, FormControlLabel, Alert } from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/**
 * Lawyer-facing bug report form — posts to the same POST /api/tickets the Super Admin
 * debug page uses (DebugCreateTicket.tsx). Screenshot upload is out of scope for now;
 * the backend's screenshot_key field already exists and can be wired up later.
 */
function BugReportPage() {
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [logText, setLogText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const resp = await api.post("/api/tickets", {
        title, body, is_urgent: isUrgent, log_text: logText || undefined,
      });
      setResult(`Ticket #${resp.data.id} submitted.`);
      showAlert("Bug report submitted", "success");
      setTitle(""); setBody(""); setIsUrgent(false); setLogText("");
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Box sx={{ maxWidth: 500, mx: "auto", p: 3 }}>
      <Card sx={{ p: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>Report a Bug</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Let us know what went wrong — the Tech Admin team will pick this up.
        </Typography>
        <Box component="form" onSubmit={submit}>
          <Stack spacing={2}>
            <TextField label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
            <TextField label="What happened?" required multiline rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
            <TextField
              label="Paste any error/log text (optional)"
              multiline
              rows={3}
              value={logText}
              onChange={(e) => setLogText(e.target.value)}
            />
            <FormControlLabel
              control={<Checkbox checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} />}
              label="This is urgent"
            />
            {result && <Alert severity="success">{result}</Alert>}
            <Stack direction="row" spacing={1}>
              <Button type="submit" variant="contained" disabled={submitting}>
                {submitting ? "Submitting…" : "Submit Report"}
              </Button>
              <Button variant="outlined" onClick={() => navigate("/admin")}>Back</Button>
            </Stack>
          </Stack>
        </Box>
      </Card>
    </Box>
  );
}

export default BugReportPage;
