import React, { useEffect, useRef, useState } from "react";
import {
    Box,
    Stack,
    Typography,
    LinearProgress,
    Button,
    Alert,
    AlertTitle,
    List,
    ListItem,
    ListItemIcon,
    ListItemText,
    Card,
    CardContent,
    Chip,
    Avatar,
    Divider,
} from "@mui/material";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import HourglassEmptyIcon from "@mui/icons-material/HourglassEmpty";
import GppGoodIcon from "@mui/icons-material/GppGood";
import GppMaybeIcon from "@mui/icons-material/GppMaybe";
import GppBadIcon from "@mui/icons-material/GppBad";
import FindInPageIcon from "@mui/icons-material/FindInPage";
import * as faceapi from "face-api.js";

import { SignupProps } from "../../../Props/SignupProps";
import { useAffidavitState, useIdState, useProfileState } from "../../../States/AuthStates";
import { getAffidavitSubmission } from "../../../Screening/affidavitApi";
import { AffidavitScreeningSubmission } from "../../../Screening/affidavitTypes";

type Phase = "polling" | "result" | "failed";

const AffidavitScreening = ({ onNext, onPrev }: SignupProps) => {
    const { formData: affidavitData } = useAffidavitState((state) => state);
    const { formData: idData } = useIdState((state) => state);
    const { setFormData: setProfileData } = useProfileState((state) => state);

    const [phase, setPhase] = useState<Phase>("polling");
    const [submission, setSubmission] = useState<AffidavitScreeningSubmission | null>(null);
    const [headshotUrl, setHeadshotUrl] = useState<string>("");
    const [error, setError] = useState("");
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // ── Poll for screening results ────────────────────────────────────────

    useEffect(() => {
        const poll = async () => {
            try {
                const submissionId = affidavitData.submissionId;
                if (!submissionId) return;
                const latest = await getAffidavitSubmission(submissionId);

                if (latest.processing_state === "completed") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);

                    if (latest.classification_label === "affidavit_compliant") {
                        // Extract headshot from ID card
                        await extractHeadshot();
                        setPhase("result");
                    } else {
                        setPhase("failed");
                    }
                } else if (latest.processing_state === "failed") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);
                    setPhase("failed");
                    setError("Screening processing failed. Please try again.");
                } else {
                    // Still queued or running — update submission so the checklist
                    // renders amber “Checking…” spinners as soon as compliance_fields
                    // is populated (written when the worker marks the job as 'running').
                    setSubmission(latest);
                }
            } catch (err) {
                console.error("Polling error:", err);
            }
        };

        pollRef.current = setInterval(poll, 3000);
        poll(); // immediate first check

        return () => {
            if (pollRef.current) clearInterval(pollRef.current);
        };
    }, []);

    // ── Headshot extraction via face-api.js ───────────────────────────────

    const extractHeadshot = async (): Promise<void> => {
        const idCardBase64 = idData.id;
        if (!idCardBase64) {
            console.error("No ID card image found in state");
            return;
        }

        // Load models
        await faceapi.nets.ssdMobilenetv1.loadFromUri("/models");
        await faceapi.nets.faceLandmark68Net.loadFromUri("/models");

        // Create image element
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.src = idCardBase64;
            el.onload = () => resolve(el);
            el.onerror = reject;
        });

        // Detect face
        const detection = await faceapi.detectSingleFace(img).withFaceLandmarks();
        if (!detection) {
            console.warn("No face detected in ID card — using full image as profile pic");
            setHeadshotUrl(idCardBase64);
            saveProfilePic(idCardBase64);
            return;
        }

        // Crop face with padding
        const box = detection.detection.box;
        const padding = 0.3;
        const padX = box.width * padding;
        const padY = box.height * padding;

        const x = Math.max(0, box.x - padX);
        const y = Math.max(0, box.y - padY);
        const w = Math.min(img.width - x, box.width + padX * 2);
        const h = Math.min(img.height - y, box.height + padY * 2);

        // Draw cropped face to canvas
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
            setHeadshotUrl(idCardBase64);
            saveProfilePic(idCardBase64);
            return;
        }

        ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
        const croppedBase64 = canvas.toDataURL("image/jpeg", 0.9);
        setHeadshotUrl(croppedBase64);
        saveProfilePic(croppedBase64);
    };

    const saveProfilePic = (base64: string) => {
        // Convert base64 to File and store in useProfileState
        fetch(base64)
            .then((r) => r.blob())
            .then((blob) => {
                const file = new File([blob], "headshot.jpg", { type: "image/jpeg" });
                setProfileData("profilePic", file);
            });
    };

    // ── Compliance fields display ─────────────────────────────────────────

    const renderComplianceFields = () => {
        const fields = submission?.compliance_fields;
        // null means either not yet started or the job failed without producing results —
        // don't render the checklist in either case.
        if (!fields) return null;
        const isPH = affidavitData.country === "Philippines";
        const labels: Record<string, string> = {
            opening_declaration: "Opening Declaration",
            clause_1_identity:   isPH ? "Para 1: Identity (IBP Card)" : "Para 1: Identity (Lawyer ID Card)",
            clause_2_standing:   "Para 2: Active Standing",
            clause_3_purpose:    "Para 3: Purpose",
            clause_4_oath:       "Para 4: Oath / Affirmation",
            closing:             "Closing (IN WITNESS WHEREOF)",
            signature_block:     "Signature Block (Affiant)",
            notary_jurat:        "Notary Jurat (Subscribed & Sworn)",
            notary_registry:     "Notarial Registry (Doc./Page/Book No.)",
        };

        return (
            <List
                disablePadding
                sx={{ mb: 2, border: "1px solid", borderColor: "divider", borderRadius: 1, overflow: "hidden" }}
            >
                {Object.entries(labels).map(([key, label], idx, arr) => {
                    const val = fields?.[key] ?? null;
                    const isRegistry = key === "notary_registry";
                    const isLast = idx === arr.length - 1;

                    let bgcolor = "#fff3e0"; // amber 50 — still checking
                    let icon: React.ReactNode = <HourglassEmptyIcon fontSize="small" sx={{ color: "#ed6c02" }} />;
                    if (val === true)  { bgcolor = "#e8f5e9"; icon = <CheckCircleIcon fontSize="small" color="success" />; }
                    if (val === false) { bgcolor = "#ffebee"; icon = <CancelIcon fontSize="small" color="error" />; }

                    return (
                        <React.Fragment key={key}>
                            <ListItem sx={{ bgcolor, py: 1 }}>
                                <ListItemText
                                    primary={label}
                                    secondary={isRegistry ? "enclosed by seal" : undefined}
                                    slotProps={{
                                        primary: { variant: "body2" },
                                        secondary: { variant: "caption" },
                                    }}
                                />
                                <ListItemIcon sx={{ minWidth: "auto", ml: 1 }}>{icon}</ListItemIcon>
                            </ListItem>
                            {!isLast && <Divider />}
                        </React.Fragment>
                    );
                })}
            </List>
        );
    };

    // ── Seal detection display ──────────────────────────────────────

    const renderSealDetection = () => {
        const seal = submission?.seal_detection;

        if (!seal) {
            if (phase !== "polling") return null;
            return (
                <Card variant="outlined" sx={{ mb: 2 }}>
                    <CardContent>
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
                            <FindInPageIcon sx={{ color: "text.secondary" }} fontSize="small" />
                            <Typography variant="subtitle2">Embossed Seal Detection</Typography>
                        </Stack>
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                            <LinearProgress sx={{ flex: 1, height: 4, borderRadius: 1 }} />
                            <Typography variant="body2" color="text.secondary">
                                Scanning lower-left region for circular embossed impression...
                            </Typography>
                        </Stack>
                    </CardContent>
                </Card>
            );
        }

        let severity: "success" | "warning" | "info" = "info";
        let SealIcon = GppBadIcon;
        let statusLabel = "No Seal Found";

        if (seal.status === "Detected") {
            severity = "success";
            SealIcon = GppGoodIcon;
            statusLabel = "Seal Detected";
        } else if (seal.status === "Uncertain") {
            severity = "warning";
            SealIcon = GppMaybeIcon;
            statusLabel = "Seal Uncertain";
        }

        return (
            <Card variant="outlined" sx={{ mb: 2 }}>
                <CardContent>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
                        <FindInPageIcon sx={{ color: "text.secondary" }} fontSize="small" />
                        <Typography variant="subtitle2">Embossed Seal Detection</Typography>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
                        The embossed/raised seal encloses the notary registry information.
                    </Typography>
                    <Alert
                        severity={severity}
                        icon={<SealIcon fontSize="small" />}
                        action={
                            <Chip
                                label={`${(seal.confidence * 100).toFixed(0)}% confidence`}
                                size="small"
                                variant="outlined"
                            />
                        }
                    >
                        <AlertTitle>{statusLabel}</AlertTitle>
                        <Typography variant="body2">{seal.reason}</Typography>
                        {seal.status === "Uncertain" && (
                            <Typography variant="caption" sx={{ display: "block", mt: 0.5 }}>
                                If registry info is readable without seal, you may still pass.
                            </Typography>
                        )}
                        {seal.status === "NotDetected" && (
                            <Typography variant="caption" sx={{ display: "block", mt: 0.5 }}>
                                Some notaries use ink signatures instead of dry seals.
                                If notary registry info is still visible, this is acceptable.
                            </Typography>
                        )}
                    </Alert>
                </CardContent>
            </Card>
        );
    };

    // ── Render ────────────────────────────────────────────────────────────

    return (
        <Box
            sx={{
                minHeight: "100vh",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                p: 2,
                bgcolor: "grey.50",
            }}
        >
            <Box
                sx={{
                    width: "100%",
                    maxWidth: 600,
                    bgcolor: "background.paper",
                    borderRadius: 2,
                    border: "1px solid",
                    borderColor: "divider",
                    p: { xs: 2, sm: 4 },
                    boxShadow: 1,
                }}
            >
                <Typography variant="h5" align="center" gutterBottom sx={{ fontWeight: 600 }}>
                    Affidavit Screening
                </Typography>

                {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

                {/* ── Polling ── */}
                {phase === "polling" && (
                    <Stack spacing={2} sx={{ py: 3 }}>
                        <Typography variant="body1" sx={{ fontWeight: 500 }}>Screening your affidavit with AI...</Typography>
                        <LinearProgress sx={{ height: 8, borderRadius: 1 }} />
                        <Typography variant="body2" color="text.secondary">
                            This may take up to 90 seconds. Please wait.
                        </Typography>
                        {submission?.compliance_fields && (
                            <Box sx={{ width: "100%" }}>
                                {renderComplianceFields()}
                                {renderSealDetection()}
                            </Box>
                        )}
                    </Stack>
                )}

                {/* ── Result: Compliant ── */}
                {phase === "result" && submission && (
                    <Stack spacing={2}>
                        <Alert severity="success">
                            <AlertTitle>Affidavit Verified</AlertTitle>
                            Compliance score: {((submission.classification_confidence ?? 0) * 100).toFixed(0)}%
                        </Alert>

                        {renderComplianceFields()}
                        {renderSealDetection()}

                        {headshotUrl && (
                            <Stack spacing={1} sx={{ alignItems: "center" }}>
                                <Typography variant="caption" color="text.secondary">
                                    Extracted profile photo
                                </Typography>
                                <Avatar
                                    src={headshotUrl}
                                    alt="Extracted headshot"
                                    sx={{ width: 120, height: 120 }}
                                />
                            </Stack>
                        )}

                        <Button variant="contained" fullWidth onClick={onNext}>
                            Finished
                        </Button>
                    </Stack>
                )}

                {/* ── Result: Non-compliant / Failed ── */}
                {phase === "failed" && (
                    <Stack spacing={2}>
                        {submission?.classification_label === "affidavit_unreadable" ? (
                            <Alert severity="warning">
                                <AlertTitle>Image Could Not Be Read</AlertTitle>
                                The screening model could not read your affidavit clearly.
                                Please resubmit with a high-quality scan or photograph —
                                good lighting, no shadows or glare, flat surface, all text fully visible.
                            </Alert>
                        ) : (
                            <Alert severity="error">
                                <AlertTitle>Affidavit Not Compliant</AlertTitle>
                                {submission?.classification_label}
                            </Alert>
                        )}

                        {submission && (
                            <>
                                {renderComplianceFields()}
                                {renderSealDetection()}
                            </>
                        )}

                        <Typography variant="body2" color="text.secondary" align="center">
                            {submission?.classification_label === "affidavit_unreadable"
                                ? "Tip: Use a flatbed scanner or place the document on a white surface in bright, even light with no glare."
                                : "Please ensure your affidavit follows the Auto Drafter template and includes all required clauses, signatures, and notary blocks."
                            }
                        </Typography>

                        <Button variant="outlined" onClick={onPrev}>
                            Go Back & Re-upload
                        </Button>
                    </Stack>
                )}
            </Box>
        </Box>
    );
};

export default AffidavitScreening;
