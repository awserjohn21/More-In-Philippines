import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Card, Typography, TextField, Button, Alert, CircularProgress,
} from "@mui/material";
import GavelIcon from "@mui/icons-material/Gavel";
import { bytesToHex } from "@noble/hashes/utils";
import { nip19, getPublicKey, getEventHash } from "nostr-tools";
import { schnorr } from "@noble/curves/secp256k1";
import { hexToBytes } from "nostr-tools/utils";

import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useLoginState, useTokenState } from "../../States/AuthStates";
import { setNamespacedAccountInfo } from "../../Utils/AuthContext";

/** Mirrors TechAdminLogin.tsx. Paralegal accounts are invite-only — no signup link here. */
function ParalegalLogin() {
  const { formData, setFormData, clearFormData } = useLoginState((state) => state);
  const { setAccessToken, setAuthContext, setNpub } = useTokenState((state) => state);
  const [acting, setActing] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const navigate = useNavigate();

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData("nsec", e.target.value);
    setLoginError(null);
  };

  const manualLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setActing(true);
    setLoginError(null);
    try {
      const decodedNsec = nip19.decode(formData.nsec);
      if (decodedNsec.type !== "nsec") {
        setLoginError("Invalid nsec key format.");
        return;
      }

      const privKeyRaw = decodedNsec.data;
      const privKeyHex = typeof privKeyRaw === "string" ? privKeyRaw : bytesToHex(privKeyRaw);
      const pubkeyHex = getPublicKey(privKeyRaw);
      const npub = nip19.npubEncode(pubkeyHex);

      const challengeResp = await api.get(`/api/login/challenge?npub=${npub}`);
      if (!challengeResp.data?.challenge) throw new Error("Invalid challenge from server");
      const challenge: string = challengeResp.data.challenge;

      const eventToSign = {
        kind: 42069,
        created_at: Math.floor(Date.now() / 1000),
        tags: [] as string[][],
        content: challenge,
        pubkey: pubkeyHex,
      };

      const eventId = getEventHash(eventToSign);
      const signatureBytes = await schnorr.sign(hexToBytes(eventId), privKeyHex);
      const signatureHex = bytesToHex(signatureBytes);
      const signedEvent = { ...eventToSign, id: eventId, sig: signatureHex };

      const verifyResp = await api.post("/api/login/verify_paralegal", {
        npub,
        signature: signatureHex,
        event: signedEvent,
      }, { withCredentials: true });

      if (verifyResp.data.status === "pending_approval") {
        setLoginError(verifyResp.data.message || "Your account is pending approval.");
        return;
      }
      if (verifyResp.data.status !== "ok") {
        setLoginError(verifyResp.data.message || "Login failed.");
        return;
      }

      setAccessToken(verifyResp.data.token);
      setNpub(verifyResp.data.npub);
      setAuthContext("paralegal");

      setNamespacedAccountInfo("paralegal", {
        pubkey: pubkeyHex,
        nsec: formData.nsec,
        signerType: "nsec",
      });

      clearFormData();
      showAlert("Paralegal login successful", "success");
      // Land on whichever tab is actually enabled for paralegal, rather than assuming
      // `lawyers` -- a Host may have disabled it in the tab-permissions matrix.
      navigate("/superadmin");
    } catch (error: unknown) {
      const err = error as { response?: { data?: { error?: string } }; message?: string };
      setLoginError(err.response?.data?.error || err.message || "Login failed.");
    } finally {
      setActing(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        bgcolor: "grey.50",
      }}
    >
      <Card
        component="form"
        onSubmit={manualLogin}
        sx={{
          maxWidth: 400,
          width: "100%",
          mx: 2,
          p: { xs: 3, sm: 4 },
          boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 0,
        }}
      >
        <GavelIcon sx={{ fontSize: 48, color: "primary.main", mb: 1.5 }} />
        <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5, textAlign: "center" }}>
          Paralegal Portal
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3, textAlign: "center" }}>
          Restricted access · MIL - Online
        </Typography>

        <TextField
          fullWidth
          label="Secret Key (nsec)"
          type="password"
          autoComplete="off"
          value={formData.nsec}
          onChange={handleInputChange}
          sx={{ mb: 2 }}
        />

        {loginError && (
          <Alert severity="error" sx={{ width: "100%", mb: 2 }}>
            {loginError}
          </Alert>
        )}

        <Button
          fullWidth
          size="large"
          variant="contained"
          type="submit"
          disabled={acting}
          startIcon={acting ? <CircularProgress size={18} color="inherit" /> : undefined}
        >
          {acting ? "Signing in…" : "Sign In"}
        </Button>

        <Typography variant="caption" color="text.secondary" sx={{ mt: 2 }}>
          Paralegal accounts are provisioned by the Super Admin — contact your Host for an invite.
        </Typography>
      </Card>
    </Box>
  );
}

export default ParalegalLogin;
