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
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import BadgeIcon from "@mui/icons-material/Badge";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useAffidavitState, useIdState, usePendingKeyState } from "../../../States/AuthStates";
import { CountryOption, COUNTRIES } from "../../../Utils/countries";
import { publishMetadata } from "../../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../../Utils/NostrUtilsExt";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";
import AuthPageShell from "../../../Auth/AuthPageShell";

type Phase = "intro" | "details" | "keys";
type KeyPhase = "idle" | "generating" | "complete";

const requirements = [
    {
        icon: <BadgeIcon sx={{ fontSize: 28, color: "primary.dark" }} />,
        bg: "primary.light",
        label: "Name, Country & Address",
        detail: "Your legal name, country of practice, and address — used to route you to the right verification path.",
    },
];

const authButtonSx = { borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 };
const authTitleSx = { fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 };

/**
 * Lawyer Sign Up — the entire signup flow. Captures name, country, and address,
 * then generates the Nostr keypair to create the account. That's it — there is
 * no next wizard step.
 *
 * ID capture, affidavit generation/submission, IBP registry verification, and
 * face verification are out of scope here; they happen later, only from the
 * lawyer's Verification profile tab. `affidavitGeneration.tsx`,
 * `affidavitScreening.tsx`, `idVerification.tsx`, `faceVerification.tsx`, and
 * `livenessChallenge.ts` are left in place, unreferenced by this signup flow,
 * for that reuse rather than deleted.
 */
const AccountCreation = () => {
    const { formData, setFormData, clearFormData: clearAffidavitData } = useAffidavitState((state) => state);
    const { clearFormData: clearIdData } = useIdState((state) => state);
    // A key handed off from the unified login page after a USER_NOT_FOUND — register *this*
    // key instead of minting a new one out from under the user. `nsec` is absent for an
    // extension-sourced key, so the profile-metadata publish below signs through the
    // extension instead.
    const pendingKey = usePendingKeyState((state) => state);
    const hasPendingKey = pendingKey.npub !== null;

    const [phase, setPhase] = useState<Phase>("intro");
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

    const detailsValid = formData.fullName.trim() && formData.country.trim() && formData.address.trim();

    const handleSignup = async () => {
        setKeyPhase("generating");
        runGenStages();

        let newNpub: string;
        let newNsec: string; // "" for a pending nip-07 key — there is no private key to show
        if (hasPendingKey) {
            newNpub = pendingKey.npub!;
            newNsec = pendingKey.nsec ?? "";
        } else {
            const privateKey = generateSecretKey();
            const publicKey = getPublicKey(privateKey);
            newNsec = nip19.nsecEncode(privateKey);
            newNpub = nip19.npubEncode(publicKey);
        }

        try {
            // No live-check photo exists yet at this point (see file header) — profile
            // pic is left blank for now rather than substituted with something else;
            // it can be set properly later once a real photo exists.
            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
            });

            setFormData("npub", newNpub);

            // The verified-lawyer badge (kind 10777) is NO LONGER published here.
            // A badge attests that the platform has vouched for this account, so it
            // must only be issued once a Super Admin / Paralegal approves the
            // application — issuance now happens server-side from the approval
            // chokepoint. Publishing it at signup would broadcast an
            // MIL-Online-attested lawyer claim for an unvetted account.
            // Only the public profile metadata (kind 0) is published now.
            try {
                // Geocoding is best-effort enrichment for "Lawyers near you" distance sorting
                // only — it must never block the rest of the profile from saving, so failures
                // are swallowed here rather than propagating into the outer try/catch below.
                let geocode;
                if (formData.address) {
                    geocode = await axios.post(`${API_URL}/api/geocode`, { address: formData.address }).catch((geocodeErr) => {
                        console.warn("[AccountCreation] geocoding address failed, continuing without geohash:", geocodeErr);
                        return null;
                    });
                } else {
                    geocode = null;
                }

                // A pending nip-07 key has no private key here to sign with directly —
                // sign through the same extension the user logged in with instead, same as
                // every other extension-signed publish in the app.
                if (newNsec) {
                    await publishMetadata(newNsec, {
                        displayName: formData.fullName,
                        address: formData.address,
                        country: formData.country,
                        geohash: geocode?.data.geohash,
                        label: geocode?.data.label,
                    });
                } else {
                    await publishMetadataExtension({
                        displayName: formData.fullName,
                        address: formData.address,
                        country: formData.country,
                        geohash: geocode?.data.geohash,
                        label: geocode?.data.label,
                    });
                }
            } catch (postSignupErr) {
                console.error("[AccountCreation] profile publishing failed:", postSignupErr);
                showAlert(
                    "Account created, but profile publishing failed. You can still continue — this can be retried later from your profile.",
                    "warning"
                );
            }

            if (hasPendingKey) {
                usePendingKeyState.getState().clearPendingKey();
            }

            // This is now the last step — nothing downstream needs the captured
            // form data anymore, so clear it (npub/nsec for display are already
            // held in this component's own local state below).
            clearAffidavitData();
            clearIdData();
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
            <AuthPageShell maxWidth={480}>
                <Typography sx={authTitleSx}>Lawyer Signup</Typography>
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

                <Button variant="contained" fullWidth onClick={() => setPhase("details")} sx={{ ...authButtonSx, mb: 2 }}>
                    I'm ready — Start
                </Button>

                <Divider sx={{ mb: 2 }} />

                <Box sx={{ textAlign: "center" }}>
                    <Link to="/admin" style={{ color: "inherit", textDecoration: "none" }}>
                        <Typography variant="body2" color="text.secondary">Already have an account? Log in</Typography>
                    </Link>
                </Box>
            </AuthPageShell>
        );
    }

    // ── Phase: Details (name, country, address) ──────────────────────────────────
    if (phase === "details") {
        return (
            <AuthPageShell maxWidth={480}>
                <LinearProgress variant="determinate" value={50} sx={{ mb: 3, borderRadius: 1 }} />

                <Typography sx={authTitleSx}>Tell us about yourself</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    This autofills your affidavit later, so you won't need to enter it twice.
                </Typography>

                <Stack spacing={2}>
                    <TextField
                        label="Full name"
                        size="small"
                        fullWidth
                        value={formData.fullName}
                        onChange={(e) => setFormData("fullName", e.target.value)}
                    />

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

                    <TextField
                        label="Address"
                        size="small"
                        fullWidth
                        value={formData.address}
                        onChange={(e) => setFormData("address", e.target.value)}
                    />
                </Stack>

                <Button
                    fullWidth
                    variant="contained"
                    disabled={!detailsValid}
                    onClick={() => setPhase("keys")}
                    sx={{ ...authButtonSx, mt: 3 }}
                >
                    Continue
                </Button>
            </AuthPageShell>
        );
    }

    // ── Phase: Keys (idle / generating / complete) ───────────────────────────────
    return (
        <AuthPageShell maxWidth={500}>
            <LinearProgress variant="determinate" value={100} sx={{ mb: 3, borderRadius: 1 }} />

            {keyPhase === "idle" && (
                <Stack spacing={3} sx={{ alignItems: "center" }}>
                    <Box sx={{ width: 72, height: 72, borderRadius: "50%", bgcolor: "primary.light", display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <VpnKeyIcon sx={{ fontSize: 36, color: "primary.dark" }} />
                    </Box>
                    <Box sx={{ textAlign: "center" }}>
                        <Typography sx={{ ...authTitleSx, mb: 0.75 }}>
                            {hasPendingKey ? "Register Your Key" : "Generate Your Keys"}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                            {hasPendingKey
                                ? "The key you signed in with isn't registered yet — we'll create your lawyer account with it."
                                : "MIL - Online uses Nostr — a decentralized protocol. Your keys are generated locally and never stored on our servers."}
                        </Typography>
                    </Box>
                    <Button fullWidth variant="contained" onClick={handleSignup} sx={authButtonSx}>
                        {hasPendingKey ? "Register" : "Generate Keys"}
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
                    <Alert severity="success" icon={<CheckCircleIcon />}>
                        <AlertTitle>Account Created</AlertTitle>
                        Save your keys above — you'll need them to log back in.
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

                    {nsec ? (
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
                    ) : (
                        <Typography variant="body2" color="text.secondary">
                            Your private key stays in your Nostr extension — it was never shared with this page.
                        </Typography>
                    )}

                    <Divider />

                    <Button fullWidth variant="contained" component={Link} to="/admin" sx={authButtonSx}>
                        Go to Login
                    </Button>
                </Stack>
            )}
        </AuthPageShell>
    );
};

export default AccountCreation;
