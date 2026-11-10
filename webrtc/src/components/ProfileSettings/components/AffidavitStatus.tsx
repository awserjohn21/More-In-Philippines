import { useCallback, useEffect, useRef, useState } from "react";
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
  TextField,
  Stepper,
  Step,
  StepLabel,
} from "@mui/material";
import DescriptionIcon from "@mui/icons-material/Description";
import DownloadIcon from "@mui/icons-material/Download";

import {
  changeLine,
  getLawyerApprovalStatus,
  listAffidavitSubmissions,
  LawyerApprovalStatus,
  MAX_AFFIDAVIT_ATTEMPTS,
} from "../../Screening/affidavitApi";
import { AffidavitScreeningSubmission, AffidavitStatus as SubmissionStatus } from "../../Screening/affidavitTypes";
import { useAffidavitState, useIdState } from "../../States/AuthStates";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { showAlert } from "../../Utils/AlertContext";
import IdVerification from "../../Admin/Auth/signup/idVerification";
import AffidavitGeneration from "../../Admin/Auth/signup/affidavitGeneration";
import AffidavitScreening from "../../Admin/Auth/signup/affidavitScreening";
import FaceVerification from "../../Admin/Auth/signup/faceVerification";
import { WEB_LAWYER_SIGNUP_ENABLED } from "../../../config/api";
import { useProductName } from "../../States/BrandingState";
import PreviousAccountCard from "./PreviousAccountCard";

interface AffidavitStatusProps {
  npub: string;
}

type FlowStep = "id" | "generate" | "screening" | "face";
type FlowMode = "generate" | "submit";

// Partial, not Record: `approval_status` comes from the server as a plain string, so a
// value outside this union (or a future status this map hasn't caught up with yet) is a
// real runtime possibility, not just a theoretical one — Partial keeps the `??` fallback
// below reachable to the type checker instead of it wrongly considering the lookup exhaustive.
const STATUS_COLOR: Partial<Record<SubmissionStatus, "warning" | "success" | "error">> = {
  pending: "warning",
  approved: "success",
  rejected: "error",
};

const STATUS_LABEL: Partial<Record<SubmissionStatus, string>> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

export { MAX_AFFIDAVIT_ATTEMPTS };

/** Derives a download file extension from a `data:<mime>;base64,...` URL. The affidavit
 * key is always `data:image/jpeg` while S3 is disabled — `compressImage` re-encodes every
 * upload to JPEG regardless of its original type — so a hardcoded ".pdf" mislabels the
 * actual bytes. Falls back to "jpg" (today's only real pipeline output) for anything
 * unrecognized rather than guessing at a format the data doesn't actually have. */
function extensionFromDataUrl(dataUrl: string): string {
  const mime = /^data:([^;]+);/.exec(dataUrl)?.[1];
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "image/png":
      return "png";
    case "image/jpeg":
    default:
      return "jpg";
  }
}

/** Steps for each flow mode, in order — drives the shared stepper below, replacing
 * the hardcoded "Step X of 4" indicators each child component used to render on
 * its own (inaccurate now that the flow can be either 2 or 4 steps long). */
const FLOW_STEPS: Record<FlowMode, { key: FlowStep; label: string }[]> = {
  // Generate-only mode never runs face verification, so it has no use for a
  // face-match reference photo or IBP QR scan — the ID photo it does need (for
  // embedding in the PDF) is captured by its own upload zone, not a separate step.
  generate: [
    { key: "generate", label: "Generate & Download" },
  ],
  submit: [
    { key: "id", label: "ID Verification" },
    { key: "generate", label: "Upload" },
    { key: "face", label: "Face Verification" },
    { key: "screening", label: "AI Screening" },
  ],
};

/** Lawyer's Verification tab: a persistent, independently-editable bar registry
 * website (published to Nostr metadata), plus the latest affidavit submission's
 * status/documents or a call-to-action to generate/upload one. Both the CTA and
 * the "Replace" action launch the same flow below, reusing the signup wizard's ID
 * capture, affidavit generation, and face-verification steps unmodified — in the
 * same order the wizard used them (IBP/ID capture, then generation+submission,
 * then face-match) — rather than rebuilding any of that logic. */
export default function AffidavitStatus({ npub }: AffidavitStatusProps) {
  const productName = useProductName();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState<AffidavitScreeningSubmission | null>(null);
  const [attemptCount, setAttemptCount] = useState(0);
  const [approvalStatus, setApprovalStatus] = useState<LawyerApprovalStatus | null>(null);
  // Wizard position lives in the store, not component state: Profile.tsx renders tab
  // panels with a bare `&&`, so switching to another tab unmounts this component. With
  // local state that silently dropped the lawyer out of a half-finished verification —
  // they'd come back to the status card with no way to resume, and (before the
  // submission was deferred to face verification) a misleading "being reviewed" alert.
  const { flow, setFlow } = useAffidavitState((state) => state);
  const showFlow = flow.open;
  const flowStep = flow.step;
  const flowMode = flow.mode;
  const setShowFlow = (open: boolean) => setFlow({ open });
  const setFlowStep = (step: FlowStep) => setFlow({ step });

  const [registryWebsite, setRegistryWebsite] = useState("");
  const [registryLoading, setRegistryLoading] = useState(true);
  const [registrySaving, setRegistrySaving] = useState(false);

  const { setFormData: setAffidavitFormData, clearFormData: clearAffidavitData } = useAffidavitState((state) => state);
  const { clearFormData: clearIdData } = useIdState((state) => state);

  // Real stale-response guard: a request id bumped synchronously at the start of every
  // fetchLatest call, then compared *after* each await before committing to state. A
  // `cancelled` flag checked only once, synchronously before the first await (the previous
  // approach), never actually catches anything — cleanup can't run before the async work it's
  // meant to guard has even started.
  const latestFetchIdRef = useRef(0);

  const fetchLatest = useCallback(async () => {
    if (!npub) return;
    const fetchId = ++latestFetchIdRef.current;
    const isStale = () => fetchId !== latestFetchIdRef.current;

    setLoading(true);
    setError("");
    // Reset immediately, not just on success — otherwise the previous npub's
    // submission would stay visible on screen for the entire duration of this
    // fetch, indistinguishable from a genuinely current result.
    setLatest(null);
    setApprovalStatus(null);

    // Independent requests, independently handled: an approval-status failure must not
    // hide a submission list that loaded successfully (and vice versa), which a single
    // Promise.all + catch would do by failing both together.
    const submissionsDone = listAffidavitSubmissions(npub)
      .then((submissions) => {
        if (isStale()) return;
        // Ordered by created_at DESC server-side — first entry is the latest.
        setLatest(submissions[0] ?? null);
        setAttemptCount(submissions.length);
      })
      .catch((err) => {
        if (isStale()) return;
        console.error("[AffidavitStatus] failed to fetch submissions:", err);
        setError("Couldn't load your affidavit status. Try again later.");
      });

    const approvalStatusDone = getLawyerApprovalStatus() // self-scoped via bearer token, not npub
      .then((status) => {
        if (!isStale()) setApprovalStatus(status);
      })
      .catch((err) => {
        console.error("[AffidavitStatus] failed to fetch approval status:", err);
        // Left null — the status chip/feedback alert just won't render; the
        // submission list above is unaffected.
      });

    await Promise.all([submissionsDone, approvalStatusDone]);
    if (!isStale()) setLoading(false);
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

  useEffect(() => {
    if (!npub) return;
    let cancelled = false;
    (async () => {
      setRegistryLoading(true);
      // Same reasoning as fetchLatest's setLatest(null) above — clear the
      // previous npub's value immediately rather than leaving it visible
      // until (if) this fetch happens to succeed.
      setRegistryWebsite("");
      try {
        const pubkey = convertToHex(npub);
        const metadata = pubkey ? await fetchMetadata(pubkey) : null;
        if (!cancelled) setRegistryWebsite(metadata?.registryWebsite || "");
      } catch (err) {
        console.error("[AffidavitStatus] failed to load registry website:", err);
      } finally {
        if (!cancelled) setRegistryLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [npub]);

  /** Publishes the edited registry website alongside the lawyer's current Nostr
   * metadata. A kind-0 event fully replaces prior content rather than patching
   * it, so this re-fetches the freshest metadata right before saving and carries
   * every existing field forward — otherwise saving here would silently wipe out
   * whatever bio/picture/banner/etc. the lawyer has set elsewhere (e.g. via the
   * Account tab). */
  const handleSaveRegistry = async () => {
    setRegistrySaving(true);
    try {
      const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
      const signerType = accountInfo.signerType;
      const pubkey = convertToHex(npub);
      const fresh = pubkey ? await fetchMetadata(pubkey) : null;

      const options = {
        displayName: fresh?.display_name || fresh?.name || "",
        bio: fresh?.about,
        lnUrl: fresh?.lud16,
        profilePicture: fresh?.picture,
        banner: fresh?.banner,
        address: fresh?.address,
        geohash: fresh?.geohash,
        label: fresh?.label,
        country: fresh?.country,
        practicingSince: fresh?.practicing_since,
        registryWebsite,
      };

      if (signerType === "nip-07") {
        await publishMetadataExtension(options);
      } else {
        await publishMetadata(accountInfo.nsec, options);
      }
      showAlert("Registry website updated!", "success");
    } catch (err) {
      console.error("[AffidavitStatus] failed to save registry website:", err);
      showAlert("Failed to update registry website.", "danger");
    } finally {
      setRegistrySaving(false);
    }
  };

  /** Resets the shared signup-flow state, seeds it with this session's npub and
   * whatever name/country/address the lawyer's Nostr profile already has (falling
   * back to blank, editable fields for accounts that signed up before country/
   * address were published — see Commit 2), then opens the flow. `mode` picks
   * between the short "generate a document, nothing else" path and the full
   * "upload the signed scan and submit" path — see AffidavitGenerationProps. */
  const startFlow = async (mode: FlowMode) => {
    clearAffidavitData();
    clearIdData();
    setAffidavitFormData("npub", npub);

    try {
      const pubkey = convertToHex(npub);
      const metadata = pubkey ? await fetchMetadata(pubkey) : null;
      setAffidavitFormData("fullName", metadata?.display_name || metadata?.name || "");
      setAffidavitFormData("country", metadata?.country || "");
      setAffidavitFormData("address", metadata?.address || "");
      // No longer a form field in AffidavitGeneration — attached to the
      // submission transparently from whatever's set on the Verification tab.
      setAffidavitFormData("lawyerRegistryWebsite", metadata?.registryWebsite || "");
    } catch (err) {
      console.error("[AffidavitStatus] failed to prefill from Nostr metadata:", err);
      // Degrade to blank fields — AffidavitGeneration's form lets the lawyer fill
      // these in manually, same as it always has.
    }

    // Set after the clears above, so a clear can't wipe the position it just set.
    setFlow({ open: true, mode, step: mode === "generate" ? "generate" : "id" });
  };

  const finishFlow = () => {
    setFlow({ open: false });
    fetchLatest();
  };

  if (showFlow) {
    const steps = FLOW_STEPS[flowMode];
    const activeStep = steps.findIndex((s) => s.key === flowStep);

    return (
      <Box>
        {steps.length > 1 && (
          <Box sx={{ maxWidth: 560, mx: "auto", pt: 2, px: 2 }}>
            <Stepper activeStep={activeStep}>
              {steps.map((s) => (
                <Step key={s.key}>
                  <StepLabel>{s.label}</StepLabel>
                </Step>
              ))}
            </Stepper>
          </Box>
        )}
        {flowStep === "id" && (
          <IdVerification onNext={() => setFlowStep("generate")} onPrev={() => setShowFlow(false)} />
        )}
        {flowStep === "generate" && (
          <AffidavitGeneration
            mode={flowMode === "generate" ? "generate-only" : "submit"}
            onFinish={finishFlow}
            onNext={() => setFlowStep("face")}
            onPrev={() => flowMode === "generate" ? setShowFlow(false) : setFlowStep("id")}
          />
        )}
        {flowStep === "face" && (
          <FaceVerification
            isExisting={false}
            npub={npub}
            onComplete={() => setFlowStep("screening")}
            onPrev={() => setFlowStep("generate")}
          />
        )}
        {flowStep === "screening" && (
          <AffidavitScreening onNext={finishFlow} onPrev={() => setFlowStep("generate")} />
        )}
      </Box>
    );
  }

  return (
    <Stack spacing={3}>
      <PreviousAccountCard />
      <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
            Bar Registry Website
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            A link to your listing on your jurisdiction's lawyer registry (e.g. IBP). Saved
            to your profile — you can update it anytime, independent of your affidavit.
          </Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
            <TextField
              fullWidth
              size="small"
              placeholder="https://www.myibp.ph"
              value={registryWebsite}
              onChange={(e) => setRegistryWebsite(e.target.value)}
              disabled={registryLoading}
            />
            <Button
              variant="contained"
              onClick={handleSaveRegistry}
              disabled={registryLoading || registrySaving}
              sx={{ textTransform: "none", fontWeight: 600, flexShrink: 0 }}
            >
              {registrySaving ? "Saving…" : "Save"}
            </Button>
          </Stack>
        </CardContent>
      </Card>

      {loading && (
        <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
          <CircularProgress size={32} />
        </Box>
      )}

      {!loading && error && <Alert severity="error">{error}</Alert>}

      {!loading && !error && !latest && (
        <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
          <CardContent>
            <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
              Affidavit of Lawyer
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              You haven't submitted an Affidavit of Lawyer yet. Generate one to print,
              sign, and get notarized, or submit a copy you've already had notarized.
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5}>
              <Button variant="outlined" size="large" startIcon={<DescriptionIcon />} onClick={() => startFlow("generate")}>
                Generate Affidavit
              </Button>
              <Button variant="contained" size="large" onClick={() => startFlow("submit")}>
                Submit Affidavit
              </Button>
            </Stack>
          </CardContent>
        </Card>
      )}

      {!loading && !error && latest && (
        <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
          <CardContent>
            <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 2 }}>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                Affidavit of Lawyer
              </Typography>
              {approvalStatus && (
                <Chip
                  label={STATUS_LABEL[approvalStatus.approval_status as SubmissionStatus] ?? approvalStatus.approval_status}
                  color={STATUS_COLOR[approvalStatus.approval_status as SubmissionStatus] ?? "warning"}
                  size="small"
                />
              )}
            </Stack>

            {approvalStatus?.approval_status === "rejected" && approvalStatus.rejection_feedback && (
              <Alert severity="error" sx={{ mb: 2 }}>
                {approvalStatus.rejection_feedback}
                {changeLine(approvalStatus.resubmit_parts) && (
                  <Box component="strong" sx={{ display: "block", mt: 0.5, fontWeight: 600 }}>
                    {changeLine(approvalStatus.resubmit_parts)}
                  </Box>
                )}
              </Alert>
            )}

            {latest.status === "pending" && (
              <Alert severity="info" icon={<CircularProgress size={18} />} sx={{ mb: 2 }}>
                Your affidavit is waiting to be reviewed. A person checks each one, so this can
                take longer than a few moments. No action needed.
              </Alert>
            )}

            {latest.affidavit_key ? (
            <Stack spacing={2}>
              <Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                  Affidavit on File
                </Typography>
                <Box
                  component="img"
                  src={latest.affidavit_key}
                  alt="Affidavit of Lawyer document"
                  sx={{ maxWidth: 280, maxHeight: 180, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
                />
              </Box>

              <Box>
                <Button
                  variant="outlined"
                  startIcon={<DownloadIcon />}
                  component="a"
                  href={latest.affidavit_key}
                  download={`Affidavit_of_Lawyer_${latest.full_name.replace(/\s+/g, "_")}.${extensionFromDataUrl(latest.affidavit_key)}`}
                >
                  Download Affidavit
                </Button>
              </Box>
            </Stack>
            ) : (
              <Alert severity="info">
                The documents you submitted were removed from the platform after review.
              </Alert>
            )}

            {!WEB_LAWYER_SIGNUP_ENABLED ? (
              // The web submission endpoints answer 410 when this is off; point to the app instead.
              <Alert severity="info" sx={{ mt: 3 }}>
                Lawyer verification now happens in the {productName} app. Submit or resubmit your
                documents there.
              </Alert>
            ) : attemptCount >= MAX_AFFIDAVIT_ATTEMPTS ? (
              <Alert severity="warning" sx={{ mt: 3 }}>
                You've reached the maximum number of submission attempts ({MAX_AFFIDAVIT_ATTEMPTS}).
                Please use "Report an Issue" below to request manual review from our team.
              </Alert>
            ) : (
              <Stack direction="row" spacing={2} sx={{ mt: 3 }}>
                <Button variant="text" onClick={() => startFlow("generate")}>
                  Generate Affidavit
                </Button>
                <Button variant="text" onClick={() => startFlow("submit")}>
                  {approvalStatus?.approval_status === "rejected"
                    ? "Resubmit Affidavit"
                    : "Replace ID Photo / Submit New Affidavit"}
                </Button>
              </Stack>
            )}
          </CardContent>
        </Card>
      )}
    </Stack>
  );
}
