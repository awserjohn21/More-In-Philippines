import { useState } from "react";
import {
    Container, Row, Col, Form, Button, InputGroup, FormControl
} from "react-bootstrap";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { sha256 } from "@noble/hashes/sha256";

import { API_URL } from "../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState, useProfileState } from '../../States/AuthStates';
import { publishMetadata } from "../../Utils/NostrUtilsMan";

function CGenerateKey() {
    const { formData: registerData, clearFormData } = useRegisterState((state) => state);
    const { formData: profileData, setFormData } = useProfileState((state) => state);

    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [signupComplete, setSignupComplete] = useState(false);

    const navigate = useNavigate();

    const blossomUrl = "https://blossom.nostr.build/upload";

    const uploadBlossom = async (file: File) =>{
        if (!window.nostr) {
            alert("nos2x extension (NIP-07) not detected.");
            return;
        }

        if (!file) {
            alert("Please select a file first.");
            return;
        }

        try {
            const fileBytes = new Uint8Array(await file.arrayBuffer());

            const sha = sha256(fileBytes);
            const shaHex = Array.from(sha).map((b) => b.toString(16).padStart(2, "0")).join("");

            const pubkey = await window.nostr.getPublicKey();

            const created_at = Math.floor(Date.now() / 1000);
            const expiration = created_at + 3600;

            const unsignedEvent = {
                kind: 24242,
                pubkey,
                created_at,
                content: `Upload ${file.name}`,
                tags: [
                    ["t", "upload"],
                    ["x", shaHex],
                    ["expiration", expiration.toString()],
                ],
            };

            const signedEvent = await window.nostr.signEvent(unsignedEvent);
            const authHeader = btoa(JSON.stringify(signedEvent));

            const response = await axios.put(blossomUrl, file, {
                headers: {
                    "Content-Type": file.type || "application/octet-stream",
                    Authorization: `Nostr ${authHeader}`,
                },
                maxBodyLength: Infinity,
            }); 
            console.log(response);

            return response
        } catch (error) {
            console.error(error);
        }
    }

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();

        const defaultProfilePic = "https://www.pngall.com/wp-content/uploads/5/Profile-Male-PNG.png";
        
        let fileUrl = defaultProfilePic;
    

        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);

        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);

        setNpub(newNpub);
        setNsec(newNsec);

        console.log("registerData", registerData);
        // const imageupload = await axios.post(`${API_URL}/api/upload`, {
        //     file_type:  profileData.profilePic?.type
        // });
        // const uploadUrl = imageupload.data.upload_url
        // const fileUrl = imageupload.data.file_url

        if (profileData.profilePic) {
            const imageupload = await uploadBlossom(profileData.profilePic);
    
            if (imageupload?.data?.file_url) {
                fileUrl = imageupload.data.file_url;
            }
        }
        // await axios.put(uploadUrl, profileData.profilePic, {
        //     headers: {
        //         "Content-Type": profileData.profilePic?.type,
        //     }
        // })

        console.log("✅ Uploaded successfully! Public URL:", fileUrl);

        try {
            const userinfo = await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: false
            });

            console.log(userinfo.data);
            await publishMetadata(newNsec, registerData.name, fileUrl);
            clearFormData();
            setSignupComplete(true);
        } catch (err) {
            console.error(err);
            // Optionally, you can show some UI message here
        }
    };

    const copyToClipboard = (text: string) => {
        navigator.clipboard.writeText(text);
        alert("Copied to clipboard!"); // Let me know if you'd like to remove this too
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
                                <Button variant="primary" onClick={() => navigate("/login")}>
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
