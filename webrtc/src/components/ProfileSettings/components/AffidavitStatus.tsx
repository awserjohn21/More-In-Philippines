import { useCallback, useEffect, useState } from "react";
import {
  Box,
  Typography,
  Button,
  Alert,
  Chip,
  CircularProgress,
  Stack,
  Card,
  CardContent,
} from "@mui/material";
import DescriptionIcon from "@mui/icons-material/Description";
import DownloadIcon from "@mui/icons-material/Download";

import { listAffidavitSubmissions } from "../../Screening/affidavitApi";
import { AffidavitScreeningSubmission, AffidavitStatus as SubmissionStatus } from "../../Screening/affidavitTypes";
import { useAffidavitState, useIdState } from "../../States/AuthStates";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import IdVerification from "../../Admin/Auth/signup/idVerification";
import AffidavitGeneration from "../../Admin/Auth/signup/affidavitGeneration";
import FaceVerification from "../../Admin/Auth/signup/faceVerification";

interface AffidavitStatusProps {
  npub: string;
}

type FlowStep = "id" | "generate" | "face";

const STATUS_COLOR: Record<SubmissionStatus, "warning" | "success" | "error"> = {
  pending: "warning",
  approved: "success",
  rejected: "error",
};

const STATUS_LABEL: Record<SubmissionStatus, string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

/** Lawyer's affidavit tab: shows the latest submission's status + documents, or a
 * call-to-action to generate/upload one when none exists. Both the CTA and the
 * "Replace" action launch the same flow below, reusing the signup wizard's ID
 * capture, affidavit generation, and face-verification steps unmodified — in the
 * same order the wizard used them (IBP/ID capture, then generation+submission,
 * then face-match) — rather than rebuilding any of that logic. */
export default function AffidavitStatus({ npub }: AffidavitStatusProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<AffidavitScreeningSubmission | null>(null);
  const [showFlow, setShowFlow] = useState(false);
  const [flowStep, setFlowStep] = useState<FlowStep>("id");

  const { setFormData: setAffidavitFormData, clearFormData: clearAffidavitData } = useAffidavitState((state) => state);
  const { clearFormData: clearIdData } = useIdState((state) => state);

  const fetchLatest = useCallback(async () => {
    if (!npub) return;
    setLoading(true);
    setError("");
    try {
      const submissions = await listAffidavitSubmissions(npub);
      // Ordered by created_at DESC server-side — first entry is the latest.
      setLatest(submissions[0] ?? null);
    } catch (err) {
      console.error("[AffidavitStatus] failed to fetch submissions:", err);
      setError("Couldn't load your affidavit status. Try again later.");
    } finally {
      setLoading(false);
    }
  }, [npub]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (cancelled) return;
      await fetchLatest();
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchLatest]);

  /** Resets the shared signup-flow state, seeds it with this session's npub and
   * whatever name/country/address the lawyer's Nostr profile already has (falling
   * back to blank, editable fields for accounts that signed up before country/
   * address were published — see Commit 2), then opens the flow. */
  const startFlow = async () => {
    clearAffidavitData();
    clearIdData();
    setAffidavitFormData("npub", npub);

    try {
      const pubkey = convertToHex(npub);
      const metadata = pubkey ? await fetchMetadata(pubkey) : null;
      setAffidavitFormData("fullName", metadata?.display_name || metadata?.name || "");
      setAffidavitFormData("country", metadata?.country || "");
      setAffidavitFormData("address", metadata?.address || "");
    } catch (err) {
      console.error("[AffidavitStatus] failed to prefill from Nostr metadata:", err);
      // Degrade to blank fields — AffidavitGeneration's form lets the lawyer fill
      // these in manually, same as it always has.
    }

    setFlowStep("id");
    setShowFlow(true);
  };

  const finishFlow = () => {
    setShowFlow(false);
    fetchLatest();
  };

  if (showFlow) {
    return (
      <Box>
        {flowStep === "id" && (
          <IdVerification onNext={() => setFlowStep("generate")} onPrev={() => setShowFlow(false)} />
        )}
        {flowStep === "generate" && (
          <AffidavitGeneration onNext={() => setFlowStep("face")} onPrev={() => setFlowStep("id")} />
        )}
        {flowStep === "face" && (
          <FaceVerification
            isExisting={false}
            npub={npub}
            onComplete={finishFlow}
            onPrev={() => setFlowStep("generate")}
          />
        )}
      </Box>
    );
  }

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
        <CircularProgress size={32} />
      </Box>
    );
  }

  if (error) {
    return <Alert severity="error">{error}</Alert>;
  }

  if (!latest) {
    return (
      <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
            Affidavit of Lawyer
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            You haven't submitted an Affidavit of Lawyer yet. Generate one from your
            saved details or upload a signed, notarized copy to get started.
          </Typography>
          <Button variant="contained" size="large" startIcon={<DescriptionIcon />} onClick={startFlow}>
            Generate / Upload Affidavit
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
      <CardContent>
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            Affidavit of Lawyer
          </Typography>
          <Chip label={STATUS_LABEL[latest.status]} color={STATUS_COLOR[latest.status]} size="small" />
        </Stack>

        {latest.status === "rejected" && latest.reviewer_notes && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {latest.reviewer_notes}
          </Alert>
        )}

        <Stack spacing={2}>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
              ID Card on File
            </Typography>
            <Box
              component="img"
              src={latest.id_card_key}
              alt="Lawyer ID card"
              sx={{ maxWidth: 280, maxHeight: 180, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
            />
          </Box>

          <Box>
            <Button
              variant="outlined"
              startIcon={<DownloadIcon />}
              component="a"
              href={latest.affidavit_key}
              download={`Affidavit_of_Lawyer_${latest.full_name.replace(/\s+/g, "_")}.pdf`}
            >
              Download Affidavit
            </Button>
          </Box>
        </Stack>

        <Button sx={{ mt: 3 }} variant="text" onClick={startFlow}>
          Replace ID Photo / Submit New Affidavit
        </Button>
      </CardContent>
    </Card>
  );
}
