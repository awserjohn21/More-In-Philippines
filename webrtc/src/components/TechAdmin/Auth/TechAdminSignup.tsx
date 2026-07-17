import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Box, Card, Typography, TextField, Button, Alert, CircularProgress, Stack,
} from "@mui/material";
import BuildIcon from "@mui/icons-material/Build";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import api from "../../Utils/apiClient";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/**
 * PROOF OF CONCEPT — throwaway UI for exercising the Tech Admin backend before the
 * real TechAdmin/* frontend (owned by another dev) lands. Skips real ID-card/selfie
 * upload; `id_card_key` is just a free-text placeholder here.
 */
function TechAdminSignup() {
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [idCardKey, setIdCardKey] = useState("data:text/plain;base64,UE9DIHBsYWNlaG9sZGVy"); // "POC placeholder"
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ npub: string; nsec: string } | null>(null);

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      const privateKey = generateSecretKey();
      const publicKey = getPublicKey(privateKey);
      const npub = nip19.npubEncode(publicKey);
      const nsec = nip19.nsecEncode(privateKey);

      await api.post("/api/tech_admin/signup", {
        npub,
        id_card_key: idCardKey,
        full_name: fullName,
        department: department || undefined,
      });

      setResult({ npub, nsec });
      showAlert("Tech admin registered — pending approval.", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    showAlert("Copied to clipboard!", "success");
  };

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
      <Card sx={{ maxWidth: 460, width: "100%", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", mb: 2 }}>
          <BuildIcon sx={{ fontSize: 44, color: "primary.main", mb: 1 }} />
          <Typography variant="h5" sx={{ fontWeight: 700 }}>Tech Admin Signup (POC)</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
            Proof-of-concept only — real signup wizard is a separate build.
          </Typography>
        </Box>

        {!result ? (
          <Box component="form" onSubmit={handleSignup}>
            <Stack spacing={2}>
              <TextField
                label="Full Name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
              <TextField
                label="Department (optional)"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              />
              <TextField
                label="ID Card Key (placeholder for POC)"
                value={idCardKey}
                onChange={(e) => setIdCardKey(e.target.value)}
                helperText="Real signup uploads an ID card image; this is a stand-in string for testing."
              />
              {error && <Alert severity="error">{error}</Alert>}
              <Button
                type="submit"
                variant="contained"
                size="large"
                disabled={submitting}
                startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
              >
                {submitting ? "Registering…" : "Generate Keys & Register"}
              </Button>
              <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center" }}>
                Already registered? <Link to="/techadmin/login">Log in</Link>
              </Typography>
            </Stack>
          </Box>
        ) : (
          <Stack spacing={2}>
            <Alert severity="warning">
              Registered — pending approval by a Head Tech Admin or Super Admin. Save your keys below.
            </Alert>
            <Box>
              <Typography variant="caption" color="text.secondary">npub</Typography>
              <TextField
                fullWidth size="small" value={result.npub}
                slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.75rem" } } }}
                onClick={() => copy(result.npub)}
              />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">nsec</Typography>
              <TextField
                fullWidth size="small" value={result.nsec}
                slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.75rem" } } }}
                onClick={() => copy(result.nsec)}
              />
              <Alert severity="error" sx={{ mt: 1 }}>Save this — it cannot be recovered if lost.</Alert>
            </Box>
            <Button component={Link} to="/techadmin/login" variant="outlined" fullWidth>
              Go to Login
            </Button>
          </Stack>
        )}
      </Card>
    </Box>
  );
}

export default TechAdminSignup;
