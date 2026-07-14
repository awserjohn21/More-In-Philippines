import { useState } from "react";
import { Link } from "react-router-dom";
import {
    Box, Typography, Button, Stack, LinearProgress,
    TextField, IconButton, Alert, AlertTitle, Divider,
    Autocomplete,
} from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import HourglassTopIcon from "@mui/icons-material/HourglassTop";
import BadgeIcon from "@mui/icons-material/Badge";
import HistoryEduIcon from "@mui/icons-material/HistoryEdu";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useAffidavitState, useIdState } from "../../../States/AuthStates";
import { CountryOption, COUNTRIES } from "../../../Utils/countries";
import { publishBadge, publishMetadata } from "../../../Utils/NostrUtilsMan";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";
import { SignupProps } from "../../../Props/SignupProps";
import IdVerification from "./idVerification";

type Phase = "intro" | "details" | "lawyer_id" | "ibp_scan" | "keys";
type KeyPhase = "idle" | "generating" | "complete";

const requirements = [
    {
        icon: <BadgeIcon sx={{ fontSize: 28, color: "#1565c0" }} />,
        bg: "#e3f2fd",
        label: "Name, Country & Lawyer ID",
        detail: "Your legal name, country of practice, and a photo of your lawyer ID card — used to route you to the right verification path.",
    },
    {
        icon: <HistoryEduIcon sx={{ fontSize: 28, color: "#2e7d32" }} />,
        bg: "#e8f5e9",
        label: "Notary Access (later)",
        detail: "After this, you'll generate an affidavit to print, notarize, apostille, and upload. A brief liveness check happens then too, right before you upload the scan.",
    },
];

/**
 * Signup step 1: account creation. Captures name + country (moved earlier so the
 * rest of the wizard, including AD-63's IBP QR-scan routing, can read them before
 * the affidavit form renders) and generates the Nostr keypair to create the account.
 *
 * The liveness challenge deliberately does NOT happen here — it lives in
 * affidavitGeneration.tsx's upload phase instead. Notarization/apostille is a
 * real-world process that can take days between generating the affidavit and
 * returning to upload the scan; capturing "proof of a live person" here, before
 * that gap, would mean the photo used for the Step 4 face-match could be stale by
 * the time it matters. Capturing it at upload time instead keeps it fresh through
 * to the face-comparison step, with no multi-day gap in between.
 */
const AccountCreation = ({ onNext }: SignupProps) => {
    const { formData, setFormData } = useAffidavitState((state) => state);
    const { setFormData: setIdFormData } = useIdState((state) => state);

    const [phase, setPhase] = useState<Phase>("intro");
    const [ibpAttempted, setIbpAttempted] = useState(false);
    const [keyPhase, setKeyPhase] = useState<KeyPhase>("idle");
    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [genProgress, setGenProgress] = useState(0);
    const [genLabel, setGenLabel] = useState("Generating your keys…");

    const genStages = [
        { progress: 20, label: "Generating your keys…" },
        { progress: 55, label: "Creating your account…" },
        { progress: 88, label: "Almost done…" },
    ];

    const runGenStages = () => {
        setGenProgress(genStages[0].progress);
        setGenLabel(genStages[0].label);
        const timings = [900, 1800];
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

    /** Reads the selected lawyer ID card photo as a data URL — same pattern as the
     * old affidavitGeneration.tsx upload, writing to both the affidavit form data
     * (embedded in a future affidavit) and the reference photo used for face-match. */
    const handleIdCardUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64 = reader.result as string;
                setFormData("idCardImage", base64);
                setIdFormData("id", base64);
            };
            reader.readAsDataURL(file);
        }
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
            // No live-check photo exists yet at this point (see file header) — profile
            // pic is left blank for now rather than substituted with something else;
            // it can be set properly later once a real photo exists.
            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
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
                await publishMetadata(newNsec, fullName);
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
                            onChange={(_, val) => setFormData("country", val?.label ?? "")}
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
                        onClick={() => setPhase("lawyer_id")}
                        sx={{ mt: 3, textTransform: "none", fontWeight: 600, borderRadius: 2 }}
                    >
                        Continue
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Phase: Lawyer ID (photo of the lawyer's ID card) ─────────────────────────
    if (phase === "lawyer_id") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 460, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>Step 1 of 4</Typography>
                    <LinearProgress variant="determinate" value={25} sx={{ mb: 3, borderRadius: 1 }} />

                    <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>Upload your lawyer ID</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                        A clear photo of your lawyer ID card. This also becomes the reference photo used to verify your identity later.
                    </Typography>

                    <Box
                        component="label"
                        htmlFor="lawyer-id-upload"
                        sx={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "center",
                            justifyContent: "center",
                            gap: 1,
                            border: "2px dashed",
                            borderColor: formData.idCardImage ? "success.main" : "divider",
                            borderRadius: 2,
                            p: formData.idCardImage ? 1.5 : 3,
                            cursor: "pointer",
                            transition: "border-color 0.2s",
                            "&:hover": { borderColor: "primary.main" },
                        }}
                    >
                        {formData.idCardImage ? (
                            <>
                                <img src={formData.idCardImage} alt="Lawyer ID preview" style={{ maxHeight: 180, borderRadius: 8, display: "block" }} />
                                <Typography variant="caption" color="text.secondary">Click to replace</Typography>
                            </>
                        ) : (
                            <>
                                <UploadFileIcon sx={{ fontSize: 36, color: "text.disabled" }} />
                                <Typography variant="body2" color="text.secondary">Click to upload</Typography>
                                <Typography variant="caption" color="text.disabled">JPEG or PNG</Typography>
                            </>
                        )}
                        <input id="lawyer-id-upload" type="file" accept="image/*" hidden onChange={handleIdCardUpload} />
                    </Box>

                    <Box sx={{ display: "flex", justifyContent: "space-between", pt: 3 }}>
                        <Button variant="outlined" onClick={() => setPhase("details")} sx={{ textTransform: "none" }}>
                            Previous
                        </Button>
                        <Button
                            variant="contained"
                            disabled={!formData.idCardImage}
                            onClick={() => {
                                const isPH = COUNTRIES.find(c => c.label === formData.country)?.code === "PH";
                                if (isPH && !ibpAttempted) {
                                    setIbpAttempted(true);
                                    setPhase("ibp_scan");
                                } else {
                                    setPhase("keys");
                                }
                            }}
                            sx={{ textTransform: "none", fontWeight: 600 }}
                        >
                            Continue
                        </Button>
                    </Box>
                </Box>
            </Box>
        );
    }

    // ── Phase: IBP QR scan (Philippine lawyers only; runs in addition to,
    // not instead of, the ID-card self-upload just captured above) — shown after
    // clicking Continue on the lawyer-ID upload. ──────────
    if (phase === "ibp_scan") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 560, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <IdVerification
                        onNext={() => setPhase("keys")}
                        onPrev={() => setPhase("lawyer_id")}
                    />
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
