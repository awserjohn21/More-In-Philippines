import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  Stack,
  Divider,
  CircularProgress,
  InputAdornment,
  IconButton,
} from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import PersonIcon from "@mui/icons-material/Person";
import GavelIcon from "@mui/icons-material/Gavel";
import { bytesToHex } from "@noble/hashes/utils";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useLoginState, useTokenState } from "../../States/AuthStates";
import { hexToBytes } from "nostr-tools/utils";
import { setNamespacedAccountInfo } from "../../Utils/AuthContext";

/** Client login: role selection → extension (NIP-07) or manual nsec; verifies with backend and redirects to /home or a given redirect path. */
function CLogin() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext } = useTokenState((state) => state);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawRedirect = searchParams.get("redirect");
  // Only allow relative paths to prevent open redirect.
  const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;
  // Pre-select client role when coming from a session auth gate (skips the role picker).
  const roleFromParam = searchParams.get("role") === "client";
  const [role, setRole] = useState<"client" | "lawyer" | null>(roleFromParam ? "client" : null);
  const [loading, setLoading] = useState(false);
  const [showNsec, setShowNsec] = useState(false);

  /** Sends npub/signature/event to backend, clears form, then navigates to /home. */
  const verifyLogin = async (npub: string, signature: string, eventToSign: any) => {
    const verifyResp = await api.post(
      `/api/login/verify`,
      { npub, signature: signature, event: eventToSign },
      { withCredentials: true }
    );
    if (verifyResp?.data?.token) {
      setAccessToken(verifyResp.data.token);
    }
    setAuthContext("client");
    clearFormData();
    showAlert(verifyResp.data.message || "Login successful", "success");
    navigate(redirect ?? "/home");
  };

  /** Fetches challenge and builds kind-22242 event for signing. */
  const eventBuilder = async (pubkeyHex: string, npub: string) => {
    const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
    const challenge: string = challengeResp.data.challenge;
    return {
      kind: 22242,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: challenge,
      pubkey: pubkeyHex,
    };
  };

  /** Uses NIP-07 to get pubkey, build/sign event, then verifyLogin and store accountInfo. */
  const handleLoginExtension = async () => {
    if (typeof window.nostr === "undefined") {
      showAlert("No Nostr extension found. Please install and enable nos2x or Alby.", "warning");
      return;
    }
    setLoading(true);
    try {
      const pubkeyHex = await window.nostr.getPublicKey();
      const npub = nip19.npubEncode(pubkeyHex);
      const eventToSign = await eventBuilder(pubkeyHex, npub);
      const signedEvent = await window.nostr.signEvent(eventToSign);
      const accountInfo = { pubkey: pubkeyHex, signerType: "nip-07" };
      setNamespacedAccountInfo("client", accountInfo);
      await verifyLogin(npub, signedEvent.sig, eventToSign);
    } catch (err: any) {
      console.error("Extension login failed:", err);
      showAlert("Login via extension failed.", "danger");
    } finally {
      setLoading(false);
    }
  };

  /** Decodes nsec, builds/signs event with nostr-tools, verifyLogin, stores accountInfo. */
  const manualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const decodedNsec = nip19.decode(formData.nsec);
      if (decodedNsec.type !== "nsec") {
        showAlert("Invalid Nsec", "warning");
        return;
      }
      const privKeyRaw = decodedNsec.data;
      const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
      const pubkeyHex = getPublicKey(privKeyRaw);
      const npub = nip19.npubEncode(pubkeyHex);
      const accountInfo = { pubkey: pubkeyHex, nsec: formData.nsec, signerType: "nsec" };
      setNamespacedAccountInfo("client", accountInfo);
      const unsignedEvent = await eventBuilder(pubkeyHex, npub);
      const eventId = getEventHash(unsignedEvent);
      const eventIdBytes = hexToBytes(eventId);
      const signatureBytes = schnorr.sign(eventIdBytes, privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const SignedEvent = { ...unsignedEvent, id: eventId, sig: signatureHex };
      await verifyLogin(npub, signatureHex, SignedEvent);
    } catch (error: any) {
      console.error(error.response?.data || error.message);
      showAlert("Login failed: " + (error.response?.data || error.message), "danger");
    } finally {
      setLoading(false);
    }
  };

  const cardWrapper = (children: React.ReactNode) => (
    <Box
      sx={{
        minHeight: "100vh",
        bgcolor: "grey.50",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        p: 2,
      }}
    >
      <Card sx={{ maxWidth: 440, width: "100%", boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>{children}</CardContent>
      </Card>
    </Box>
  );

  if (role === null) {
    return cardWrapper(
      <>
        <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
          Welcome to Auto Drafter
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          Select your role to continue.
        </Typography>
        <Stack spacing={2}>
          <Button
            variant="contained"
            size="large"
            fullWidth
            startIcon={<PersonIcon />}
            onClick={() => setRole("client")}
          >
            Login as Client
          </Button>
          <Button
            variant="outlined"
            size="large"
            fullWidth
            startIcon={<GavelIcon />}
            onClick={() => navigate("/admin")}
          >
            Login as Lawyer
          </Button>
        </Stack>
        <Box sx={{ mt: 2.5, textAlign: "center" }}>
          <Typography variant="body2" color="text.secondary">
            <Link to="/" style={{ color: "inherit" }}>← Back to Home</Link>
          </Typography>
        </Box>
      </>
    );
  }

  return cardWrapper(
    <>
      <Button
        variant="text"
        size="small"
        onClick={() => roleFromParam ? navigate(redirect ?? "/") : setRole(null)}
        sx={{ p: 0, mb: 2, minWidth: "auto", color: "text.secondary" }}
      >
        ← Back
      </Button>
      <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
        Client Login
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
        {redirect?.startsWith("/session/")
          ? "Log in to join the private session."
          : "Enter your secret key or use a Nostr browser extension."}
      </Typography>
      <Box component="form" onSubmit={manualLogin}>
        <Stack spacing={2.5}>
          <TextField
            label="Secret Key (nsec)"
            fullWidth
            type={showNsec ? "text" : "password"}
            value={formData.nsec || ""}
            onChange={(e) => setFormData("nsec", e.target.value)}
            disabled={loading}
            slotProps={{
              input: {
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton onClick={() => setShowNsec((prev) => !prev)} edge="end" size="small">
                      {showNsec ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              },
            }}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            fullWidth
            disabled={loading}
            startIcon={loading ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {loading ? "Logging in…" : "Login"}
          </Button>
          <Divider>
            <Typography variant="caption" color="text.secondary">
              or
            </Typography>
          </Divider>
          <Button
            variant="outlined"
            size="large"
            fullWidth
            onClick={handleLoginExtension}
            disabled={loading}
          >
            Use Extension (NIP-07)
          </Button>
        </Stack>
      </Box>
      <Box sx={{ mt: 2.5, textAlign: "center" }}>
        <Typography variant="body2" color="text.secondary">
          No account?{" "}
          <Link to={redirect ? `/signup?redirect=${encodeURIComponent(redirect)}` : "/signup"} style={{ color: "inherit" }}>Sign up here</Link>
        </Typography>
      </Box>
    </>
  );
}

export default CLogin;
