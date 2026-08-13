import { useState } from "react";
import { Box, Button, IconButton, InputAdornment, TextField, Typography } from "@mui/material";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";

import AuthPageShell from "../../Auth/AuthPageShell";

import { API_URL } from "../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState, useProfileState, usePendingKeyState } from '../../States/AuthStates';
import { publishMetadata, uploadBlossom } from "../../Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../Utils/NostrUtilsExt";
import { useNostrState } from "../../States/NostrStates";
import { showAlert } from "../../Utils/AlertContext";

function CGenerateKey() {
    const { formData: registerData, clearFormData } = useRegisterState((state) => state);
    const { formData: profileData } = useProfileState((state) => state);
    const { serverType } = useNostrState();
    // A key handed off from the unified login page after a USER_NOT_FOUND — register *this*
    // key instead of minting a new one out from under the user. `nsec` is absent for an
    // extension-sourced key; `npub` alone is enough to register, just not to sign the
    // profile-metadata publish below.
    const pendingKey = usePendingKeyState((state) => state);
    const hasPendingKey = pendingKey.npub !== null;

    const [searchParams] = useSearchParams();
    const rawRedirect = searchParams.get("redirect");
    const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;

    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [signupComplete, setSignupComplete] = useState(false);

    const navigate = useNavigate();

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();
    
        const defaultProfilePic = "https://www.pngall.com/wp-content/uploads/5/Profile-Male-PNG.png";
        const defaultBannerPic = "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTK1t1LCBqSBTxyrVY0xy_7fXXi9Sn1GdaSJQ&s";
    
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

        setNpub(newNpub);
        setNsec(newNsec);
    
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

                console.log("✅ Uploaded successfully! Public URL:", fileUrl);
            } else {
                console.log("ℹ️ No profile pic uploaded — using default.");
            }
    
            // Save user in DB
            const userinfo = await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: false,
            });
    
            console.log(userinfo.data);
    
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
                });
            } else {
                await publishMetadataExtension({
                    displayName: registerData.name,
                    profilePicture: fileUrl,
                    banner: defaultBannerPic,
                });
            }

            if (hasPendingKey) {
                usePendingKeyState.getState().clearPendingKey();
            }
            clearFormData();
            setSignupComplete(true);

        } catch (err) {
            console.error("Signup error:", err);
        }
    };    

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        showAlert("Copied to clipboard!", "success");
    };

    const fieldLabelSx = {
        display: "block", textTransform: "uppercase", letterSpacing: "0.1em",
        color: "text.secondary", fontWeight: 600, fontSize: "0.7rem", mb: 0.75,
    };

    if (!npub) {
        // Pre-generation: no reference mockup covers this step, so it's styled to match
        // the rest of the wizard shell rather than left as a bare unstyled button.
        return (
            <AuthPageShell maxWidth={480}>
                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 }}>
                    {hasPendingKey ? "Register your key" : "Nostr keys"}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
                    {hasPendingKey
                        ? "This registers the key you signed in with — nothing new is generated."
                        : "We'll generate an NPub/NSec keypair for your account."}
                </Typography>
                <Box component="form" onSubmit={handleSignup}>
                    <Button
                        type="submit"
                        variant="contained"
                        fullWidth
                        sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 }}
                    >
                        {hasPendingKey ? "Register →" : "Generate keys →"}
                    </Button>
                </Box>
                <Box sx={{ mt: 2.5, textAlign: "center" }}>
                    <Link to="/login" style={{ color: "inherit", textDecoration: "none" }}>
                        <Typography variant="body2" color="text.secondary">Already have keys? Log in</Typography>
                    </Link>
                </Box>
            </AuthPageShell>
        );
    }

    return (
        <AuthPageShell maxWidth={480}>
            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "2rem", color: "text.primary", mb: 0.5 }}>
                Nostr keys
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                Please copy and keep your NPub and NSec keys — your NSec is your log-in credential.
            </Typography>

            <Typography sx={fieldLabelSx}>Npub key</Typography>
            <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
                <TextField value={npub} slotProps={{ input: { readOnly: true } }} fullWidth />
                <Button
                    variant="outlined" color="inherit"
                    onClick={() => copyToClipboard(npub)}
                    sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "0.75rem", flexShrink: 0 }}
                >
                    Copy
                </Button>
            </Box>

            {nsec ? (
                <>
                    <Typography sx={fieldLabelSx}>Nsec key · Keep private</Typography>
                    <Box sx={{ display: "flex", gap: 1, mb: 2 }}>
                        <TextField
                            type={showNsec ? "text" : "password"}
                            value={nsec}
                            fullWidth
                            slotProps={{
                                input: {
                                    readOnly: true,
                                    endAdornment: (
                                        <InputAdornment position="end">
                                            <IconButton
                                                onClick={() => setShowNsec((prev) => !prev)}
                                                edge="end"
                                                size="small"
                                                aria-label={showNsec ? "Hide nsec key" : "Show nsec key"}
                                            >
                                                {showNsec ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                                            </IconButton>
                                        </InputAdornment>
                                    ),
                                },
                            }}
                        />
                        <Button
                            variant="outlined" color="inherit"
                            onClick={() => copyToClipboard(nsec)}
                            sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.06em", fontSize: "0.75rem", flexShrink: 0 }}
                        >
                            Copy
                        </Button>
                    </Box>
                    <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1, border: "1px solid", borderColor: "warning.main", bgcolor: "warning.light", borderRadius: 2, p: 1.5, mb: 2.5 }}>
                        <WarningAmberIcon color="warning" fontSize="small" sx={{ mt: "1px" }} />
                        <Typography variant="body2" color="text.secondary">
                            We can't recover a lost NSec. Store it somewhere safe before continuing.
                        </Typography>
                    </Box>
                </>
            ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
                    Your private key stays in your Nostr extension — it was never shared with this page.
                </Typography>
            )}

            <Box sx={{ display: "flex", gap: 1.5 }}>
                <Button
                    variant="outlined"
                    color="inherit"
                    onClick={() => navigate("/signup")}
                    sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontSize: "0.78rem", px: 3 }}
                >
                    Back
                </Button>
                {signupComplete && (
                    <Button
                        variant="contained"
                        fullWidth
                        onClick={() => navigate(redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : "/login")}
                        sx={{ borderRadius: 5, textTransform: "uppercase", letterSpacing: "0.08em", fontWeight: 700 }}
                    >
                        To log in →
                    </Button>
                )}
            </Box>

            <Box sx={{ mt: 2.5, textAlign: "center" }}>
                <Link to="/login" style={{ color: "inherit", textDecoration: "none" }}>
                    <Typography variant="body2" color="text.secondary">Already have keys? Log in</Typography>
                </Link>
            </Box>
        </AuthPageShell>
    );
}

export default CGenerateKey;
