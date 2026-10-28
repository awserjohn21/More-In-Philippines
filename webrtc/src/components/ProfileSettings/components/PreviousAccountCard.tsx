import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogContentText,
  DialogTitle, Stack, Typography,
} from "@mui/material";

import api, { extractApiError } from "../../Utils/apiClient";
import { clearNamespacedAccountInfo } from "../../Utils/AuthContext";
import { useLoginState, useTokenState } from "../../States/AuthStates";

interface PreviousAccount {
  candidate: null | {
    npub: string;
    name: string | null;
    verification_status: string;
    revoked_at: string | null;
  };
  eligible: boolean;
  reason_code: string | null;
}

const REASON_TEXT: Record<string, string> = {
  LINKING_DISABLED: "Linking a previous account is turned off on this server. Ask the Host to link it for you.",
  PREVIOUS_ACCOUNT_ACTIVE: "Your previous account is still verified, so it can't be linked.",
  SUBMISSION_NOT_APPROVED: "Your new account must be approved first. The Host can link it for you sooner.",
  ACCOUNT_NOT_EMPTY: "This account already has activity, so it can't replace another one. Ask the Host to link it for you.",
  NO_PREVIOUS_ACCOUNT: "We couldn't match a previous account to this one. Ask the Host to link it for you.",
};

/** Offered to a lawyer who re-registered after losing a key and whose old account is found. */
export default function PreviousAccountCard() {
  const navigate = useNavigate();
  const [info, setInfo] = useState<PreviousAccount | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<PreviousAccount>("/api/lawyer/previous_account")
      // The card is an offer; a failed lookup just means no card.
      .then((r) => !cancelled && setInfo(r.data))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!info?.candidate) return null;
  const { candidate } = info;
  const who = candidate.name ?? "your previous account";
  const when = candidate.revoked_at ? `, revoked on ${new Date(candidate.revoked_at).toLocaleDateString()}` : "";

  const link = async () => {
    setLinking(true);
    setError(null);
    try {
      await api.post("/api/lawyer/previous_account/link", { old_npub: candidate.npub });
      // The server ended this session; clear local state and sign in again with the same key.
      try {
        await api.post("/api/logout", {}, { withCredentials: true });
      } catch {
        /* the session is already gone */
      }
      useLoginState.getState().clearFormData();
      useTokenState.getState().clearAccessToken();
      useTokenState.getState().setAuthContext(null);
      clearNamespacedAccountInfo("lawyer");
      localStorage.removeItem("accountInfo");
      navigate("/admin");
    } catch (e: unknown) {
      setError(extractApiError(e));
      setLinking(false);
    }
  };

  return (
    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Previous account found
          </Typography>
          <Typography variant="body2">
            We found your previous account ({who}
            {when}). Link it to keep your history.
          </Typography>
          {info.eligible ? (
            <Button variant="contained" sx={{ alignSelf: "flex-start", textTransform: "none" }} onClick={() => setConfirmOpen(true)}>
              Link previous account
            </Button>
          ) : (
            <Alert severity="info">{REASON_TEXT[info.reason_code ?? ""] ?? REASON_TEXT.NO_PREVIOUS_ACCOUNT}</Alert>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </CardContent>
      <Dialog open={confirmOpen} onClose={() => !linking && setConfirmOpen(false)}>
        <DialogTitle>Link your previous account?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Your previous account will continue under this key and keep its history. The old key stays
            retired and can't be used again. You'll be signed out and will need to sign in again. The
            Host still reviews your verification before you can act as a lawyer.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={linking} sx={{ textTransform: "none" }}>
            Cancel
          </Button>
          <Button variant="contained" onClick={link} disabled={linking} sx={{ textTransform: "none" }}>
            {linking ? "Linking…" : "Link account"}
          </Button>
        </DialogActions>
      </Dialog>
    </Card>
  );
}
