import { useEffect, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import {
  Box, Card, Typography, Button, Alert, CircularProgress, Stack,
} from "@mui/material";
import GroupAddIcon from "@mui/icons-material/GroupAdd";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import { useTokenState } from "../States/AuthStates";
import { setNamespacedAccountInfo, AuthContextRole } from "../Utils/AuthContext";

interface InviteMetadata {
  invited_role: string;
  full_name: string;
  status: string;
  expires_at: string;
}

const ROLE_LABELS: Record<string, string> = {
  tech_admin: "Tech Admin",
  paralegal: "Paralegal",
};

const DASHBOARD_PATH_BY_ROLE: Record<string, string> = {
  tech_admin: "/superadmin/tickets",
  paralegal: "/superadmin/lawyers",
};

/**
 * Public invite-acceptance page (/accept-invite?token=...). Generates a Nostr keypair
 * client-side (same pattern as the old TechAdminSignup.tsx) — the private key never
 * leaves the browser. On redemption, populates the token store AND writes the nsec to
 * namespaced localStorage so ProtectedRoute's silent re-auth has something to re-sign
 * with at the next access-token expiry.
 */
function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();
  const { setAccessToken, setAuthContext, setNpub } = useTokenState((state) => state);

  const [metadata, setMetadata] = useState<InviteMetadata | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<{ npub: string; nsec: string } | null>(null);

  useEffect(() => {
    if (!token) {
      setLoadError("Missing invite token.");
      return;
    }
    api
      .get(`/api/invites/${token}`)
      .then((resp) => setMetadata(resp.data))
      .catch((err) => setLoadError(extractApiError(err)));
  }, [token]);

  const handleRedeem = async () => {
    if (!metadata) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const privateKey = generateSecretKey();
      const publicKey = getPublicKey(privateKey);
      const npub = nip19.npubEncode(publicKey);
      const nsec = nip19.nsecEncode(privateKey);

      const resp = await api.post("/api/invites/redeem", { token, npub });
      const role = resp.data.role as AuthContextRole;

      setAccessToken(resp.data.token);
      setNpub(resp.data.npub);
      setAuthContext(role);
      setNamespacedAccountInfo(role, {
        pubkey: publicKey,
        nsec,
        signerType: "nsec",
      });

      setResult({ npub, nsec });
      showAlert(`${ROLE_LABELS[role] ?? role} account created`, "success");
    } catch (err) {
      setSubmitError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    showAlert("Copied to clipboard!", "success");
  };

  const goToDashboard = () => {
    const role = metadata?.invited_role ?? "tech_admin";
    navigate(DASHBOARD_PATH_BY_ROLE[role] ?? "/");
  };

  return (
    <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
      <Card sx={{ maxWidth: 460, width: "100%", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", mb: 2 }}>
          <GroupAddIcon sx={{ fontSize: 44, color: "primary.main", mb: 1 }} />
          <Typography variant="h5" sx={{ fontWeight: 700 }}>Accept Invitation</Typography>
        </Box>

        {loadError && (
          <Stack spacing={2}>
            <Alert severity="error">{loadError}</Alert>
            <Button component={Link} to="/" variant="outlined" fullWidth>
              Return home
            </Button>
          </Stack>
        )}

        {!loadError && !metadata && <CircularProgress sx={{ display: "block", mx: "auto" }} />}

        {!loadError && metadata && metadata.status !== "pending" && (
          <Alert severity="warning">
            This invite is {metadata.status} and can no longer be redeemed. Ask your Host for a new one.
          </Alert>
        )}

        {!loadError && metadata && metadata.status === "pending" && !result && (
          <Stack spacing={2}>
            <Typography variant="body1">
              You've been invited to join MIL - Online as a{" "}
              <strong>{ROLE_LABELS[metadata.invited_role] ?? metadata.invited_role}</strong>,{" "}
              {metadata.full_name}.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Accepting will generate a private key in your browser — it never leaves this device.
              You'll be shown it once; save it somewhere safe (a password manager is recommended).
            </Typography>
            {submitError && <Alert severity="error">{submitError}</Alert>}
            <Button
              variant="contained"
              size="large"
              disabled={submitting}
              onClick={handleRedeem}
              startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
            >
              {submitting ? "Creating account…" : "Accept & Create Account"}
            </Button>
          </Stack>
        )}

        {result && (
          <Stack spacing={2}>
            <Alert severity="success">Account created — you're logged in.</Alert>
            <Box>
              <Typography variant="caption" color="text.secondary">npub</Typography>
              <TextFieldReadOnly value={result.npub} onClick={() => copy(result.npub)} />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">nsec</Typography>
              <TextFieldReadOnly value={result.nsec} onClick={() => copy(result.nsec)} />
              <Alert severity="error" sx={{ mt: 1 }}>Save this — it cannot be recovered if lost.</Alert>
            </Box>
            <Button variant="outlined" fullWidth onClick={goToDashboard}>
              Go to Dashboard
            </Button>
          </Stack>
        )}
      </Card>
    </Box>
  );
}

function TextFieldReadOnly({ value, onClick }: { value: string; onClick: () => void }) {
  return (
    <Box
      onClick={onClick}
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

export default AcceptInvitePage;
