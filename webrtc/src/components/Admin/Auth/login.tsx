import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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
  Alert,
} from "@mui/material";

import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { bytesToHex } from "@noble/hashes/utils";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useLoginState, useTokenState, useAffidavitState } from "../../States/AuthStates";
import { hexToBytes } from "nostr-tools/utils";
import { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import type { SignedLoginEvent } from "../../Utils/nostrLogin";
import {
  setNamespacedAccountInfo,
  setPendingLawyerSignupKey,
  clearPendingLawyerSignupKey,
} from "../../Utils/AuthContext";

/** Admin login page: extension (NIP-07) or manual nsec; verifies with backend and stores token, redirects to dashboard or verification. */
function Login() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext, setNpub } = useTokenState((state) => state);
  const { setFormData: setAffidavitData } = useAffidavitState((state) => state);
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [showNsec, setShowNsec] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  /** Sends npub + signature + event to backend; stores token and redirects to dashboard or verification. */
  // `SignedLoginEvent`, despite the parameter name: both callers sign before calling here — the
  // extension path through `window.nostr.signEvent` (whose `Nip07SignedEvent` matches this
  // shape field for field) and the nsec path by spreading id/sig onto the built event.
  const verifyLogin = async (npub: string, signature: string, eventToSign: SignedLoginEvent, accountInfo: unknown) => {
    const verifyResp = await api.post(
      `/api/login/verify_lawyer`,
      { npub, signature: signature, event: eventToSign },
      { withCredentials: true }
    );
    // npub is a confirmed, registered lawyer — persist real session credentials and
    // drop the "unregistered key, ok to reuse for signup" bridge signal so a later,
    // unrelated signup attempt in this browser can never pick it back up.
    setNamespacedAccountInfo("lawyer", accountInfo);
    clearPendingLawyerSignupKey();

    if (verifyResp?.data?.token) {
      setAccessToken(verifyResp.data.token);
    }
    if (verifyResp?.data?.npub) {
      setNpub(verifyResp.data.npub);
      setAffidavitData("npub", verifyResp.data.npub);
    }
    setAuthContext("lawyer");
    clearFormData();

    if (verifyResp.data.status === "pending_approval") {
      showAlert(
        "Your account is pending Super Admin approval. You will receive a Nostr DM at your npub when approved.",
        "warning"
      );
      navigate("/profile");
    } else if (verifyResp.data.status === "rejected") {
      const feedbackLine = verifyResp.data.feedback ? ` Reason: ${verifyResp.data.feedback}` : "";
      showAlert(`Your application was rejected.${feedbackLine}`, "danger");
      navigate("/profile");
    } else if (verifyResp.data.status === "needs_verification") {
      showAlert(verifyResp.data.message || "Lawyer verification required", "warning");
      navigate("/profile", { state: { openVerificationTab: true } });
    } else {
      showAlert(verifyResp.data.message || "Login successful", "success");
      navigate("/admin/dashboard");
    }
  };

  /** Fetches challenge from API and builds the event to sign (kind 42069) for login. */
  const eventBuilder = async (pubkeyHex: string, npub: string) => {
    let challenge: string;
    try {
      const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
      if (!challengeResp.data || typeof challengeResp.data.challenge !== "string") {
        throw new Error("Invalid challenge format from server.");
      }
      challenge = challengeResp.data.challenge;
    } catch (error) {
      // `extractApiError` covers all three ways this can fail: a transport error (its own
      // message), the explicit throw above (likewise), and an Actix-level rejection such as a
      // missing `npub`, which arrives in the standard `{ error, code }` body. The previous
      // branch read `data.message`, which this endpoint never sends — `get_challenge` has no
      // error path at all — so a 400 surfaced as "Request failed with status code 400"
      // instead of what the server actually said.
      throw new Error(`Failed to fetch challenge from server. ${extractApiError(error)}`);
    }
    return {
      kind: 42069,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: challenge,
      pubkey: pubkeyHex,
    };
  };

  /** Uses NIP-07 extension to get pubkey, build and sign event, then verifyLogin. */
  const handleLoginExtension = async () => {
    if (typeof window.nostr === "undefined") {
      showAlert("No Nostr extension found. Please install and enable nos2x or Alby.", "warning");
      return;
    }
    setErrorMsg(null);
    setLoading(true);
    try {
      const pubkeyHex = await window.nostr.getPublicKey();
      const npub = nip19.npubEncode(pubkeyHex);
      const eventToSign = await eventBuilder(pubkeyHex, npub);
      const signedEvent = await window.nostr.signEvent(eventToSign);
      const accountInfo = { pubkey: pubkeyHex, signerType: "nip-07" };
      setPendingLawyerSignupKey(accountInfo);
      await verifyLogin(npub, signedEvent.sig, signedEvent, accountInfo);
    } catch (err) {
      const message = extractApiError(err);
      console.error("Extension login failed:", err);
      // Keep the stashed key around for the "not a registered lawyer" case so
      // accountCreation.tsx can reuse it if the user follows the sign-up link.
      if (extractApiErrorCode(err) !== "NOT_REGISTERED_LAWYER") {
        clearPendingLawyerSignupKey();
      }
      setErrorMsg(message);
    } finally {
      setLoading(false);
    }
  };

  /** Decodes nsec from form, builds event with challenge, signs with nostr-tools, then verifyLogin. */
  const manualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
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
      setPendingLawyerSignupKey(accountInfo);
      const unsignedEvent = await eventBuilder(pubkeyHex, npub);
      const eventId = getEventHash(unsignedEvent);
      const eventIdBytes = hexToBytes(eventId);
      const signatureBytes = schnorr.sign(eventIdBytes, privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const SignedEvent = { ...unsignedEvent, id: eventId, sig: signatureHex };
      await verifyLogin(npub, signatureHex, SignedEvent, accountInfo);
    } catch (error) {
      const message = extractApiError(error);
      console.error(message, error);
      // Keep the stashed key around for the "not a registered lawyer" case so
      // accountCreation.tsx can reuse it if the user follows the sign-up link.
      if (extractApiErrorCode(error) !== "NOT_REGISTERED_LAWYER") {
        clearPendingLawyerSignupKey();
      }
      setErrorMsg(message);
    } finally {
      setLoading(false);
    }
  };

  return (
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
        <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
          <Button
            variant="text"
            size="small"
            onClick={() => navigate("/login")}
            sx={{ p: 0, mb: 2, minWidth: "auto", color: "text.secondary" }}
          >
            ← Back
          </Button>
          <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
            Lawyer Login
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            Enter your secret key or use a Nostr browser extension.
          </Typography>
          <Box component="form" onSubmit={manualLogin}>
            <Stack spacing={2.5}>
              {errorMsg && (
                <Alert severity="error" 
                sx={{ bgcolor: "error.main", color: "error.contrastText",
                  "& .MuiAlert-icon": { color: "error.contrastText" }
                 }}
                onClose={() => setErrorMsg(null)}>
                  {errorMsg}
                </Alert>
              )}
              <TextField
                label="Secret Key (nsec)"
                fullWidth
                type={showNsec ? "text" : "password"}
                value={formData.nsec}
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
              <Link to="/admin/signup" style={{ color: "inherit" }}>Sign up here</Link>
            </Typography>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
}

export default Login;
