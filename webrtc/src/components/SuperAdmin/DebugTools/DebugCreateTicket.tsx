import { useState } from "react";
import { Box, Card, Typography, TextField, Button, Stack, Checkbox, FormControlLabel, Alert } from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/**
 * PROOF OF CONCEPT — quick way to create support tickets as Super Admin so the Tech
 * Admin ticket board POC has something to test against. Throwaway; delete once a real
 * lawyer-side Bug Report page exists.
 */
function DebugCreateTicket() {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [isUrgent, setIsUrgent] = useState(false);
  const [logText, setLogText] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const resp = await api.post("/api/tickets", {
        title, body, is_urgent: isUrgent, log_text: logText || undefined,
      });
      setResult(`Created ticket #${resp.data.id}`);
      showAlert("Ticket created", "success");
      setTitle(""); setBody(""); setIsUrgent(false); setLogText("");
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  return (
    <Box sx={{ maxWidth: 500, mx: "auto", p: 3 }}>
      <Card sx={{ p: 3 }}>
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>Debug: Create Ticket (POC)</Typography>
        <Box component="form" onSubmit={submit}>
          <Stack spacing={2}>
            <TextField label="Title" required value={title} onChange={(e) => setTitle(e.target.value)} />
            <TextField label="Body" required multiline rows={3} value={body} onChange={(e) => setBody(e.target.value)} />
            <TextField label="Log text (optional)" multiline rows={3} value={logText} onChange={(e) => setLogText(e.target.value)} />
            <FormControlLabel
              control={<Checkbox checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} />}
              label="Urgent"
            />
            {result && <Alert severity="success">{result}</Alert>}
            <Button type="submit" variant="contained">Create Ticket</Button>
          </Stack>
        </Box>
      </Card>
    </Box>
  );
}

export default DebugCreateTicket;
