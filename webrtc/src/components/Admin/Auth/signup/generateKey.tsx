import { useState } from "react";
import {
    Container, Row, Col, Form, Button, InputGroup, FormControl
} from "react-bootstrap";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { API_URL } from "../../../../config/api";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState, useProfileState, useAffidavitState } from '../../../States/AuthStates';
import { publishBadge, publishMetadata } from "../../../Utils/NostrUtilsMan";
import { showAlert } from "../../../Utils/AlertContext";
import { extractApiError } from "../../../Utils/apiClient";

function step4() {
    const { formData: registerData, clearFormData } = useRegisterState((state) => state);
    const { formData: profileData, clearFormData: clearProfileData } = useProfileState((state) => state);
    const { formData: affidavitData } = useAffidavitState((state) => state);

    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const [showNsec, setShowNsec] = useState(false);
    const [signupComplete, setSignupComplete] = useState(false);

    const navigate = useNavigate();

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();

        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);

        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);

        const pubkeyHex = getPublicKey(privateKey);

        setNpub(newNpub);
        setNsec(newNsec);

        try {
            const userinfo = await axios.post(`${API_URL}/api/signup`, {
                npub: newNpub,
                is_lawyer: true,
                submission_id: affidavitData.submissionId ?? undefined,
            });

            console.log(userinfo.data)
            clearFormData();
            clearProfileData();
            setSignupComplete(true);

            try {
                let uploadedFileUrl = "";

                if (profileData.profilePic) {
                    const imageupload = await axios.post(`${API_URL}/api/upload`, {
                        file_type: profileData.profilePic.type,
                    });
                    const uploadUrl = imageupload.data.upload_url;
                    uploadedFileUrl = imageupload.data.file_url;

                    console.log("imageupload_data", imageupload.data);
                    console.log("imageupload_url", imageupload.data.upload_url);
                    console.log("imageupload_file", imageupload.data.file_url);

                    await axios.put(uploadUrl, profileData.profilePic, {
                        headers: {
                            "Content-Type": profileData.profilePic.type,
                        }
                    });

                    console.log("✅ Uploaded successfully! Public URL:", uploadedFileUrl);
                }

                const badge = await axios.post(`${API_URL}/api/badge`, {
                    content: "",
                    kind: 10777,
                    created_at: Math.floor(Date.now() / 1000),
                    pubkey: pubkeyHex,
                    tags: [],
                });

                console.log(badge.data);
                await publishMetadata(newNsec, registerData.name, uploadedFileUrl);
                await publishBadge(newNsec, badge.data);
            } catch (postSignupErr) {
                console.error("[GenerateKey] post-signup publishing failed:", postSignupErr);
                showAlert(
                    "Lawyer account created, but badge/profile publishing failed. You can still log in with your generated nsec.",
                    "warning"
                );
            }

        } catch (err) {
            const message = extractApiError(err);
            console.error("[GenerateKey] signup failed:", err);
            showAlert(message, "danger");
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
                        <Button type="submit" className="mb-3">Generate Keys</Button>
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
                                <div className="alert alert-warning mt-3 mb-0">
                                    <strong>Account pending Super Admin approval</strong>
                                    <p className="mb-2 mt-1" style={{ fontSize: "0.9rem" }}>
                                        Your lawyer account is under review. You will receive a Nostr DM at your npub once approved.
                                    </p>
                                    <div className="input-group input-group-sm mb-2">
                                        <input
                                            type="text"
                                            className="form-control"
                                            value={npub}
                                            readOnly
                                        />
                                        <Button
                                            variant="outline-secondary"
                                            size="sm"
                                            onClick={() => copyToClipboard(npub)}
                                        >
                                            Copy npub
                                        </Button>
                                    </div>
                                    <Link to="/admin" className="btn btn-outline-secondary btn-sm">
                                        Back to Login
                                    </Link>
                                </div>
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

export default step4;

