import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as faceapi from 'face-api.js';
import {
    challenges,
    Challenge,
    getRandomChallenge,
    friendlyChallengeText,
    isLookingUp,
    isLookingLeft,
    isLookingRight,
    isEyebrowsRaised,
    isSmiling
} from '../../../Utils/LivenessUtils';
import { Camera, CameraType } from 'react-camera-pro';
import { compressImage, IMAGE_LIMITS } from '../../../Utils/imageUtils';
import { verifyFaces } from '../../../Utils/FaceMatch';
import { useIdState, useAffidavitState } from '../../../States/AuthStates';
import api from '../../../Utils/apiClient';
import axios from 'axios';
import { API_URL } from '../../../../config/api';
import { SignupFaceProps } from '../../../Props/SignupProps';
import { nip19 } from "nostr-tools";
import { publishBadge } from '../../../Utils/NostrUtilsMan';
import { showAlert } from "../../../Utils/AlertContext";
import {
    Box, Stack, Typography, Button, Avatar,
    LinearProgress, Card, CardContent,
    Stepper, Step, StepLabel, Fade
} from "@mui/material";
import { keyframes } from "@mui/system";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import VideocamIcon from "@mui/icons-material/Videocam";
import PersonIcon from "@mui/icons-material/Person";

// Image 1 reference: pulsing border signals readiness without alarming (Aesthetic-Usability Effect)
const pulse = keyframes`
  0%   { box-shadow: 0 0 0 0 rgba(25,118,210,0.4); }
  70%  { box-shadow: 0 0 0 16px rgba(25,118,210,0); }
  100% { box-shadow: 0 0 0 0 rgba(25,118,210,0); }
`;

// Camera expects strings — JSX labels caused TS error 2322
const errMessages = {
    noCameraAccessible: "No camera device accessible. Permission denied.",
    permissionDenied: "Permission denied. Please refresh and grant camera access.",
    switchCamera: "Cannot switch camera — only one video device is accessible.",
    canvas: "Canvas is not supported.",
};

// Preserved for the AWS S3 restoration path (referenced in the commented-out block below).
// function base64ToBlob(b64: string, type: string): Blob {
//     const binary = atob(b64.replace(/^data:[^;]+;base64,/, ""));
//     const bytes = new Uint8Array(binary.length);
//     for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
//     return new Blob([bytes], { type });
// }

type UiPhase = "ready" | "active" | "retry" | "failure" | "success" | "submitted";

const Step3: React.FC<SignupFaceProps> = ({ isExisting, onPrev }) => {
    const videoRef = useRef<CameraType>(null);
    const navigate = useNavigate();
    const realVideoRef = useRef<HTMLVideoElement | null>(null);

    const [currentChallenge, setCurrentChallenge] = useState<Challenge | null>(null);
    const [passedChallenges, setPassedChallenges] = useState<Challenge[]>([]);
    const [isVerified, setIsVerified] = useState(false);
    const [countdown, setCountdown] = useState<number | null>(null);
    const [image, setImage] = useState<string>("");
    const [isfaceVerified, setIsfaceVerified] = useState(false);
    const lastPassedRef = useRef<number>(0);

    // UI-only phase machine — drives which of the 5 screens renders
    const [uiPhase, setUiPhase] = useState<UiPhase>("ready");
    // Per-challenge green flash — Doherty Threshold (<400ms visible feedback)
    const [challengeFeedback, setChallengeFeedback] = useState<"pass" | null>(null);
    // Interstitial phase between last challenge pass and countdown start
    const [getReadyPhase, setGetReadyPhase] = useState(false);

    const { formData } = useIdState((state) => state);
    const { formData: affidavitData } = useAffidavitState((state) => state);

    useEffect(() => {
        const loadModels = async () => {
            const MODEL_URL = '/models';
            await faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL);
            await faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL);
            await faceapi.nets.faceExpressionNet.loadFromUri(MODEL_URL);
        };

        loadModels().then(() => {
            const firstChallenge = getRandomChallenge([...challenges]);
            setCurrentChallenge(firstChallenge);
        });
    }, []);

    useEffect(() => {
        // Gate on "active" — detection must not run until lawyer clicks "I'm Ready"
        if (!currentChallenge || isVerified || uiPhase !== "active") return;

        const interval = setInterval(async () => {
            // Re-query each tick: Camera remounts when uiPhase transitions to "active"
            if (!realVideoRef.current || !document.body.contains(realVideoRef.current)) {
                realVideoRef.current = document.querySelector('video');
                if (!realVideoRef.current) return;
            }
            if (realVideoRef.current.readyState < 2) return;

            const detection = await faceapi
                .detectSingleFace(realVideoRef.current, new faceapi.TinyFaceDetectorOptions())
                .withFaceLandmarks(true)
                .withFaceExpressions();

            if (!detection) return;

            const { expressions, landmarks } = detection;
            let passed = false;
            const leftEye = landmarks.getLeftEye();

            switch (currentChallenge) {
                case 'smile':
                    passed = isSmiling(expressions);
                    break;
                case 'look_right':
                    passed = isLookingLeft(landmarks);
                    break;
                case 'look_left':
                    passed = isLookingRight(landmarks);
                    break;
                case 'raise_eyebrows':
                    passed = isEyebrowsRaised(leftEye, landmarks.getLeftEyeBrow());
                    break;
                case 'look_up':
                    passed = isLookingUp(landmarks);
                    break;
            }

            const now = Date.now();
            if (passed && now - lastPassedRef.current > 1000 && !passedChallenges.includes(currentChallenge)) {
                lastPassedRef.current = now;
                // Flash green for 600ms before advancing — Doherty Threshold
                setChallengeFeedback("pass");
                setTimeout(() => setChallengeFeedback(null), 600);

                setPassedChallenges((prev) => {
                    const updated = [...prev, currentChallenge];
                    if (updated.length >= 3) {
                        setIsVerified(true);
                        setCurrentChallenge(null);
                    } else {
                        const remaining = challenges.filter(c => !updated.includes(c));
                        setCurrentChallenge(getRandomChallenge(remaining));
                    }
                    return updated;
                });
            }
        }, 300);

        return () => clearInterval(interval);
    }, [currentChallenge, passedChallenges, isVerified, uiPhase]);

    useEffect(() => {
        if (!isVerified || !videoRef.current) return;

        // Show a 1.5s "get ready" overlay so the user can read the hold-still
        // instruction before the countdown begins.
        setGetReadyPhase(true);

        let countdownInterval: ReturnType<typeof setInterval>;
        let photoTimer: ReturnType<typeof setTimeout>;

        const getReadyTimer = setTimeout(() => {
            setGetReadyPhase(false);
            setCountdown(5);

            countdownInterval = setInterval(() => {
                setCountdown((prev) => {
                    if (prev !== null && prev > 1) return prev - 1;
                    clearInterval(countdownInterval);
                    return 0;
                });
            }, 1000);

            photoTimer = setTimeout(() => {
                const photo = videoRef.current?.takePhoto();
                if (typeof photo === 'string') {
                    setImage(photo);
                } else {
                    // takePhoto returned unexpected format — show mid-session retry (Image 2)
                    setUiPhase("retry");
                }
                setCountdown(null);
            }, 5000);
        }, 1500);

        return () => {
            clearTimeout(getReadyTimer);
            clearInterval(countdownInterval);
            clearTimeout(photoTimer);
            setGetReadyPhase(false);
            setCountdown(null);
        };
    }, [isVerified]);

    useEffect(() => {
        const FaceMatchVerification = async () => {
            const distance = await verifyFaces(image, formData.id);
            setIsfaceVerified(distance < 0.5);
            if (distance < 0.5) {
                // Compress selfie and persist to PostgreSQL — non-blocking
                try {
                    const { maxWidthPx, quality } = IMAGE_LIMITS.selfie;
                    const compressed = await compressImage(image, maxWidthPx, quality);
                    if (affidavitData.submissionId) {
                        await api.patch(
                            `/affidavit_screening/submissions/${affidavitData.submissionId}/selfie`,
                            { selfie_key: compressed }
                        );
                    }
                    // ── AWS S3 path (restore when credentials are active) ─────────────────
                    // const uploadResp = await axios.post(`${API_URL}/api/upload/selfie`, { file_type: "image/jpeg" });
                    // await axios.put(uploadResp.data.upload_url, base64ToBlob(image, "image/jpeg"), { headers: { "Content-Type": "image/jpeg" } });
                    // const selfieKey = uploadResp.data.file_key;
                    // if (affidavitData.submissionId && selfieKey) {
                    //     await api.patch(`/affidavit_screening/submissions/${affidavitData.submissionId}/selfie`, { selfie_key: selfieKey });
                    // }
                } catch {
                    // non-blocking — selfie persistence failure does not abort verification
                }
                setUiPhase("success");
            } else {
                setUiPhase("failure");
            }
        };

        if (image && formData.id) {
            FaceMatchVerification();
        }
    }, [image]);

    // Resets only challenge-specific local state — never touches Zustand stores.
    // useIdState, useProfileState, useAffidavitState, useRegisterState all survive.
    const handleReset = () => {
        setCurrentChallenge(getRandomChallenge([...challenges]));
        setPassedChallenges([]);
        setIsVerified(false);
        setGetReadyPhase(false);
        setCountdown(null);
        setImage("");
        setIsfaceVerified(false);
        setChallengeFeedback(null);
        setUiPhase("ready");
    };

    const handleSubmit = async () => {
        if (!isfaceVerified) return;
        try {
            if (isExisting) {
                const accountInfo = JSON.parse(localStorage.getItem("accountInfo") || "{}");
                const pubkeyHex = accountInfo.pubkey;
                const npub = nip19.npubEncode(pubkeyHex);

                const badge = await axios.post(`${API_URL}/api/badge`, {
                    content: "",
                    kind: 10777,
                    created_at: Math.floor(Date.now() / 1000),
                    pubkey: pubkeyHex,
                    tags: [],
                });

                await axios.post(`${API_URL}/api/user_promote`, { npub });
                await publishBadge(accountInfo.seckey, badge.data);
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

    // ── Screen 1: Ready ──────────────────────────────────────────────────────────
    // Image 1 reference: step bar top, pulsing circle center, 4 instructions, "I'm Ready" CTA
    // Aesthetic-Usability Effect: pulsing frame signals trustworthy biometric process
    if (uiPhase === "ready") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 480 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1, textAlign: "center" }}>
                        Step 4 of 5
                    </Typography>
                    <LinearProgress variant="determinate" value={80} sx={{ mb: 4, borderRadius: 1 }} />

                    <Typography variant="h5" sx={{ fontWeight: "bold", textAlign: "center", mb: 1 }}>
                        Scan Face
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", mb: 4 }}>
                        To verify your identity, we need to collect your bio information.
                    </Typography>

                    <Box sx={{ display: "flex", justifyContent: "center", mb: 4 }}>
                        <Box
                            sx={{
                                width: 260,
                                height: 260,
                                borderRadius: "50%",
                                border: "4px solid",
                                borderColor: "primary.main",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                animation: `${pulse} 2s infinite`,
                            }}
                        >
                            <PersonIcon sx={{ fontSize: 120, color: "primary.light" }} />
                        </Box>
                    </Box>

                    <Stack spacing={1} sx={{ mb: 4 }}>
                        {[
                            "Remove any items obstructing your face.",
                            "Position your face within the frame.",
                            "Your face will be automatically scanned.",
                            "Make sure you are well-lit.",
                        ].map((text) => (
                            <Typography key={text} variant="body2" sx={{ display: "flex", gap: 1 }}>
                                <Box component="span" sx={{ color: "primary.main", fontWeight: "bold" }}>•</Box>
                                {text}
                            </Typography>
                        ))}
                    </Stack>

                    <Button
                        fullWidth
                        variant="contained"
                        size="large"
                        onClick={() => setUiPhase("active")}
                        sx={{ py: 1.5 }}
                    >
                        I'm Ready — Start Verification
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Screen 2: Active Challenge ───────────────────────────────────────────────
    // Von Restorff Effect: Stepper makes active step visually distinct from completed/upcoming
    // Doherty Threshold: green "Got it!" flash fires within 400ms of detection event
    if (uiPhase === "active") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 480 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1, textAlign: "center" }}>
                        Step 4 of 5
                    </Typography>
                    <LinearProgress variant="determinate" value={80} sx={{ mb: 3, borderRadius: 1 }} />

                    <Stepper activeStep={passedChallenges.length} sx={{ mb: 3 }}>
                        {[0, 1, 2].map((i) => (
                            <Step key={i}><StepLabel /></Step>
                        ))}
                    </Stepper>

                    <Box sx={{ display: "flex", justifyContent: "center", mb: 2, position: "relative" }}>
                        <Box
                            sx={{
                                width: 260,
                                height: 260,
                                borderRadius: "50%",
                                overflow: "hidden",
                                border: "4px solid",
                                borderColor: challengeFeedback === "pass" ? "success.main" : "primary.main",
                                transition: "border-color 0.2s",
                                flexShrink: 0,
                                position: "relative",
                            }}
                        >
                            {/* Camera stays mounted throughout — unmounting detaches videoRef and breaks takePhoto() */}
                            <Camera
                                ref={videoRef}
                                facingMode="user"
                                aspectRatio={1}
                                errorMessages={errMessages}
                            />
                            {/* Get-ready interstitial — 1.5s after all challenges pass, before countdown */}
                            {isVerified && getReadyPhase && (
                                <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", bgcolor: "rgba(0,0,0,0.78)", px: 2 }}>
                                    <CheckCircleIcon sx={{ fontSize: 52, color: "success.main", mb: 1.5 }} />
                                    <Typography variant="body1" sx={{ fontWeight: "bold", color: "white", textAlign: "center", lineHeight: 1.4 }}>
                                        All challenges passed!
                                    </Typography>
                                    <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.85)", textAlign: "center", mt: 0.75 }}>
                                        Hold still and look straight at the camera.
                                    </Typography>
                                </Box>
                            )}
                            {/* Countdown overlaid on top so videoRef remains attached */}
                            {isVerified && !getReadyPhase && countdown !== null && (
                                <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", bgcolor: "rgba(0,0,0,0.55)" }}>
                                    <Typography variant="h2" sx={{ fontWeight: "bold", color: "white" }}>
                                        {countdown}
                                    </Typography>
                                    <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.8)" }}>
                                        Hold still…
                                    </Typography>
                                </Box>
                            )}
                        </Box>

                        <Fade in={challengeFeedback === "pass"} timeout={200}>
                            <Box
                                sx={{
                                    position: "absolute",
                                    bottom: 0,
                                    left: "50%",
                                    transform: "translateX(-50%)",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 0.5,
                                    bgcolor: "success.main",
                                    color: "white",
                                    px: 2,
                                    py: 0.5,
                                    borderRadius: 2,
                                }}
                            >
                                <CheckCircleIcon fontSize="small" />
                                <Typography variant="body2" sx={{ fontWeight: "bold" }}>Got it!</Typography>
                            </Box>
                        </Fade>
                    </Box>

                    <Typography variant="h6" sx={{ textAlign: "center", fontWeight: "bold", mb: 0.5 }}>
                        {isVerified
                            ? getReadyPhase
                                ? "Get ready!"
                                : countdown !== null
                                ? `Taking photo in ${countdown}…`
                                : "Processing photo…"
                            : currentChallenge
                            ? `Challenge ${passedChallenges.length + 1} of 3 — ${friendlyChallengeText(currentChallenge)}`
                            : "Loading…"}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                        {isVerified
                            ? getReadyPhase
                                ? "The photo will be taken in just a moment."
                                : "Hold still and look straight at the camera."
                            : "Perform the action shown above."}
                    </Typography>
                </Box>
            </Box>
        );
    }

    // ── Screen 3: Mid-session Retry ──────────────────────────────────────────────
    // Image 2 reference: friendly card, non-punishing tone, green icon
    // Tesler's Law: "Retry Capture" is one tap — zero form re-entry, zero re-screening
    if (uiPhase === "retry") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Card sx={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
                    <CardContent sx={{ p: 4 }}>
                        <VideocamIcon sx={{ fontSize: 80, color: "success.main", mb: 2 }} />
                        <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>
                            Let's try another take
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                            We could not capture clearly. Please retry.
                        </Typography>
                        <Stack spacing={1.5}>
                            <Button fullWidth variant="contained" onClick={handleReset}>
                                Retry Capture
                            </Button>
                            <Button
                                fullWidth
                                variant="outlined"
                                onClick={onPrev}
                                title="This will restart the affidavit AI screening. Your form data will not be lost but the screening will run again."
                            >
                                Back to Affidavit
                            </Button>
                        </Stack>
                    </CardContent>
                </Card>
            </Box>
        );
    }

    // ── Screen 4: Face Match Failure ─────────────────────────────────────────────
    // Image 3 reference: red icon, dark title text (not red copy), single CTA
    // Law of Feedback: failure card uses icon + neutral text, not red body copy
    // Tesler's Law: "Try Again" resets only local state — user absorbs zero complexity
    if (uiPhase === "failure") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Card sx={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
                    <CardContent sx={{ p: 4 }}>
                        <CancelIcon sx={{ fontSize: 96, color: "error.main", mb: 2 }} />
                        <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>
                            Face Authentication Failed
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                            Let's try that again.
                        </Typography>
                        <Button fullWidth variant="contained" onClick={handleReset}>
                            Try Again
                        </Button>
                    </CardContent>
                </Card>
            </Box>
        );
    }

    // ── Screen 5: Success ────────────────────────────────────────────────────────
    // Peak-End Rule: most polished screen — this is what the lawyer remembers
    // Green-bordered avatar with glow, large checkmark, success-colored CTA
    if (uiPhase === "success") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Box sx={{ maxWidth: 400, width: "100%", textAlign: "center" }}>
                    <CheckCircleIcon sx={{ fontSize: 64, color: "success.main", mb: 2 }} />
                    <Avatar
                        src={image}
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
                        Continue
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Screen 6: Submitted (end of wizard for a brand-new lawyer) ───────────────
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
