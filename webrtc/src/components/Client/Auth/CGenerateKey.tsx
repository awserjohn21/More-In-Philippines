import { useState } from "react";
import {
    Container, Row, Col, Form, Button, InputGroup, FormControl
} from "react-bootstrap";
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
        <Container fluid className="d-flex align-items-center justify-content-center vh-100">
            <Row>
                <Col className="border border-dark rounded p-4">
                <Form onSubmit={handleSignup} className="d-flex flex-column align-items-center">
                    <h1>{hasPendingKey ? "Register Your Key" : "Signup (Nostr)"}</h1>
                    {!npub && (
                        <Button type="submit" className="mb-3">
                            {hasPendingKey ? "Register" : "Generate Keys"}
                        </Button>
                    )}
                </Form>


                    {npub && (
                        <div className="mt-3">
                            <Form.Group className="mb-3">
                                <Form.Label><strong>Your npub:</strong></Form.Label>
                                <InputGroup>
                                    <FormControl value={npub} readOnly />
                                    <Button variant="outline-secondary" onClick={() => copyToClipboard(npub)}>Copy</Button>
                                </InputGroup>
                            </Form.Group>

                            {nsec ? (
                                <Form.Group className="mb-3">
                                    <Form.Label><strong>Your nsec:</strong></Form.Label>
                                    <InputGroup>
                                        <FormControl
                                            type={showNsec ? "text" : "password"}
                                            value={nsec}
                                            readOnly
                                        />
                                        <Button variant="outline-secondary" onClick={() => setShowNsec(!showNsec)}>
                                            {showNsec ? "Hide" : "Show"}
                                        </Button>
                                        <Button variant="outline-secondary" onClick={() => copyToClipboard(nsec)}>Copy</Button>
                                    </InputGroup>
                                    <Form.Text className="text-danger">
                                        ⚠️ Save your nsec somewhere safe! It’s your private key and cannot be recovered if lost.
                                    </Form.Text>
                                </Form.Group>
                            ) : (
                                <Form.Text className="d-block mb-3">
                                    Your private key stays in your Nostr extension — it was never shared with this page.
                                </Form.Text>
                            )}

                            {signupComplete && (
                                <div className="text-success mb-3">
                                    ✅ Signup successful. You can now proceed to login.
                                </div>
                            )}

                            {signupComplete && (
                                <Button variant="primary" onClick={() => navigate(redirect ? `/login?redirect=${encodeURIComponent(redirect)}` : "/login")}>
                                    Go to Login
                                </Button>
                            )}
                        </div>
                    )}

                    <div className="mt-3">
                        <Link to="/login">Already have keys? Login</Link>
                    </div>
                </Col>
            </Row>
        </Container>
    );
}

export default CGenerateKey;
