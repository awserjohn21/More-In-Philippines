import { useEffect, useRef, useState } from "react";
import {
    Box,
    Stack,
    Typography,
    LinearProgress,
    Button,
    Alert,
    AlertTitle,
    Avatar,
} from "@mui/material";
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
    const [error] = useState("");
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    // ── Poll for screening results ────────────────────────────────────────

    useEffect(() => {
        const poll = async () => {
            try {
                const submissionId = affidavitData.submissionId;
                if (!submissionId) return;
                const latest = await getAffidavitSubmission(submissionId);

                // A reviewer decides this now, so the only thing worth polling is their
                // verdict. `status` stays 'pending' until someone acts on it, which may be
                // minutes or days -- the screen says so rather than implying a wait of
                // seconds.
                if (latest.status === "approved") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);
                    await extractHeadshot();
                    setPhase("result");
                } else if (latest.status === "rejected") {
                    setSubmission(latest);
                    if (pollRef.current) clearInterval(pollRef.current);
                    setPhase("failed");
                } else {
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
                        <Typography variant="body1" sx={{ fontWeight: 500 }}>Affidavit submitted for review</Typography>
                        <LinearProgress sx={{ height: 8, borderRadius: 1 }} />
                        <Typography variant="body2" color="text.secondary">
                            A reviewer will check it and decide. You can close this page; your
                            status is on your profile when you sign back in.
                        </Typography>
                    </Stack>
                )}

                {/* ── Result: Compliant ── */}
                {phase === "result" && submission && (
                    <Stack spacing={2}>
                        <Alert severity="success">
                            <AlertTitle>Affidavit Verified</AlertTitle>
                            A reviewer has approved your affidavit.
                        </Alert>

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
                        <Alert severity="error">
                            <AlertTitle>Affidavit Not Accepted</AlertTitle>
                            {submission?.reviewer_notes?.trim() ||
                                "A reviewer did not accept this affidavit."}
                        </Alert>

                        <Typography variant="body2" color="text.secondary" align="center">
                            Check your affidavit follows the template and includes every
                            required clause, signature and notary block, then resubmit. A clear,
                            flat scan in even light reads best.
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
