import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
    Box, Typography, Button, Stack, LinearProgress,
    TextField, IconButton, Alert, AlertTitle, Divider,
    Autocomplete, Stepper, Step, StepLabel, Fade, Card, CardContent,
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import BadgeIcon from "@mui/icons-material/Badge";
import HistoryEduIcon from "@mui/icons-material/HistoryEdu";
import PersonIcon from "@mui/icons-material/Person";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import VideocamIcon from "@mui/icons-material/Videocam";
import { keyframes } from "@mui/system";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useAffidavitState } from "../../../States/AuthStates";
import { CountryOption, COUNTRIES } from "../../../Utils/countries";
import { compressImage, IMAGE_LIMITS } from "../../../Utils/imageUtils";
import { publishBadge, publishMetadata } from "../../../Utils/NostrUtilsMan";
import { useLivenessChallenge, cameraErrorMessages } from "../../../Utils/livenessChallenge";
import { Camera } from "react-camera-pro";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";
import { SignupProps } from "../../../Props/SignupProps";
import IdVerification from "./idVerification";

const pulse = keyframes`
  0%   { box-shadow: 0 0 0 0 rgba(25,118,210,0.4); }
  70%  { box-shadow: 0 0 0 16px rgba(25,118,210,0); }
  100% { box-shadow: 0 0 0 0 rgba(25,118,210,0); }
`;

type Phase = "intro" | "details" | "ibp_scan" | "liveness" | "keys";
type KeyPhase = "idle" | "generating" | "complete";

const requirements = [
    {
        icon: <BadgeIcon sx={{ fontSize: 28, color: "#1565c0" }} />,
        bg: "#e3f2fd",
        label: "Name & Country",
        detail: "Your legal name and country of practice — used to route you to the right verification path.",
    },
    {
        icon: <VideocamIcon sx={{ fontSize: 28, color: "#6a1b9a" }} />,
        bg: "#f3e5f5",
        label: "Working Camera",
        detail: "A brief liveness check (look around, smile) captures a live-check photo used later to verify you're really you.",
    },
    {
        icon: <HistoryEduIcon sx={{ fontSize: 28, color: "#2e7d32" }} />,
        bg: "#e8f5e9",
        label: "Notary Access (later)",
        detail: "After this, you'll generate an affidavit to print, notarize, apostille, and upload — that's the next step.",
    },
];

/**
 * Signup step 1: account creation. Captures name + country (moved earlier so the
 * rest of the wizard, including AD-63's IBP QR-scan routing, can read them before
 * the affidavit form renders), runs the liveness challenge, generates the Nostr
 * keypair, and creates the account. The live-check photo captured here doubles as
 * a placeholder profile picture — fine since lawyers aren't publicly listed until
 * Super Admin approval — and is persisted server-side (`live_check_photo`) so the
 * later face-comparison step can compare against it without re-capturing.
 */
const AccountCreation = ({ onNext }: SignupProps) => {
    const { formData, setFormData } = useAffidavitState((state) => state);

    const [phase, setPhase] = useState<Phase>("intro");
    const [ibpAttempted, setIbpAttempted] = useState(false);
    const [keyPhase, setKeyPhase] = useState<KeyPhase>("idle");
    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [genProgress, setGenProgress] = useState(0);
    const [genLabel, setGenLabel] = useState("Generating your keys…");

    const liveness = useLivenessChallenge();

    // Photo captured — advance straight into key generation.
    useEffect(() => {
        if (liveness.image && phase === "liveness") {
            setPhase("keys");
        }
    }, [liveness.image, phase]);

    const genStages = [
        { progress: 20, label: "Generating your keys…" },
        { progress: 50, label: "Creating your account…" },
        { progress: 78, label: "Publishing your profile…" },
        { progress: 88, label: "Almost done…" },
    ];

    const runGenStages = () => {
        setGenProgress(genStages[0].progress);
        setGenLabel(genStages[0].label);
        const timings = [900, 1800, 2700];
        timings.forEach((t, i) => {
            setTimeout(() => {
                setGenProgress(genStages[i + 1].progress);
                setGenLabel(genStages[i + 1].label);
            }, t);
        });
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        showAlert("Copied to clipboard!", "success");
    };

    const detailsValid = formData.firstName.trim() && formData.lastName.trim() && formData.country.trim();

    const handleSignup = async () => {
        setKeyPhase("generating");
        runGenStages();

        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);
        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);
        const pubkeyHex = getPublicKey(privateKey);

        try {
            // The live-check photo doubles as a placeholder profile picture — fine
            // pre-approval, since lawyers aren't publicly listed until a Super Admin
            // approves them. Compressed separately at each preset's target size.
            let profilePicUrl: string | undefined;
            let liveCheckPhoto: string | undefined;
            if (liveness.image) {
                try {
                    liveCheckPhoto = await compressImage(liveness.image, IMAGE_LIMITS.selfie.maxWidthPx, IMAGE_LIMITS.selfie.quality);
                    profilePicUrl = await compressImage(liveness.image, IMAGE_LIMITS.profilePic.maxWidthPx, IMAGE_LIMITS.profilePic.quality);
                } catch {
                    // non-fatal — signup proceeds without a photo either way
                }
            }

            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
                profile_pic_url: profilePicUrl,
                live_check_photo: liveCheckPhoto,
            });

            // Unlike the old last-step generateKey.tsx, this does NOT clear
            // useAffidavitState — firstName/lastName/country/npub captured here
            // are still needed by the affidavit-generation step that follows.
            setFormData("npub", newNpub);

            try {
                const badge = await axios.post(`${API_URL}/api/badge`, {
                    content: "",
                    kind: 10777,
                    created_at: Math.floor(Date.now() / 1000),
                    pubkey: pubkeyHex,
                    tags: [],
                });
                const fullName = `${formData.firstName} ${formData.lastName}`.trim();
                // profilePicture is the 5th positional arg — bio/lnUrl passed as
                // undefined so the photo lands in the right field.
                await publishMetadata(newNsec, fullName, undefined, undefined, profilePicUrl);
                await publishBadge(newNsec, badge.data);
            } catch (postSignupErr) {
                console.error("[AccountCreation] post-signup publishing failed:", postSignupErr);
                showAlert(
                    "Account created, but badge/profile publishing failed. You can still continue — this can be retried later from your profile.",
                    "warning"
                );
            }

            setNpub(newNpub);
            setNsec(newNsec);
            setGenProgress(100);
            setKeyPhase("complete");
        } catch (err) {
            const message = extractApiError(err);
            console.error("[AccountCreation] signup failed:", err);
            showAlert(message, "danger");
            setKeyPhase("idle");
        }
    };

    // ── Phase: Intro ──────────────────────────────────────────────────────────────
    if (phase === "intro") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 460, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <Typography variant="h5" gutterBottom sx={{ fontWeight: 700 }}>
                        Lawyer Signup
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                        Before you begin, make sure you have the following ready.
                    </Typography>

                    <Stack spacing={2} sx={{ mb: 4 }}>
                        {requirements.map(({ icon, bg, label, detail }) => (
                            <Box key={label} sx={{ display: "flex", alignItems: "flex-start", gap: 2 }}>
                                <Box sx={{ width: 52, height: 52, borderRadius: 2, bgcolor: bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                                    {icon}
                                </Box>
                                <Box>
                                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{label}</Typography>
                                    <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>{detail}</Typography>
                                </Box>
                            </Box>
                        ))}
                    </Stack>

                    <Button variant="contained" fullWidth size="large" onClick={() => setPhase("details")} sx={{ borderRadius: 2, textTransform: "none", fontWeight: 600, mb: 2 }}>
                        I'm ready — Start
                    </Button>

                    <Divider sx={{ mb: 2 }} />

                    <Typography variant="caption" color="text.secondary">
                        Already have an account?{" "}
                        <Link to="/admin" style={{ color: "inherit" }}>Log in</Link>
                    </Typography>
                </Box>
            </Box>
        );
    }

    // ── Phase: Details (name + country) ──────────────────────────────────────────
    if (phase === "details") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 460, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Step 1 of 4</Typography>
                    <LinearProgress variant="determinate" value={25} sx={{ mb: 3, borderRadius: 1 }} />

                    <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>Tell us about yourself</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                        This autofills your affidavit later, so you won't need to enter it twice.
                    </Typography>

                    <Stack spacing={2}>
                        <Stack direction="row" spacing={1.5}>
                            <TextField
                                label="First name"
                                size="small"
                                fullWidth
                                value={formData.firstName}
                                onChange={(e) => setFormData("firstName", e.target.value)}
                            />
                            <TextField
                                label="M.I."
                                size="small"
                                sx={{ maxWidth: 90 }}
                                value={formData.middleInitial}
                                onChange={(e) => setFormData("middleInitial", e.target.value)}
                            />
                            <TextField
                                label="Last name"
                                size="small"
                                fullWidth
                                value={formData.lastName}
                                onChange={(e) => setFormData("lastName", e.target.value)}
                            />
                        </Stack>

                        <Autocomplete<CountryOption>
                            options={COUNTRIES}
                            value={COUNTRIES.find(c => c.label === formData.country) ?? null}
                            onChange={(_, val) => {
                                setFormData("country", val?.label ?? "");
                                if (val?.code === "PH" && !ibpAttempted) {
                                    setIbpAttempted(true);
                                    setPhase("ibp_scan");
                                }
                            }}
                            getOptionLabel={(opt) => opt.label}
                            isOptionEqualToValue={(opt, val) => opt.label === val.label}
                            renderOption={(props, opt) => (
                                <li {...props} key={opt.label}>
                                    <span style={{ marginRight: 8, fontSize: "1.2em" }}>{opt.flag}</span>
                                    {opt.label}
                                </li>
                            )}
                            renderInput={(params) => <TextField {...params} label="Country" size="small" fullWidth />}
                        />
                    </Stack>

                    <Button
                        fullWidth
                        variant="contained"
                        size="large"
                        disabled={!detailsValid}
                        onClick={() => setPhase("liveness")}
                        sx={{ mt: 3, textTransform: "none", fontWeight: 600, borderRadius: 2 }}
                    >
                        Continue
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Phase: IBP QR scan (Philippine lawyers only; runs in addition to,
    // not instead of, the ID-card self-upload in affidavit generation) ──────────
    if (phase === "ibp_scan") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 560, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <IdVerification
                        onNext={() => setPhase("details")}
                        onPrev={() => setPhase("details")}
                    />
                </Box>
            </Box>
        );
    }

    // ── Phase: Liveness ───────────────────────────────────────────────────────────
    if (phase === "liveness") {
        if (liveness.phase === "loading") {
            return (
                <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    <LinearProgress sx={{ width: 200 }} />
                </Box>
            );
        }

        if (liveness.phase === "ready") {
            return (
                <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                    <Box sx={{ width: "100%", maxWidth: 480 }}>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1, textAlign: "center" }}>Step 1 of 4</Typography>
                        <LinearProgress variant="determinate" value={25} sx={{ mb: 4, borderRadius: 1 }} />

                        <Typography variant="h5" sx={{ fontWeight: "bold", textAlign: "center", mb: 1 }}>Live-Check</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", mb: 4 }}>
                            A quick liveness check — this photo is used later to verify you're really you.
                        </Typography>

                        <Box sx={{ display: "flex", justifyContent: "center", mb: 4 }}>
                            <Box sx={{ width: 260, height: 260, borderRadius: "50%", border: "4px solid", borderColor: "primary.main", display: "flex", alignItems: "center", justifyContent: "center", animation: `${pulse} 2s infinite` }}>
                                <PersonIcon sx={{ fontSize: 120, color: "primary.light" }} />
                            </Box>
                        </Box>

                        <Button fullWidth variant="contained" size="large" onClick={liveness.start} sx={{ py: 1.5 }}>
                            I'm Ready — Start Verification
                        </Button>
                    </Box>
                </Box>
            );
        }

        if (liveness.phase === "retry") {
            return (
                <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", px: 2 }}>
                    <Card sx={{ maxWidth: 360, width: "100%", textAlign: "center" }}>
                        <CardContent sx={{ p: 4 }}>
                            <VideocamIcon sx={{ fontSize: 80, color: "success.main", mb: 2 }} />
                            <Typography variant="h5" sx={{ fontWeight: "bold", mb: 1 }}>Let's try another take</Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>We could not capture clearly. Please retry.</Typography>
                            <Button fullWidth variant="contained" onClick={liveness.reset}>Retry Capture</Button>
                        </CardContent>
                    </Card>
                </Box>
            );
        }

        // liveness.phase === "active" — the useEffect above transitions phase once
        // liveness.image is captured, so this just renders the in-progress challenge UI.
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 480 }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1, textAlign: "center" }}>Step 1 of 4</Typography>
                    <LinearProgress variant="determinate" value={25} sx={{ mb: 3, borderRadius: 1 }} />

                    <Stepper activeStep={liveness.passedChallenges.length} sx={{ mb: 3 }}>
                        {[0, 1, 2].map((i) => <Step key={i}><StepLabel /></Step>)}
                    </Stepper>

                    <Box sx={{ display: "flex", justifyContent: "center", mb: 2, position: "relative" }}>
                        <Box sx={{ width: 260, height: 260, borderRadius: "50%", overflow: "hidden", border: "4px solid", borderColor: liveness.challengeFeedback === "pass" ? "success.main" : "primary.main", transition: "border-color 0.2s", flexShrink: 0, position: "relative" }}>
                            <Camera ref={liveness.videoRef} facingMode="user" aspectRatio={1} errorMessages={cameraErrorMessages} />
                            {liveness.isVerified && liveness.getReadyPhase && (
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
                            {liveness.isVerified && !liveness.getReadyPhase && liveness.countdown !== null && (
                                <Box sx={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", bgcolor: "rgba(0,0,0,0.55)" }}>
                                    <Typography variant="h2" sx={{ fontWeight: "bold", color: "white" }}>{liveness.countdown}</Typography>
                                    <Typography variant="body2" sx={{ color: "rgba(255,255,255,0.8)" }}>Hold still…</Typography>
                                </Box>
                            )}
                        </Box>

                        <Fade in={liveness.challengeFeedback === "pass"} timeout={200}>
                            <Box sx={{ position: "absolute", bottom: 0, left: "50%", transform: "translateX(-50%)", display: "flex", alignItems: "center", gap: 0.5, bgcolor: "success.main", color: "white", px: 2, py: 0.5, borderRadius: 2 }}>
                                <CheckCircleIcon fontSize="small" />
                                <Typography variant="body2" sx={{ fontWeight: "bold" }}>Got it!</Typography>
                            </Box>
                        </Fade>
                    </Box>

                    <Typography variant="h6" sx={{ textAlign: "center", fontWeight: "bold", mb: 0.5 }}>
                        {liveness.isVerified
                            ? liveness.getReadyPhase
                                ? "Get ready!"
                                : liveness.countdown !== null
                                ? `Taking photo in ${liveness.countdown}…`
                                : "Processing photo…"
                            : liveness.currentChallenge
                            ? `Challenge ${liveness.passedChallenges.length + 1} of 3 — ${liveness.friendlyChallengeText(liveness.currentChallenge)}`
                            : "Loading…"}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center" }}>
                        {liveness.isVerified
                            ? liveness.getReadyPhase
                                ? "The photo will be taken in just a moment."
                                : "Hold still and look straight at the camera."
                            : "Perform the action shown above."}
                    </Typography>
                </Box>
            </Box>
        );
    }

    // ── Phase: Keys (idle / generating / complete) ───────────────────────────────
    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
            <Box sx={{ width: "100%", maxWidth: 500, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Step 1 of 4</Typography>
                <LinearProgress variant="determinate" value={25} sx={{ mb: 3, borderRadius: 1 }} />

                {keyPhase === "idle" && (
                    <Stack spacing={3} sx={{ alignItems: "center" }}>
                        <Box sx={{ width: 72, height: 72, borderRadius: "50%", bgcolor: "#e3f2fd", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <VpnKeyIcon sx={{ fontSize: 36, color: "#1565c0" }} />
                        </Box>
                        <Box sx={{ textAlign: "center" }}>
                            <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.75 }}>Generate Your Keys</Typography>
                            <Typography variant="body2" color="text.secondary">
                                MIL - Online uses Nostr — a decentralized protocol. Your keys are generated locally and never stored on our servers.
                            </Typography>
                        </Box>
                        <Button fullWidth variant="contained" size="large" onClick={handleSignup} sx={{ textTransform: "none", fontWeight: 600, borderRadius: 2 }}>
                            Generate Keys
                        </Button>
                    </Stack>
                )}

                {keyPhase === "generating" && (
                    <Box sx={{ py: 6, display: "flex", flexDirection: "column", gap: 2 }}>
                        <Typography variant="body1" sx={{ fontWeight: 500 }}>{genLabel}</Typography>
                        <LinearProgress variant="determinate" value={genProgress} sx={{ height: 8, borderRadius: 1 }} />
                        <Typography variant="body2" color="text.secondary">This may take a moment.</Typography>
                    </Box>
                )}

                {keyPhase === "complete" && (
                    <Stack spacing={2.5}>
                        <Alert severity="info" icon={<HourglassTopIcon />}>
                            <AlertTitle>Account Created</AlertTitle>
                            Save your keys above — you'll need them to log back in. Next, you'll generate your affidavit.
                        </Alert>

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Your Public Key (npub)
                            </Typography>
                            <Box sx={{ display: "flex", gap: 1 }}>
                                <TextField value={npub} size="small" fullWidth slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.78rem" } } }} />
                                <IconButton onClick={() => copyToClipboard(npub)} size="small" sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}>
                                    <ContentCopyIcon fontSize="small" />
                                </IconButton>
                            </Box>
                        </Box>

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Your Private Key (nsec)
                            </Typography>
                            <Box sx={{ display: "flex", gap: 1 }}>
                                <TextField value={nsec} type={showNsec ? "text" : "password"} size="small" fullWidth slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.78rem" } } }} />
                                <IconButton onClick={() => setShowNsec(!showNsec)} size="small" sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}>
                                    {showNsec ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                                </IconButton>
                                <IconButton onClick={() => copyToClipboard(nsec)} size="small" sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}>
                                    <ContentCopyIcon fontSize="small" />
                                </IconButton>
                            </Box>
                            <Alert severity="error" sx={{ mt: 1 }}>
                                Save your nsec somewhere safe. It cannot be recovered if lost.
                            </Alert>
                        </Box>

                        <Divider />

                        <Button fullWidth variant="contained" onClick={onNext} sx={{ textTransform: "none", fontWeight: 600 }}>
                            Continue to Affidavit
                        </Button>
                    </Stack>
                )}
            </Box>
        </Box>
    );
};

export default AccountCreation;
