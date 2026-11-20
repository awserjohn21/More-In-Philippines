import { useEffect, useRef, useState } from "react";
import { Box, Button, Checkbox, Collapse, FormControlLabel, IconButton, InputAdornment, TextField, Typography } from "@mui/material";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DownloadIcon from "@mui/icons-material/Download";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";

import AuthPageShell from "../../Auth/AuthPageShell";
import SignupProgress, { SignupStepStatuses } from "../../Auth/SignupProgress";

import { API_URL } from "../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState, useProfileState, usePendingKeyState } from '../../States/AuthStates';
import { useProductName } from "../../States/BrandingState";
import { publishMetadata, uploadBlossom } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { useNostrState } from "../../States/NostrStates";
import { showAlert } from "../../Utils/AlertContext";
import { extractApiError } from "../../Utils/apiClient";
import { signChallenge, signerForKey } from "../../Utils/nostrLogin";
import { downloadBlob } from "../../Utils/downloadFile";
import { usePageTitle } from "../../Chat/unreadTitle";

type Phase = "creating" | "failed" | "ready";

function CGenerateKey() {
    usePageTitle("Save your secret key");
    const { formData: registerData, clearFormData } = useRegisterState((state) => state);
    const { formData: profileData } = useProfileState((state) => state);
    const { serverType } = useNostrState();
    // A key handed off from the unified login page after a USER_NOT_FOUND — register *this*
    // key instead of minting a new one out from under the user. `nsec` is absent for an
    // extension-sourced key; `npub` alone is enough to register, just not to sign the
    // profile-metadata publish below.
    const pendingKey = usePendingKeyState((state) => state);
    const hasPendingKey = pendingKey.npub !== null;
    const productName = useProductName();

    const [searchParams] = useSearchParams();
    const rawRedirect = searchParams.get("redirect");
    const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;

    // Read once: a successful signup clears the form, which must not then bounce the user to /signup.
    const [cameFromForm] = useState(() => registerData.name.trim() !== "");
    // Read once too: a successful signup clears the pending key.
    const [usingSignInKey] = useState(hasPendingKey);
    const [phase, setPhase] = useState<Phase>("creating");
    const [statuses, setStatuses] = useState<SignupStepStatuses>({ save: "active", profile: "pending" });
    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState(""); // "" for a pending nip-07 key — there is no private key to show
    const [showNsec, setShowNsec] = useState(false);
    const [showNpub, setShowNpub] = useState(false);
    const [savedKey, setSavedKey] = useState(false);

    // One key per visit: "Try again" re-sends this one, so a retry can never mint a second account.
    const keysRef = useRef<{ npub: string; nsec: string } | null>(null);
    const startedRef = useRef(false);

    const navigate = useNavigate();

    const createAccount = async () => {
        setPhase("creating");
        setStatuses({ save: "active", profile: "pending" });
        let step: keyof SignupStepStatuses = "save";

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

        const defaultProfilePic = "https://www.pngall.com/wp-content/uploads/5/Profile-Male-PNG.png";
        const defaultBannerPic = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTK1t1LCBqSBTxyrVY0xy_7fXXi9Sn1GdaSJQ&s";

        let fileUrl = defaultProfilePic; // fallback

        try {
            // ⬇️ Only upload image if user actually selected one
            if (profileData.profilePic) {
                if (serverType === "s3") {
                    const imageupload = await axios.post(`${API_URL}/api/upload`, {
                        file_type: profileData.profilePic.type
                    });

                    const uploadUrl = imageupload.data.upload_url;
                    fileUrl = imageupload.data.file_url;

                    await axios.put(uploadUrl, profileData.profilePic, {
                        headers: {
                            "Content-Type": profileData.profilePic.type,
                        }
                    });
                } else {
                    // Blossom (default): the fresh nsec isn't persisted as accountInfo yet,
                    // so sign the upload auth event with it directly. Not available for a
                    // pending nip-07 key (no nsec here) — falls back to the default pic.
                    if (newNsec) {
                        fileUrl = await uploadBlossom(profileData.profilePic, newNsec);
                    }
                }
            }

            // Save user in DB
            await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: false,
                login: await signChallenge(await signerForKey(newNsec)),
            });
            setStatuses({ save: "done", profile: "active" });
            step = "profile";

            // Publish metadata to Nostr with the correct profile pic URL. A pending nip-07
            // key has no private key here to sign with directly — sign through the same
            // extension the user logged in with instead (window.nostr.signEvent), same as
            // every other extension-signed publish in the app (Account.tsx, relay/server
            // lists).
            if (newNsec) {
                await publishMetadata(newNsec, {
                    displayName: registerData.name,
                    profilePicture: fileUrl,
                    banner: defaultBannerPic,
                    country: registerData.country || undefined,
                });
            } else {
                await publishMetadataExtension({
                    displayName: registerData.name,
                    profilePicture: fileUrl,
                    banner: defaultBannerPic,
                    country: registerData.country || undefined,
                });
            }
            setStatuses({ save: "done", profile: "done" });

            if (hasPendingKey) {
                usePendingKeyState.getState().clearPendingKey();
            }
            clearFormData();
            setPhase("ready");

        } catch (err) {
            console.error("Signup error:", err);
            showAlert(extractApiError(err), "danger");
            setStatuses((prev) => ({ ...prev, [step]: "failed" }));
            setPhase("failed");
        }
    };

    useEffect(() => {
        // StrictMode runs mount effects twice in development, and a second run would create a
        // second account with a second key.
        if (!cameFromForm || startedRef.current) return;
        startedRef.current = true;
        void createAccount();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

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

    const fieldLabelSx = {
        display: "block", textTransform: "uppercase", letterSpacing: "0.1em",
        color: "text.secondary", fontWeight: 600, fontSize: "0.7rem", mb: 0.75,
    };
    const titleSx = { fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 };
    const outlinedPillSx = { borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "0.75rem", flexShrink: 0 };

    if (!cameFromForm) {
        return <Navigate to={redirect ? `/signup?redirect=${encodeURIComponent(redirect)}` : "/signup"} replace />;
    }

    const stepHeader = (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, mb: 2 }}>
            <Typography sx={{ ...fieldLabelSx, mb: 0 }}>Step 2 of 2</Typography>
            <Box sx={{ flex: 1, display: "flex", gap: 0.75 }}>
                <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: "primary.main" }} />
                <Box sx={{ flex: 1, height: 4, borderRadius: 2, bgcolor: "primary.main" }} />
            </Box>
        </Box>
    );

    const keyFields = nsec ? (
        <>
            <Typography sx={titleSx}>Save your secret key</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                This key is your password. Only you have it, so {productName} can't reset or recover it.
            </Typography>

            <Typography component="label" htmlFor="signup-secret-key" sx={fieldLabelSx}>Secret key · Keep private</Typography>
            <TextField
                id="signup-secret-key"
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
                                    {showNsec ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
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
    ) : null;

    if (phase !== "ready") {
        return (
            <AuthPageShell maxWidth={480}>
                {stepHeader}
                <Box role="status" aria-live="polite">
                    <Typography sx={titleSx}>Creating your account</Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                        {phase === "failed"
                            ? "Check your connection and try again. Trying again won't make a second account."
                            : "This takes a few seconds. Keep this page open."}
                    </Typography>
                    <SignupProgress usingSignInKey={usingSignInKey} statuses={statuses} onRetry={() => void createAccount()} />
                </Box>
                {/* Only once the account exists is its key worth saving; before that a retry is all there is. */}
                {phase === "failed" && statuses.save === "done" && keyFields && <Box sx={{ mt: 3 }}>{keyFields}</Box>}
            </AuthPageShell>
        );
    }

    const canContinue = savedKey || !nsec;

    return (
        <AuthPageShell maxWidth={480}>
            {stepHeader}

            <Box sx={{ display: "flex", alignItems: "center", gap: 1, color: "success.main", mb: 1.5 }}>
                <CheckCircleOutlinedIcon fontSize="small" />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Your account is ready.</Typography>
            </Box>

            {keyFields ?? (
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
                <Typography component="label" htmlFor="signup-public-id" sx={fieldLabelSx}>Public ID</Typography>
                <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
                    <TextField id="signup-public-id" value={npub} slotProps={{ input: { readOnly: true } }} fullWidth size="small" />
                    <Button variant="outlined" color="inherit" onClick={() => copyToClipboard(npub)} sx={outlinedPillSx}>
                        Copy
                    </Button>
                </Box>
            </Collapse>

            {nsec && (
                <FormControlLabel
                    control={<Checkbox checked={savedKey} onChange={(event) => setSavedKey(event.target.checked)} />}
                    label="I've saved my secret key somewhere safe."
                    sx={{ display: "flex", mx: 0, mb: 2.5, pr: 1.5, border: 1, borderColor: "divider", borderRadius: 2, bgcolor: "action.hover" }}
                />
            )}

            <Button
                variant="contained"
                fullWidth
                disabled={!canContinue}
                onClick={() => navigate(redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : "/login")}
                sx={{ mt: 1, borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 }}
            >
                Continue to log in →
            </Button>
        </AuthPageShell>
    );
}

export default CGenerateKey;
