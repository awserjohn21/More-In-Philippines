import { useState, useEffect } from "react";
import { Link } from "react-router-dom";
import {
    Box, Typography, Button, Stack, LinearProgress,
    TextField, IconButton, Alert, AlertTitle, Divider,
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useProfileState, useAffidavitState } from "../../../States/AuthStates";
import { compressImage, IMAGE_LIMITS } from "../../../Utils/imageUtils";
import { publishBadge, publishMetadata } from "../../../Utils/NostrUtilsMan";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";

type KeyPhase = "idle" | "generating" | "complete";

function GenerateKey() {
    const { formData: profileData, clearFormData: clearProfileData } = useProfileState((state) => state);
    const { formData: affidavitData, clearFormData } = useAffidavitState((state) => state);

    const [keyPhase, setKeyPhase] = useState<KeyPhase>("idle");
    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [genProgress, setGenProgress] = useState(0);
    const [genLabel, setGenLabel] = useState("Generating your keys…");

    const genStages = [
        { progress: 20, label: "Generating your keys…" },
        { progress: 50, label: "Creating your account…" },
        { progress: 78, label: "Publishing your profile…" },
        { progress: 88, label: "Almost done…" },
    ];

    useEffect(() => {
        if (keyPhase !== "generating") return;
        setGenProgress(genStages[0].progress);
        setGenLabel(genStages[0].label);
        const timings = [900, 1800, 2700];
        const timers = timings.map((t, i) =>
            setTimeout(() => {
                setGenProgress(genStages[i + 1].progress);
                setGenLabel(genStages[i + 1].label);
            }, t)
        );
        return () => timers.forEach(clearTimeout);
    }, [keyPhase]);

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        showAlert("Copied to clipboard!", "success");
    };

    const handleSignup = async () => {
        setKeyPhase("generating");

        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);
        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);
        const pubkeyHex = getPublicKey(privateKey);

        try {
            // Compress the profile pic (headshot extracted from ID card) and store as base64 in PostgreSQL.
            // Non-fatal: signup proceeds even if compression fails.
            let profilePicUrl: string | undefined;
            if (profileData.profilePic) {
                try {
                    const { maxWidthPx, quality } = IMAGE_LIMITS.profilePic;
                    profilePicUrl = await compressImage(profileData.profilePic as File | string, maxWidthPx, quality);
                } catch {
                    // non-fatal
                }
            }

            // ── AWS S3 profile pic upload (restore when credentials are active) ──────
            // TEMPORARY — AWS S3 DISABLED: profile pic is stored as compressed base64 in
            // PostgreSQL instead. When S3 is re-enabled, upload profileData.profilePic to
            // the public autodrafter bucket and pass the resulting URL as profile_pic_url.
            //
            // let profilePicUrl = "";
            // if (profileData.profilePic) {
            //     const imageupload = await axios.post(`${API_URL}/api/upload`, { file_type: profileData.profilePic.type });
            //     profilePicUrl = imageupload.data.file_url;
            //     await axios.put(imageupload.data.upload_url, profileData.profilePic, { headers: { "Content-Type": profileData.profilePic.type } });
            // }

            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
                submission_id: affidavitData.submissionId ?? undefined,
                profile_pic_url: profilePicUrl,
            });

            clearFormData();
            clearProfileData();

            try {
                const badge = await axios.post(`${API_URL}/api/badge`, {
                    content: "",
                    kind: 10777,
                    created_at: Math.floor(Date.now() / 1000),
                    pubkey: pubkeyHex,
                    tags: [],
                });
                await publishMetadata(newNsec, `${affidavitData.firstName} ${affidavitData.lastName}`.trim(), profilePicUrl);
                await publishBadge(newNsec, badge.data);
            } catch (postSignupErr) {
                console.error("[GenerateKey] post-signup publishing failed:", postSignupErr);
                showAlert(
                    "Lawyer account created, but badge/profile publishing failed. You can still log in with your generated nsec.",
                    "warning"
                );
            }

            setNpub(newNpub);
            setNsec(newNsec);
            setGenProgress(100);
            setKeyPhase("complete");
        } catch (err) {
            const message = extractApiError(err);
            console.error("[GenerateKey] signup failed:", err);
            showAlert(message, "danger");
            setKeyPhase("idle");
        }
    };

    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
            <Box sx={{
                width: "100%",
                maxWidth: 500,
                bgcolor: "white",
                borderRadius: 3,
                border: "1px solid",
                borderColor: "divider",
                p: { xs: 3, sm: 4 },
                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
            }}>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Step 5 of 5
                </Typography>
                <LinearProgress variant="determinate" value={100} sx={{ mb: 3, borderRadius: 1 }} />

                {/* ── Idle: Generate Keys ── */}
                {keyPhase === "idle" && (
                    <Stack spacing={3} sx={{ alignItems: "center" }}>
                        <Box sx={{
                            width: 72, height: 72, borderRadius: "50%",
                            bgcolor: "#e3f2fd",
                            display: "flex", alignItems: "center", justifyContent: "center",
                        }}>
                            <VpnKeyIcon sx={{ fontSize: 36, color: "#1565c0" }} />
                        </Box>

                        <Box sx={{ textAlign: "center" }}>
                            <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.75 }}>
                                Generate Your Keys
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                MIL - Online uses Nostr — a decentralized protocol. Your keys are generated locally and never stored on our servers.
                            </Typography>
                        </Box>

                        <Button
                            fullWidth
                            variant="contained"
                            size="large"
                            onClick={handleSignup}
                            sx={{ textTransform: "none", fontWeight: 600, borderRadius: 2 }}
                        >
                            Generate Keys
                        </Button>

                        <Typography variant="caption" color="text.secondary">
                            Already have keys?{" "}
                            <Link to="/admin" style={{ color: "inherit" }}>Log in</Link>
                        </Typography>
                    </Stack>
                )}

                {/* ── Generating: Progress bar ── */}
                {keyPhase === "generating" && (
                    <Box sx={{ py: 6, display: "flex", flexDirection: "column", gap: 2 }}>
                        <Typography variant="body1" sx={{ fontWeight: 500 }}>{genLabel}</Typography>
                        <LinearProgress
                            variant="determinate"
                            value={genProgress}
                            sx={{ height: 8, borderRadius: 1 }}
                        />
                        <Typography variant="body2" color="text.secondary">This may take a moment.</Typography>
                    </Box>
                )}

                {/* ── Complete: Keys + Pending ── */}
                {keyPhase === "complete" && (
                    <Stack spacing={2.5}>
                        <Alert severity="warning" icon={<HourglassTopIcon />}>
                            <AlertTitle>Account Pending Approval</AlertTitle>
                            Save your keys above. Once a Super Admin reviews your credentials, try logging in — the app will let you through when you're approved.
                        </Alert>

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Your Public Key (npub)
                            </Typography>
                            <Box sx={{ display: "flex", gap: 1 }}>
                                <TextField
                                    value={npub}
                                    size="small"
                                    fullWidth
                                    slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.78rem" } } }}
                                />
                                <IconButton
                                    onClick={() => copyToClipboard(npub)}
                                    size="small"
                                    sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}
                                >
                                    <ContentCopyIcon fontSize="small" />
                                </IconButton>
                            </Box>
                        </Box>

                        <Box>
                            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Your Private Key (nsec)
                            </Typography>
                            <Box sx={{ display: "flex", gap: 1 }}>
                                <TextField
                                    value={nsec}
                                    type={showNsec ? "text" : "password"}
                                    size="small"
                                    fullWidth
                                    slotProps={{ input: { readOnly: true, style: { fontFamily: "monospace", fontSize: "0.78rem" } } }}
                                />
                                <IconButton
                                    onClick={() => setShowNsec(!showNsec)}
                                    size="small"
                                    sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}
                                >
                                    {showNsec ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                                </IconButton>
                                <IconButton
                                    onClick={() => copyToClipboard(nsec)}
                                    size="small"
                                    sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, px: 1.5, flexShrink: 0 }}
                                >
                                    <ContentCopyIcon fontSize="small" />
                                </IconButton>
                            </Box>
                            <Alert severity="error" sx={{ mt: 1 }}>
                                Save your nsec somewhere safe. It cannot be recovered if lost.
                            </Alert>
                        </Box>

                        <Divider />

                        <Button
                            fullWidth
                            variant="outlined"
                            component={Link}
                            to="/admin"
                            sx={{ textTransform: "none" }}
                        >
                            Back to Login
                        </Button>
                    </Stack>
                )}
            </Box>
        </Box>
    );
}

export default GenerateKey;
