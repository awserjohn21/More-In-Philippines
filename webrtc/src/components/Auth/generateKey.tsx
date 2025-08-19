import { useState } from "react";
import { Container, Row, Col, Form } from "react-bootstrap";
import { Link, useNavigate } from "react-router-dom";
import axios from "axios";
import { generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { useRegisterState } from '../States/AuthStates';

function Step4() {
      const {formData: registerData, clearFormData} = useRegisterState((state) => state);

    const [npub, setNpub] = useState("");
    const [nsec, setNsec] = useState("");
    const navigate = useNavigate();


    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();

        // 1. Generate keypair
        const privateKey = generateSecretKey();
        const publicKey = getPublicKey(privateKey);

        const newNsec = nip19.nsecEncode(privateKey);
        const newNpub = nip19.npubEncode(publicKey);

        setNpub(newNpub);
        setNsec(newNsec);

        console.log("New Npub:", newNpub);
        console.log("New Nsec:", newNsec);
        // 2. Send npub to backend for registration (never send nsec!)
        try {

            const userinfo = await axios.post('http://localhost:6969/api/signup', {
                name: registerData.name,
                credentials: {
                    email: registerData.email,
                    password: registerData.password,
                    npub: newNpub
                }
                
            })

            console.log(userinfo.data);
            clearFormData();
            alert("Signup successful! Please save your nsec safely.");
            navigate("/login");
        } catch (err) {
            console.error(err);
            alert("Signup failed");
        }
    };

    return (
        <Container fluid className="d-flex align-items-center justify-content-center vh-100">
            <Row>
                <Col className="border border-dark rounded p-4">
                    <Form onSubmit={handleSignup} className="d-flex flex-column align-items-center">
                        <h1>Signup (Nostr)</h1>
                        <button type="submit">Generate Keys</button>
                    </Form>

                    {npub && nsec && (
                        <div className="mt-3">
                            <p><strong>Your npub:</strong> {npub}</p>
                            <p><strong>Your nsec:</strong> {nsec}</p>
                            <p className="text-danger">⚠️ Save your nsec somewhere safe! It’s your private key and cannot be recovered if lost.</p>
                        </div>
                    )}

                    <Link to="/login">Already have keys? Login</Link>
                </Col>
            </Row>
        </Container>
    );
}

export default Step4;
