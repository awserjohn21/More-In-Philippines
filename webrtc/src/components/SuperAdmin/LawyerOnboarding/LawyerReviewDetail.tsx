import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Box, Typography, Button, Stack, Chip, LinearProgress,
  Card, CardContent, Divider, TextField, CircularProgress, Alert,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import api from "../../Utils/apiClient";
import { sendNip04DM } from "../../Utils/senddm";
import { getNamespacedAccountInfo } from "../../Utils/AuthContext";
import { showAlert } from "../../Utils/AlertContext";

interface LawyerDetail {
  user_id: number;
  npub: string;
  full_name: string | null;
  country: string | null;
  lawyer_registry_website: string | null;
  classification_label: string | null;
  classification_confidence: number | null;
  created_at: string | null;
  submission_id: number | null;
  submission_status: string | null;
}

const RELAYS = ["wss://relay.damus.io", "wss://nos.lol", "wss://relay.nostr.band"];

function LawyerReviewDetail() {
  const { npub } = useParams<{ npub: string }>();
  const navigate = useNavigate();

  const [lawyer, setLawyer] = useState<LawyerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [showRejectForm, setShowRejectForm] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [acting, setActing] = useState(false);

  useEffect(() => {
    if (!npub) return;
    api
      .get(`/api/superadmin/lawyers/${encodeURIComponent(npub)}`)
      .then((r) => setLawyer(r.data))
      .catch((e) => setFetchError(e.response?.data?.error || "Failed to load lawyer"))
      .finally(() => setLoading(false));
  }, [npub]);

  const sendDM = async (recipientNpub: string, message: string) => {
    try {
      const accountInfo = getNamespacedAccountInfo("super_admin");
      const senderNsec = accountInfo.nsec as string | undefined;
      if (!senderNsec) return; // nsec unavailable — skip DM silently
      await sendNip04DM({ relays: RELAYS, senderNsec, recipientNpub, message });
    } catch (e) {
      console.warn("DM send failed (non-fatal):", e);
    }
  };

  const handleApprove = async () => {
    if (!npub || !lawyer) return;
    setActing(true);
    try {
      await api.post(`/api/superadmin/lawyers/${encodeURIComponent(npub)}/approve`);
      await sendDM(
        npub,
        `Your MIL - Online lawyer account has been approved by a Super Admin. You can now log in at the Admin portal.`
      );
      showAlert(`${lawyer.full_name ?? npub} approved successfully.`, "success");
      navigate("/superadmin/lawyers");
    } catch (e: any) {
      showAlert(e.response?.data?.error || "Approval failed", "danger");
    } finally {
      setActing(false);
    }
  };

  const handleReject = async () => {
    if (!npub || !lawyer) return;
    if (!rejectFeedback.trim()) {
      showAlert("Please provide a rejection reason.", "warning");
      return;
    }
    setActing(true);
    try {
      await api.post(`/api/superadmin/lawyers/${encodeURIComponent(npub)}/reject`, {
        feedback: rejectFeedback.trim(),
      });
      await sendDM(
        npub,
        `Your MIL - Online lawyer account application was rejected. Reason: ${rejectFeedback.trim()}`
      );
      showAlert(`${lawyer.full_name ?? npub} rejected.`, "warning");
      navigate("/superadmin/lawyers");
    } catch (e: any) {
      showAlert(e.response?.data?.error || "Rejection failed", "danger");
    } finally {
      setActing(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", mt: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (fetchError || !lawyer) {
    return (
      <Box sx={{ p: 4 }}>
        <Alert severity="error">{fetchError ?? "Lawyer not found"}</Alert>
        <Button startIcon={<ArrowBackIcon />} sx={{ mt: 2 }} onClick={() => navigate("/superadmin/lawyers")}>
          Back to list
        </Button>
      </Box>
    );
  }

  const confidence = lawyer.classification_confidence;

  return (
    <Box sx={{ maxWidth: 680, mx: "auto" }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/superadmin/lawyers")}
        sx={{ mb: 3, textTransform: "none" }}
      >
        Back to list
      </Button>

      <Typography variant="h5" sx={{ fontWeight: "bold", mb: 3 }}>
        Review: {lawyer.full_name ?? "Unknown"}
      </Typography>

      <Card variant="outlined" sx={{ mb: 3 }}>
        <CardContent>
          <Stack spacing={1.5}>
            <Box>
              <Typography variant="caption" color="text.secondary">npub</Typography>
              <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                {lawyer.npub}
              </Typography>
            </Box>
            <Divider />
            <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
              <Box>
                <Typography variant="caption" color="text.secondary">Country</Typography>
                <Typography variant="body2">{lawyer.country ?? "—"}</Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">Submitted</Typography>
                <Typography variant="body2">
                  {lawyer.created_at ? new Date(lawyer.created_at).toLocaleDateString() : "—"}
                </Typography>
              </Box>
            </Box>
            {lawyer.lawyer_registry_website && (
              <Box>
                <Typography variant="caption" color="text.secondary">Registry URL</Typography>
                <Typography variant="body2">
                  <a href={lawyer.lawyer_registry_website} target="_blank" rel="noreferrer">
                    {lawyer.lawyer_registry_website}
                  </a>
                </Typography>
              </Box>
            )}
          </Stack>
        </CardContent>
      </Card>

      {/* AI Classification */}
      <Card variant="outlined" sx={{ mb: 4 }}>
        <CardContent>
          <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
            AI Affidavit Screening
          </Typography>
          <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1.5 }}>
            <Typography variant="body2" color="text.secondary">Label:</Typography>
            {lawyer.classification_label ? (
              <Chip label={lawyer.classification_label} size="small" />
            ) : (
              <Typography variant="body2">—</Typography>
            )}
          </Stack>
          {confidence != null && (
            <Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                Confidence: {(confidence * 100).toFixed(1)}%
              </Typography>
              <LinearProgress
                variant="determinate"
                value={confidence * 100}
                sx={{ height: 8, borderRadius: 4 }}
              />
            </Box>
          )}
          {confidence == null && lawyer.classification_label == null && (
            <Typography variant="body2" color="text.secondary">
              AI screening not yet completed for this submission.
            </Typography>
          )}
        </CardContent>
      </Card>

      {/* Action buttons */}
      {!showRejectForm ? (
        <Stack direction="row" spacing={2}>
          <Button
            variant="contained"
            color="success"
            startIcon={<CheckCircleIcon />}
            onClick={handleApprove}
            disabled={acting}
            sx={{ textTransform: "none", flex: 1 }}
          >
            {acting ? "Approving…" : "Approve"}
          </Button>
          <Button
            variant="outlined"
            color="error"
            startIcon={<CancelIcon />}
            onClick={() => setShowRejectForm(true)}
            disabled={acting}
            sx={{ textTransform: "none", flex: 1 }}
          >
            Reject
          </Button>
        </Stack>
      ) : (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
              Rejection reason (required)
            </Typography>
            <TextField
              fullWidth
              multiline
              minRows={3}
              placeholder="Explain why this application is being rejected…"
              value={rejectFeedback}
              onChange={(e) => setRejectFeedback(e.target.value)}
              sx={{ mb: 2 }}
            />
            <Stack direction="row" spacing={2}>
              <Button
                variant="contained"
                color="error"
                onClick={handleReject}
                disabled={acting}
                sx={{ textTransform: "none" }}
              >
                {acting ? "Rejecting…" : "Confirm Rejection"}
              </Button>
              <Button
                variant="text"
                onClick={() => setShowRejectForm(false)}
                disabled={acting}
                sx={{ textTransform: "none" }}
              >
                Cancel
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}
    </Box>
  );
}

export default LawyerReviewDetail;
