import { useState } from "react";
import {
    Container, Row, Col, Form, Button, InputGroup, FormControl
} from "react-bootstrap";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import axios from "axios";

import { API_URL } from "../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState, useProfileState } from '../../States/AuthStates';
import { publishMetadata } from "../../Utils/NostrUtilsMan";
import { uploadBlossom } from "../../Utils/NostrUtilsMan";
import { useNostrState } from "../../States/NostrStates";
import { showAlert } from "../../Utils/AlertContext";

function CGenerateKey() {
    const { formData: registerData, clearFormData } = useRegisterState((state) => state);
    const { formData: profileData } = useProfileState((state) => state);
    const { serverType } = useNostrState();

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
    
        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);
    
        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);
    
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
                    // so sign the upload auth event with it directly.
                    fileUrl = await uploadBlossom(profileData.profilePic, newNsec);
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
    
            // Publish metadata to Nostr with the correct profile pic URL
            await publishMetadata(newNsec, {
                displayName: registerData.name,
                profilePicture: fileUrl,
                banner: defaultBannerPic,
            });
    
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
                    <h1>Signup (Nostr)</h1>
                    {!npub && !nsec && (
                        <Button type="submit" className="mb-3">Generate Keys</Button>
                    )}
                </Form>


                    {npub && nsec && (
                        <div className="mt-3">
                            <Form.Group className="mb-3">
                                <Form.Label><strong>Your npub:</strong></Form.Label>
                                <InputGroup>
                                    <FormControl value={npub} readOnly />
                                    <Button variant="outline-secondary" onClick={() => copyToClipboard(npub)}>Copy</Button>
                                </InputGroup>
                            </Form.Group>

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
