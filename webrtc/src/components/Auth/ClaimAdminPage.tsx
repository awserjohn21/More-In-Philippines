// Lets the first admin of a newly installed site take it over with the one-time link from the
// installer, using a key made in this browser or an existing Nostr account. It fails when the link
// was mistyped, has expired, or someone already claimed it. This runs when the user opens the
// claim link; they would report "link expired", "not valid" or "already has an admin".

import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Alert, Box, Button, Card, Checkbox, CircularProgress, FormControlLabel, Stack, TextField, Typography,
} from "@mui/material";
import AdminPanelSettingsIcon from "@mui/icons-material/AdminPanelSettings";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import api, { extractApiError } from "../Utils/apiClient";
import { performNostrLogin, signerFromNsec } from "../Utils/nostrLogin";
import { applyLoginSideEffects } from "./applyLoginSideEffects";
import { UnifiedLoginResponse } from "./loginPolicy";

type Step = "checking" | "closed" | "choose" | "new-key" | "existing" | "claimed-existing";

function ClaimAdminPage() {
  const [searchParams] = useSearchParams();
  const code = searchParams.get("code") ?? "";
  const navigate = useNavigate();

  const [step, setStep] = useState<Step>(code ? "checking" : "closed");
  const [closedReason, setClosedReason] = useState<string>(
    code ? "" : "This link has no claim code. Open the whole link from the installer."
  );
  const [newKey, setNewKey] = useState<{ npub: string; nsec: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [existingNpub, setExistingNpub] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    api
      .get("/api/admin-claim/status", { params: { code } })
      .then(() => setStep("choose"))
      .catch((err) => {
        setClosedReason(extractApiError(err));
        setStep("closed");
      });
  }, [code]);

  // Made only on request, so nobody is handed a key for a link that turns out to be dead.
  const makeKey = () => {
    const secret = generateSecretKey();
    setNewKey({ npub: nip19.npubEncode(getPublicKey(secret)), nsec: nip19.nsecEncode(secret) });
    setSaved(false);
    setError(null);
    setStep("new-key");
  };

  const claim = async (npub: string) => {
    await api.post("/api/admin-claim/redeem", { code, npub });
  };

  const claimWithNewKey = async () => {
    if (!newKey) return;
    setSubmitting(true);
    setError(null);
    try {
      await claim(newKey.npub);
      // The claim issues no session: signing a fresh challenge is what proves this browser
      // holds the key the site now trusts.
      const signer = signerFromNsec(newKey.nsec);
      const resp = await performNostrLogin<UnifiedLoginResponse>({
        signer,
        endpoint: "/api/login/verify_unified",
      });
      applyLoginSideEffects(resp, signer);
      navigate("/host");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const claimWithExisting = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await claim(existingNpub.trim());
      setStep("claimed-existing");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = (text: string) => {
    void navigator.clipboard?.writeText(text);
  };

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
      <Card sx={{ maxWidth: 480, width: "100%", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", mb: 2 }}>
          <AdminPanelSettingsIcon sx={{ fontSize: 44, color: "primary.main", mb: 1 }} />
          <Typography variant="h5" sx={{ fontWeight: 700 }}>Become this site's admin</Typography>
        </Box>

        {step === "checking" && <CircularProgress sx={{ display: "block", mx: "auto" }} />}

        {step === "closed" && (
          <Stack spacing={2}>
            <Alert severity="error">{closedReason}</Alert>
            <Button component={Link} to="/" variant="outlined" fullWidth>Return home</Button>
          </Stack>
        )}

        {step === "choose" && (
          <Stack spacing={2}>
            <Typography variant="body1">
              This link makes you the admin of this MoreInLaw site. It works once: after you, nobody
              else can use it.
            </Typography>
            <Button variant="contained" size="large" onClick={makeKey}>Create a new key</Button>
            <Button variant="outlined" size="large" onClick={() => { setError(null); setStep("existing"); }}>
              I already have a Nostr account
            </Button>
          </Stack>
        )}

        {step === "new-key" && newKey && (
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Your private key was made in this browser and never leaves it. It is the only way to
              sign in as admin. Save it now, in a password manager or on paper.
            </Typography>
            <Box>
              <Typography variant="caption" color="text.secondary">Private key (keep secret)</Typography>
              <KeyBox value={newKey.nsec} onClick={() => copy(newKey.nsec)} />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">Public key</Typography>
              <KeyBox value={newKey.npub} onClick={() => copy(newKey.npub)} />
            </Box>
            <Alert severity="warning">
              If this key is lost, only whoever runs this server can give the admin account back.
            </Alert>
            <FormControlLabel
              control={<Checkbox checked={saved} onChange={(e) => setSaved(e.target.checked)} />}
              label="I have saved my private key somewhere safe"
            />
            {error && <Alert severity="error">{error}</Alert>}
            <Button
              variant="contained"
              size="large"
              disabled={!saved || submitting}
              onClick={claimWithNewKey}
              startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
            >
              Become the admin
            </Button>
          </Stack>
        )}

        {step === "existing" && (
          <Stack spacing={2}>
            <TextField
              label="Your npub"
              value={existingNpub}
              onChange={(e) => setExistingNpub(e.target.value)}
              placeholder="npub1…"
              fullWidth
            />
            <Typography variant="body2" color="text.secondary">
              Only your public key (npub) goes here, never your private key.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
            <Button
              variant="contained"
              size="large"
              disabled={!existingNpub.trim().startsWith("npub1") || submitting}
              onClick={claimWithExisting}
              startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
            >
              Become the admin
            </Button>
            <Button variant="text" onClick={() => setStep("choose")}>Back</Button>
          </Stack>
        )}

        {step === "claimed-existing" && (
          <Stack spacing={2}>
            <Alert severity="success">You are now this site's admin.</Alert>
            <Button component={Link} to="/login" variant="contained" size="large" fullWidth>
              Sign in with your key
            </Button>
          </Stack>
        )}
      </Card>
    </Box>
  );
}

function KeyBox({ value, onClick }: { value: string; onClick: () => void }) {
  return (
    <Box
      onClick={onClick}
      title="Click to copy"
      sx={{
        fontFamily: "monospace",
        fontSize: "0.75rem",
        p: 1,
        border: "1px solid",
        borderColor: "divider",
        borderRadius: 1,
        wordBreak: "break-all",
        cursor: "pointer",
      }}
    >
      {value}
    </Box>
  );
}

export default ClaimAdminPage;
