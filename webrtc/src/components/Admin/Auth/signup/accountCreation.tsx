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
import { useAffidavitState, useIdState } from "../../../States/AuthStates";
import { CountryOption, COUNTRIES } from "../../../Utils/countries";
import { publishBadge, publishMetadata } from "../../../Utils/NostrUtilsMan";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";
import { getPendingLawyerSignupKey, clearPendingLawyerSignupKey } from "../../../Utils/AuthContext";

type Phase = "intro" | "details" | "keys";
type KeyPhase = "idle" | "generating" | "complete";

const requirements = [
    {
        icon: <BadgeIcon sx={{ fontSize: 28, color: "#1565c0" }} />,
        bg: "#e3f2fd",
        label: "Name, Country & Address",
        detail: "Your legal name, country of practice, and address — used to route you to the right verification path.",
    },
];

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

    // Set by the lawyer login page when a signature already proved ownership of
    // a Nostr key (manual nsec or NIP-07 extension) but the npub isn't a
    // registered lawyer yet — reuse that key instead of minting a new one.
    // Session-scoped and cleared on any other login outcome (AuthContext.ts), so
    // an unrelated, already-registered session elsewhere in this browser can never
    // be mistaken for "this key just failed to log in, safe to reuse for signup."
    const existingAccountInfo = getPendingLawyerSignupKey() as {
        pubkey?: string;
        nsec?: string;
        signerType?: string;
    };
    const hasExistingKey = Boolean(existingAccountInfo.pubkey);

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

        let pubkeyHex: string;
        let newNsec: string;
        let newNpub: string;

        if (hasExistingKey && existingAccountInfo.pubkey) {
            // Already proved ownership of this key during the failed lawyer
            // login attempt — reuse it rather than generating a second, unrelated
            // identity. nsec is only present if they logged in via manual nsec
            // entry; extension (NIP-07) logins never expose it to us.
            pubkeyHex = existingAccountInfo.pubkey;
            newNpub = nip19.npubEncode(pubkeyHex);
            newNsec = existingAccountInfo.nsec ?? "";
        } else {
            const privateKey = generateSecretKey();
            pubkeyHex = getPublicKey(privateKey);
            newNsec = nip19.nsecEncode(privateKey);
            newNpub = nip19.npubEncode(pubkeyHex);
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

            if (newNsec) {
                try {
                    const geocodePromise = formData.address.trim()
                        ? axios.post(`${API_URL}/api/geocode`, { address: formData.address }).catch((geocodeErr) => {
                              // Geocoding is best-effort enrichment for "Lawyers near you" distance sorting
                              // only — it must never block the profile itself from publishing, so failures
                              // are swallowed here rather than propagating into Promise.all below.
                              console.warn("[AccountCreation] geocoding address failed, continuing without geohash:", geocodeErr);
                              return null;
                          })
                        : Promise.resolve(null);

                    const [badge, geocode] = await Promise.all([
                        axios.post(`${API_URL}/api/badge`, {
                            content: "",
                            kind: 10777,
                            created_at: Math.floor(Date.now() / 1000),
                            pubkey: pubkeyHex,
                            tags: [],
                        }),
                        geocodePromise,
                    ]);

                    await publishMetadata(newNsec, {
                        displayName: formData.fullName,
                        address: formData.address,
                        country: formData.country,
                        geohash: geocode?.data.geohash,
                        label: geocode?.data.label,
                    });
                    await publishBadge(newNsec, badge.data);
                } catch (postSignupErr) {
                    console.error("[AccountCreation] post-signup publishing failed:", postSignupErr);
                    showAlert(
                        "Account created, but badge/profile publishing failed. You can still continue — this can be retried later from your profile.",
                        "warning"
                    );
                }
            } else {
                // Existing key came from a NIP-07 extension login — we never have
                // its nsec, so we can't sign the badge/metadata events locally.
                // Same as the failure case above, this can be retried from profile.
                console.warn("[AccountCreation] no nsec available for existing key; skipping badge/profile publish.");
                showAlert(
                    "Account verified as a lawyer. Badge/profile publishing can be set up later from your profile.",
                    "info"
                );
            }

            // This is now the last step — nothing downstream needs the captured
            // form data anymore, so clear it (npub/nsec for display are already
            // held in this component's own local state below).
            clearAffidavitData();
            clearIdData();
            if (hasExistingKey) clearPendingLawyerSignupKey();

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

    // ── Phase: Details (name, country, address) ──────────────────────────────────
    if (phase === "details") {
        return (
            <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", px: 2 }}>
                <Box sx={{ width: "100%", maxWidth: 460, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                    <LinearProgress variant="determinate" value={50} sx={{ mb: 3, borderRadius: 1 }} />

                    <Typography variant="h5" sx={{ fontWeight: 700, mb: 0.5 }}>Tell us about yourself</Typography>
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
                        size="large"
                        disabled={!detailsValid}
                        onClick={() => setPhase("keys")}
                        sx={{ mt: 3, textTransform: "none", fontWeight: 600, borderRadius: 2 }}
                    >
                        Continue
                    </Button>
                </Box>
            </Box>
        );
    }

    // ── Phase: Keys (idle / generating / complete) ───────────────────────────────
    return (
        <Box sx={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", bgcolor: "grey.50", p: 2 }}>
            <Box sx={{ width: "100%", maxWidth: 500, bgcolor: "white", borderRadius: 3, border: "1px solid", borderColor: "divider", p: { xs: 3, sm: 4 }, boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                <LinearProgress variant="determinate" value={100} sx={{ mb: 3, borderRadius: 1 }} />

                {keyPhase === "idle" && (
                    <Stack spacing={3} sx={{ alignItems: "center" }}>
                        <Box sx={{ width: 72, height: 72, borderRadius: "50%", bgcolor: "#e3f2fd", display: "flex", alignItems: "center", justifyContent: "center" }}>
                            <VpnKeyIcon sx={{ fontSize: 36, color: "#1565c0" }} />
                        </Box>
                        <Box sx={{ textAlign: "center" }}>
                            <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.75 }}>
                                {hasExistingKey ? "Verify as a Lawyer" : "Generate Your Keys"}
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {hasExistingKey
                                    ? "You're already using a Nostr key — we'll verify your existing account as a lawyer, no new key needed."
                                    : "MIL - Online uses Nostr — a decentralized protocol. Your keys are generated locally and never stored on our servers."}
                            </Typography>
                        </Box>
                        <Button fullWidth variant="contained" size="large" onClick={handleSignup} sx={{ textTransform: "none", fontWeight: 600, borderRadius: 2 }}>
                            {hasExistingKey ? "Verify Account" : "Generate Keys"}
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
                            {nsec
                                ? "Save your keys above — you'll need them to log back in."
                                : "Your account is now verified as a lawyer — log back in the same way you did before."}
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

                        {nsec && (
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
                        )}

                        <Divider />

                        <Button fullWidth variant="contained" component={Link} to="/admin" sx={{ textTransform: "none", fontWeight: 600 }}>
                            Go to Login
                        </Button>
                    </Stack>
                )}
            </Box>
        </Box>
    );
};

export default AccountCreation;
