import { useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
    Box, Typography, Button, Stack, TextField, IconButton, Alert, Autocomplete, Checkbox,
    Collapse, FormControlLabel, InputAdornment,
} from "@mui/material";
import BadgeOutlinedIcon from "@mui/icons-material/BadgeOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DownloadIcon from "@mui/icons-material/Download";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useAffidavitState, useIdState, usePendingKeyState } from "../../../States/AuthStates";
import { useProductName } from "../../../States/BrandingState";
import { CountryOption, COUNTRIES } from "../../../Utils/countries";
import { publishMetadata } from "../../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../../Utils/NostrUtilsExt";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";
import { signChallenge, signerForKey } from "../../../Utils/nostrLogin";
import { downloadBlob } from "../../../Utils/downloadFile";
import AuthPageShell from "../../../Auth/AuthPageShell";
import SignupProgress, { SignupStepStatuses } from "../../../Auth/SignupProgress";

type Phase = "details" | "creating" | "failed" | "ready";

const authButtonSx = { borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 };
const authTitleSx = { fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 };
const fieldLabelSx = {
    display: "block", textTransform: "uppercase", letterSpacing: "0.1em",
    color: "text.secondary", fontWeight: 600, fontSize: "0.7rem", mb: 0.75,
};
const outlinedPillSx = { borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "0.75rem", flexShrink: 0 };

function StepHeader({ step }: { step: 1 | 2 }) {
    return (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, mb: 2 }}>
            <Typography sx={{ ...fieldLabelSx, mb: 0 }}>Step {step} of 2</Typography>
            <Box sx={{ flex: 1, display: "flex", gap: 0.75 }}>
                <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: "primary.main" }} />
                <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: step === 2 ? "primary.main" : "divider" }} />
            </Box>
        </Box>
    );
}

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
    const productName = useProductName();

    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const rawRedirect = searchParams.get("redirect");
    const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;
    const withRedirect = (path: string) => (redirect ? `${path}?redirect=${encodeURIComponent(redirect)}` : path);

    const [phase, setPhase] = useState<Phase>("details");
    const [statuses, setStatuses] = useState<SignupStepStatuses>({ save: "pending", profile: "pending" });
    const [showErrors, setShowErrors] = useState(false);
    const [profileNotPublished, setProfileNotPublished] = useState(false);
    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState(""); // "" for a pending nip-07 key — there is no private key to show
    const [showNsec, setShowNsec] = useState(false);
    const [showNpub, setShowNpub] = useState(false);
    const [savedKey, setSavedKey] = useState(false);

    // One key per visit: "Try again" re-sends this one, so a retry never registers a second account.
    const keysRef = useRef<{ npub: string; nsec: string } | null>(null);

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        showAlert("Copied to clipboard!", "success");
    };

    const downloadKey = () => {
        const productSlug = productName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "moreinlaw";
        const text = [
            `${productName} secret key`,
            "",
            `Keep this private. Anyone with this key can sign in as you. ${productName} can't reset or recover it.`,
            "",
            `Secret key: ${nsec}`,
            `Public ID: ${npub}`,
            "",
        ].join("\n");
        downloadBlob(new Blob([text], { type: "text/plain" }), `${productSlug}-secret-key.txt`);
    };

    const missingName = !formData.fullName.trim();
    const missingCountry = !formData.country.trim();
    const missingAddress = !formData.address.trim();

    const createAccount = async () => {
        setPhase("creating");
        setStatuses({ save: "active", profile: "pending" });

        if (!keysRef.current) {
            if (hasPendingKey) {
                keysRef.current = { npub: pendingKey.npub!, nsec: pendingKey.nsec ?? "" };
            } else {
                const privateKey = generateSecretKey();
                keysRef.current = {
                    npub: nip19.npubEncode(getPublicKey(privateKey)),
                    nsec: nip19.nsecEncode(privateKey),
                };
            }
            setNpub(keysRef.current.npub);
            setNsec(keysRef.current.nsec);
        }
        const { npub: newNpub, nsec: newNsec } = keysRef.current;

        try {
            // No live-check photo exists yet at this point (see file header) — profile
            // pic is left blank for now rather than substituted with something else;
            // it can be set properly later once a real photo exists.
            // The server creates an account only for a key that proves it holds it.
            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
                login: await signChallenge(await signerForKey(newNsec)),
            });

            setFormData("npub", newNpub);
            setStatuses({ save: "done", profile: "active" });

            // The verified-lawyer badge (kind 10777) is NO LONGER published here.
            // A badge attests that the platform has vouched for this account, so it
            // must only be issued once a Super Admin / Paralegal approves the
            // application — issuance now happens server-side from the approval
            // chokepoint. Publishing it at signup would broadcast an
            // MoreInLaw-attested lawyer claim for an unvetted account.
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
                setStatuses({ save: "done", profile: "done" });
            } catch (postSignupErr) {
                console.error("[AccountCreation] profile publishing failed:", postSignupErr);
                setStatuses({ save: "done", profile: "failed" });
                showAlert(
                    "Account created, but profile publishing failed. You can still continue — this can be retried later from your profile.",
                    "warning"
                );
                setProfileNotPublished(true);
            }

            if (hasPendingKey) {
                usePendingKeyState.getState().clearPendingKey();
            }

            // This is now the last step — nothing downstream needs the captured
            // form data anymore, so clear it (npub/nsec for display are already
            // held in this component's own local state).
            clearAffidavitData();
            clearIdData();
            setPhase("ready");
        } catch (err) {
            const message = extractApiError(err);
            console.error("[AccountCreation] signup failed:", err);
            showAlert(message, "danger");
            setStatuses((prev) => ({ ...prev, save: "failed" }));
            setPhase("failed");
        }
    };

    const submitDetails = () => {
        if (missingName || missingCountry || missingAddress) {
            setShowErrors(true);
            return;
        }
        void createAccount();
    };

    if (phase === "details") {
        return (
            <AuthPageShell maxWidth={480}>
                <StepHeader step={1} />
                <Typography sx={authTitleSx}>Create your lawyer account</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    We'll use these for your affidavit and verification.
                </Typography>

                <Stack spacing={2}>
                    <TextField
                        label="Full legal name"
                        size="small"
                        fullWidth
                        value={formData.fullName}
                        onChange={(e) => setFormData("fullName", e.target.value)}
                        error={showErrors && missingName}
                        helperText={showErrors && missingName ? "Enter your full legal name." : undefined}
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
                        renderInput={(params) => (
                            <TextField
                                {...params}
                                label="Country of practice"
                                size="small"
                                fullWidth
                                error={showErrors && missingCountry}
                                helperText={showErrors && missingCountry ? "Choose your country of practice." : undefined}
                            />
                        )}
                    />

                    <TextField
                        label="Office address"
                        size="small"
                        fullWidth
                        value={formData.address}
                        onChange={(e) => setFormData("address", e.target.value)}
                        error={showErrors && missingAddress}
                        helperText={showErrors && missingAddress ? "Enter your office address." : undefined}
                    />
                </Stack>

                <Box sx={{ display: "flex", gap: 1.5, mt: 3 }}>
                    <Button
                        variant="outlined"
                        color="inherit"
                        onClick={() => navigate(withRedirect("/signup"))}
                        sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontSize: "0.78rem", px: 3 }}
                    >
                        Back
                    </Button>
                    <Button variant="contained" fullWidth onClick={submitDetails} sx={authButtonSx}>
                        Create my account →
                    </Button>
                </Box>

                <Typography variant="body2" color="text.secondary" sx={{ mt: 2.5, textAlign: "center" }}>
                    Already have an account?{" "}
                    <Link to="/login" style={{ color: "inherit", fontWeight: 600 }}>Log in</Link>
                </Typography>
            </AuthPageShell>
        );
    }

    // A failure here is always the server save, so no account exists yet and there is no key to keep.
    if (phase === "creating" || phase === "failed") {
        return (
            <AuthPageShell maxWidth={480}>
                <StepHeader step={2} />
                <Box role="status" aria-live="polite">
                    <Typography sx={authTitleSx}>Creating your account</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                        {phase === "failed"
                            ? "Check your connection and try again. Trying again won't make a second account."
                            : "This takes a few seconds. Keep this page open."}
                    </Typography>
                    <SignupProgress usingSignInKey={hasPendingKey} statuses={statuses} onRetry={() => void createAccount()} />
                </Box>
            </AuthPageShell>
        );
    }

    const canContinue = savedKey || !nsec;

    return (
        <AuthPageShell maxWidth={480}>
            <StepHeader step={2} />

            <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "success.main", mb: 1.5 }}>
                <CheckCircleOutlinedIcon fontSize="small" />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Your account is ready.</Typography>
            </Box>

            {profileNotPublished && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                    Your account is ready, but your profile couldn't be published yet. You can retry from your profile.
                </Alert>
            )}

            {nsec ? (
                <>
                    <Typography sx={authTitleSx}>Save your secret key</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                        This key is your password. Only you have it, so {productName} can't reset or recover it.
                    </Typography>

                    <Typography component="label" htmlFor="lawyer-signup-secret-key" sx={fieldLabelSx}>Secret key · Keep private</Typography>
                    <TextField
                        id="lawyer-signup-secret-key"
                        type={showNsec ? "text" : "password"}
                        value={nsec}
                        fullWidth
                        sx={{ mb: 1.5 }}
                        slotProps={{
                            input: {
                                readOnly: true,
                                endAdornment: (
                                    <InputAdornment position="end">
                                        <IconButton
                                            onClick={() => setShowNsec((prev) => !prev)}
                                            edge="end"
                                            size="small"
                                            aria-label={showNsec ? "Hide secret key" : "Show secret key"}
                                        >
                                            {showNsec ? <VisibilityOffIcon fontSize="small" /> : <VisibilityIcon fontSize="small" />}
                                        </IconButton>
                                    </InputAdornment>
                                ),
                            },
                        }}
                    />
                    <Box sx={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 1.25, mb: 1 }}>
                        <Button variant="outlined" color="inherit" startIcon={<ContentCopyIcon fontSize="small" />} onClick={() => copyToClipboard(nsec)} sx={outlinedPillSx}>
                            Copy
                        </Button>
                        <Button variant="outlined" color="inherit" startIcon={<DownloadIcon fontSize="small" />} onClick={downloadKey} sx={outlinedPillSx}>
                            Download
                        </Button>
                    </Box>
                </>
            ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                    Your private key stays in your Nostr extension — it was never shared with this page.
                </Typography>
            )}

            <Button
                size="small"
                color="inherit"
                aria-expanded={showNpub}
                onClick={() => setShowNpub((prev) => !prev)}
                endIcon={<ExpandMoreIcon sx={{ transform: showNpub ? "rotate(180deg)" : "none" }} />}
                sx={{ textTransform: "none", color: "text.secondary", px: 0, mb: 1 }}
            >
                {showNpub ? "Hide my public ID" : "Show my public ID"}
            </Button>
            <Collapse in={showNpub}>
                <Typography component="label" htmlFor="lawyer-signup-public-id" sx={fieldLabelSx}>Public ID</Typography>
                <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
                    <TextField id="lawyer-signup-public-id" value={npub} slotProps={{ input: { readOnly: true } }} fullWidth size="small" />
                    <Button variant="outlined" color="inherit" onClick={() => copyToClipboard(npub)} sx={outlinedPillSx}>
                        Copy
                    </Button>
                </Box>
            </Collapse>

            {nsec && (
                <FormControlLabel
                    control={<Checkbox checked={savedKey} onChange={(event) => setSavedKey(event.target.checked)} />}
                    label="I've saved my secret key somewhere safe."
                    sx={{ display: "flex", mx: 0, mb: 2, pr: 1.5, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "action.hover" }}
                />
            )}

            <Box sx={{ display: "flex", gap: 1.25, alignItems: "flex-start", borderTop: 1, borderColor: "divider", pt: 1.5, mb: 2 }}>
                <BadgeOutlinedIcon fontSize="small" sx={{ color: "text.secondary", mt: "2px" }} />
                <Typography variant="body2">
                    <b>Next: verify your identity.</b> After you log in, we'll ask for your lawyer ID and affidavit.
                    You won't appear to clients until a reviewer approves you.
                </Typography>
            </Box>

            <Button
                variant="contained"
                fullWidth
                disabled={!canContinue}
                onClick={() => navigate(withRedirect("/login"))}
                sx={{ mt: 1, ...authButtonSx }}
            >
                Continue to log in →
            </Button>
        </AuthPageShell>
    );
};

export default AccountCreation;
