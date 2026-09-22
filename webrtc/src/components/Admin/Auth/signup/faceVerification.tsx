import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { compressImage, IMAGE_LIMITS } from '../../../Utils/imageUtils';
import { verifyFaces } from '../../../Utils/FaceMatch';
import { useIdState, useAffidavitState } from '../../../States/AuthStates';
import { createAffidavitSubmission, uploadAffidavitFile } from '../../../Screening/affidavitApi';
import api, { extractApiError } from '../../../Utils/apiClient';
import { SignupFaceProps } from '../../../Props/SignupProps';
import { showAlert } from "../../../Utils/AlertContext";
import {
    Box, Typography, Button, Avatar,
    Card, CardContent, CircularProgress, Alert,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlineOutlined";

type UiPhase = "loading" | "no_photo" | "failure" | "success" | "submitted";

/**
 * Signup step 4: face comparison. The liveness challenge itself (camera capture,
 * look-around prompts) runs during affidavit upload (affidavitGeneration.tsx's
 * "liveness" phase) — right after the scan is uploaded, not back at account
 * creation, since notarization/apostille can take days and a liveness photo taken
 * that much earlier would be stale by the time it's used here. This step only
 * compares that already-captured photo (useIdState.formData.liveCheckPhoto)
 * against the reference photo (useIdState.formData.id — the registry photo if
 * AD-63's IBP flow supplied one, otherwise the self-uploaded ID card).
 */
const Step3: React.FC<SignupFaceProps> = ({ isExisting, onPrev, onComplete }) => {
    const navigate = useNavigate();
    const [uiPhase, setUiPhase] = useState<UiPhase>("loading");
    const [isfaceVerified, setIsfaceVerified] = useState(false);
    const [matchDistance, setMatchDistance] = useState<number | null>(null);
    const [selfieSaveError, setSelfieSaveError] = useState<string | null>(null);

    const { formData } = useIdState((state) => state);
    const { formData: affidavitData, setFormData: setAffidavitFormData } = useAffidavitState((state) => state);

    useEffect(() => {
        if (!formData.liveCheckPhoto || !formData.id || !affidavitData.uploadedAffidavit) {
            // Either the live-check photo (captured during affidavit upload), the
            // reference photo (ID card / registry photo), or the affidavit scan itself
            // is missing from this session's state — can't compare, and there's no
            // fresh camera capture to fall back on anymore.
            //
            // uploadedAffidavit must be checked here too, not left to submitAffidavit:
            // it defaults to "" in useAffidavitState, and fetch("") does not reject --
            // it resolves against the current document URL and would upload this app's
            // own HTML as affidavit_scan.jpg, burning one of the three allowed attempts.
            setUiPhase("no_photo");
            return;
        }

        const FaceMatchVerification = async () => {
            const distance = await verifyFaces(formData.liveCheckPhoto, formData.id);
            setMatchDistance(distance);
            const passed = distance < 0.5;
            setIsfaceVerified(passed);
            // Only a passing match produces a submission — see submitAffidavit.
            if (passed) await submitAffidavit(distance);
            setUiPhase(passed ? "success" : "failure");
        };

        setUiPhase("loading");
        FaceMatchVerification();
    }, []);

    /**
     * Uploads the affidavit scan and ID card, then creates the affidavit screening
     * submission — now that identity is established.
     *
     * This is deliberately the first point at which anything is persisted, in GCS
     * or the database. Both the uploads and the submission used to happen back in
     * affidavitGeneration's upload step, right after the liveness capture — which
     * meant a lawyer who then failed *this* face-match comparison still had real
     * documents land in storage, and (for the submission specifically) a row that
     * immediately entered the Gemma screening queue, rendered as "being reviewed"
     * on the Verification tab, and counted against the three allowed attempts (the
     * server's cap query counts every row, unfiltered).
     *
     * A failed match therefore writes/uploads nothing at all: no GCS objects, no
     * row, no screening, no attempt consumed. The scan/ID/live-check photo just
     * stay as data URLs in client state until a passing match reaches this point.
     *
     * Never blocks the verdict — that is already known from the comparison itself —
     * but a failure here is surfaced with a retry (see handleRetrySave), because
     * without a submission id the screening step has nothing to poll.
     */
    const submitAffidavit = async (distance: number) => {
        setSelfieSaveError(null);
        try {
            const { maxWidthPx, quality } = IMAGE_LIMITS.selfie;
            const selfieKey = await compressImage(formData.liveCheckPhoto, maxWidthPx, quality);

            let affidavitKey: string;
            try {
                const scanBlob = await fetch(affidavitData.uploadedAffidavit).then(r => r.blob());
                const scanExt = scanBlob.type === "image/png" ? "png" : "jpg";
                const scanFile = new File([scanBlob], `affidavit_scan.${scanExt}`, { type: scanBlob.type || "image/jpeg" });
                affidavitKey = await uploadAffidavitFile(scanFile);
            } catch (err) {
                throw new Error(`Affidavit scan upload failed: ${extractApiError(err)}`);
            }

            let idCardKey: string;
            try {
                const idBlob = await fetch(formData.id).then(r => r.blob());
                const idFile = new File([idBlob], "id_card.jpg", { type: "image/jpeg" });
                idCardKey = await uploadAffidavitFile(idFile, "idCard");
            } catch (err) {
                throw new Error(`ID card upload failed: ${extractApiError(err)}`);
            }

            const submission = await createAffidavitSubmission({
                npub: affidavitData.npub || undefined,
                affidavit_key: affidavitKey,
                id_card_key: idCardKey,
                full_name: affidavitData.fullName,
                country: affidavitData.country,
                address: affidavitData.address,
                lawyer_registry_website: affidavitData.lawyerRegistryWebsite || undefined,
                verified_registry_url: affidavitData.verifiedRegistryUrl || undefined,
                selfie_key: selfieKey,
                face_match_distance: distance,
            });
            setAffidavitFormData("affidavitKey", affidavitKey);
            setAffidavitFormData("idCardKey", idCardKey);
            setAffidavitFormData("submissionId", submission.id);
        } catch (err) {
            console.error("[FaceVerification] failed to upload documents / create submission:", err);
            setSelfieSaveError(err instanceof Error ? err.message : extractApiError(err));
        }
    };

    const handleRetrySave = () => {
        if (matchDistance !== null) void submitAffidavit(matchDistance);
    };

    const handleSubmit = async () => {
        if (!isfaceVerified) return;
        try {
            if (onComplete) {
                // Caller (e.g. a profile-tab flow, already authenticated) owns what
                // "done" means here — skip the wizard-specific promotion/badge logic
                // and the default "submitted" screen entirely.
                onComplete();
            } else if (isExisting) {
                // Promote the existing account to a (pending) lawyer. The
                // verified-lawyer badge is NOT published here: `promote_user` leaves
                // the account in 'pending' until a Super Admin / Paralegal approves
                // it, and the badge (kind 10777) is issued server-side only from that
                // approval chokepoint. Publishing at promotion would attest an
                // unvetted account.
                await api.post("/api/user_promote");
                navigate("/admin/dashboard");
            } else {
                // Account already exists (created in Step 1) and there's no next wizard
                // step — this is the end of the road. Can't redirect straight into the
                // dashboard yet: signup doesn't issue a JWT, and login.tsx currently
                // blocks 'pending' status from reaching it anyway. Once the three-tier
                // lawyer status work lands (login stops blocking pending + an auto-login
                // step is added here), this can become a real redirect instead.
                setUiPhase("submitted");
            }
        } catch (error) {
            console.error("Signup failed:", error);
            showAlert('Signup failed', 'danger');
        }
    };

    // ── Screen: Loading ───────────────────────────────────────────────────────────
    if (uiPhase === "loading") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2, gap: 2 }}>
                <CircularProgress size={40} />
                <Typography variant="body1">Comparing your identity photos…</Typography>
            </Box>
        );
    }

    // ── Screen: Missing photo ──────────────────────────────────────────────────────
    // Shouldn't normally happen — reachable only if the lawyer somehow arrives here
    // without the affidavit-upload liveness photo or a reference photo in state.
    if (uiPhase === "no_photo") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Card sx={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
                    <CardContent sx={{ p: 4 }}>
                        <ErrorOutlineIcon sx={{ fontSize: 80, color: "warning.main", mb: 2 }} />
                        <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>
                            Missing a Photo to Compare
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                            We couldn't find your live-check or reference photo for this session.
                            Go back to redo the affidavit upload step, or re-upload your ID card.
                        </Typography>
                        <Button fullWidth variant="outlined" onClick={onPrev}>
                            Back
                        </Button>
                    </CardContent>
                </Card>
            </Box>
        );
    }

    // ── Screen: Face Match Failure ─────────────────────────────────────────────
    // Image 3 reference: red icon, dark title text (not red copy), single CTA
    // Law of Feedback: failure card uses icon + neutral text, not red body copy
    if (uiPhase === "failure") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Card sx={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
                    <CardContent sx={{ p: 4 }}>
                        {selfieSaveError && (
                            <Alert
                                severity="warning"
                                sx={{ mb: 2, textAlign: "left" }}
                                action={<Button color="inherit" size="small" onClick={handleRetrySave}>Retry</Button>}
                            >
                                {selfieSaveError}
                            </Alert>
                        )}
                        <CancelIcon sx={{ fontSize: 96, color: "error.main", mb: 2 }} />
                        <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>
                            Face Authentication Failed
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                            Your live-check photo didn't match your ID/reference photo. Go back to
                            redo the affidavit upload step and retake the live-check photo.
                        </Typography>
                        <Button fullWidth variant="outlined" onClick={onPrev}>
                            Back
                        </Button>
                    </CardContent>
                </Card>
            </Box>
        );
    }

    // ── Screen: Success ────────────────────────────────────────────────────────
    // Peak-End Rule: most polished screen — this is what the lawyer remembers
    // Green-bordered avatar with glow, large checkmark, success-colored CTA
    if (uiPhase === "success") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Box sx={{ maxWidth: 400, width: "100%", textAlign: "center" }}>
                    {selfieSaveError && (
                        <Alert
                            severity="warning"
                            sx={{ mb: 2, textAlign: "left" }}
                            action={<Button color="inherit" size="small" onClick={handleRetrySave}>Retry</Button>}
                        >
                            {selfieSaveError}
                        </Alert>
                    )}
                    <CheckCircleIcon sx={{ fontSize: 64, color: "success.main", mb: 2 }} />
                    <Avatar
                        src={formData.liveCheckPhoto}
                        sx={{
                            width: 160,
                            height: 160,
                            mx: "auto",
                            mb: 3,
                            border: "4px solid",
                            borderColor: "success.main",
                            boxShadow: "0 0 0 6px rgba(46,125,50,0.15)",
                        }}
                    />
                    <Typography variant="h4" sx={{ fontWeight: "bold", mb: 1 }}>
                        Identity Verified
                    </Typography>
                    <Typography variant="body1" color="text.secondary" sx={{ mb: 4 }}>
                        Your face matched your ID. Welcome.
                    </Typography>
                    <Button
                        fullWidth
                        variant="contained"
                        color="success"
                        size="large"
                        onClick={handleSubmit}
                        sx={{ py: 1.5 }}
                    >
                        Finished
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Screen: Submitted (end of wizard for a brand-new lawyer) ─────────────────
    // No further step to advance to — account creation already happened in Step 1.
    // Can't redirect into the dashboard yet (see handleSubmit's comment), so this
    // just confirms submission and points the lawyer at login.
    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
            <Card sx={{ maxWidth: 400, width: "100%", textAlign: "center" }}>
                <CardContent sx={{ p: 4 }}>
                    <CheckCircleIcon sx={{ fontSize: 64, color: "success.main", mb: 2 }} />
                    <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>
                        Application Submitted
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                        Your registration has been received and will be reviewed by our team.
                        Log in anytime with the keys you saved earlier to check your status.
                    </Typography>
                    <Button fullWidth variant="contained" onClick={() => navigate("/admin")}>
                        Go to Login
                    </Button>
                </CardContent>
            </Card>
        </Box>
    );
};

export default Step3;
