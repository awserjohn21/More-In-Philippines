import { useEffect, useState } from "react";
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

interface AffidavitStatusProps {
  npub: string;
}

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
 * call-to-action to generate/upload one when none exists. Generate/upload/replace
 * actions are wired in a later commit — this component only fetches and displays. */
export default function AffidavitStatus({ npub }: AffidavitStatusProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<AffidavitScreeningSubmission | null>(null);

  useEffect(() => {
    if (!npub) return;

    let cancelled = false;
    const fetchLatest = async () => {
      setLoading(true);
      setError("");
      try {
        const submissions = await listAffidavitSubmissions(npub);
        if (!cancelled) {
          // Ordered by created_at DESC server-side — first entry is the latest.
          setLatest(submissions[0] ?? null);
        }
      } catch (err) {
        console.error("[AffidavitStatus] failed to fetch submissions:", err);
        if (!cancelled) setError("Couldn't load your affidavit status. Try again later.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchLatest();
    return () => {
      cancelled = true;
    };
  }, [npub]);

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
          <Button variant="contained" size="large" startIcon={<DescriptionIcon />}>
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

        <Button sx={{ mt: 3 }} variant="text">
          Replace ID Photo / Submit New Affidavit
        </Button>
      </CardContent>
    </Card>
  );
}
