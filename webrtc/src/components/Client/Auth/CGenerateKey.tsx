import { useState } from "react";
import { Box, Button, TextField, Typography } from "@mui/material";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";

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

    return (
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}>
            <Box sx={{ border: "1px solid", borderColor: "text.primary", borderRadius: 1, p: 4 }}>
                <Box
                    component="form"
                    onSubmit={handleSignup}
                    sx={{ display: "flex", flexDirection: "column", alignItems: "center" }}
                >
                    <h1>{hasPendingKey ? "Register Your Key" : "Signup (Nostr)"}</h1>
                    {!npub && (
                        <Button type="submit" variant="contained" sx={{ mb: 3 }}>
                            {hasPendingKey ? "Register" : "Generate Keys"}
                        </Button>
                    )}
                </Box>

                {npub && (
                    <Box sx={{ mt: 3 }}>
                        <Box sx={{ mb: 3 }}>
                            <Typography component="label" sx={{ fontWeight: 700, display: "block", mb: 0.5 }}>
                                Your npub:
                            </Typography>
                            <Box sx={{ display: "flex" }}>
                                <TextField value={npub} slotProps={{ input: { readOnly: true } }} size="small" fullWidth />
                                <Button variant="outlined" color="inherit" onClick={() => copyToClipboard(npub)}>Copy</Button>
                            </Box>
                        </Box>

                        {nsec ? (
                            <Box sx={{ mb: 3 }}>
                                <Typography component="label" sx={{ fontWeight: 700, display: "block", mb: 0.5 }}>
                                    Your nsec:
                                </Typography>
                                <Box sx={{ display: "flex" }}>
                                    <TextField
                                        type={showNsec ? "text" : "password"}
                                        value={nsec}
                                        slotProps={{ input: { readOnly: true } }}
                                        size="small"
                                        fullWidth
                                    />
                                    <Button variant="outlined" color="inherit" onClick={() => setShowNsec(!showNsec)}>
                                        {showNsec ? "Hide" : "Show"}
                                    </Button>
                                    <Button variant="outlined" color="inherit" onClick={() => copyToClipboard(nsec)}>Copy</Button>
                                </Box>
                                <Typography variant="caption" color="error" sx={{ display: "block", mt: 0.5 }}>
                                    ⚠️ Save your nsec somewhere safe! It’s your private key and cannot be recovered if lost.
                                </Typography>
                            </Box>
                        ) : (
                            <Typography variant="caption" sx={{ display: "block", mb: 3 }}>
                                Your private key stays in your Nostr extension — it was never shared with this page.
                            </Typography>
                        )}

                        {signupComplete && (
                            <Typography color="success.main" sx={{ mb: 3 }}>
                                ✅ Signup successful. You can now proceed to login.
                            </Typography>
                        )}

                        {signupComplete && (
                            <Button variant="contained" onClick={() => navigate(redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : "/login")}>
                                Go to Login
                            </Button>
                        )}
                    </Box>
                )}

                <Box sx={{ mt: 3 }}>
                    <Link to="/login">Already have keys? Login</Link>
                </Box>
            </Box>
        </Box>
    );
}

export default CGenerateKey;
