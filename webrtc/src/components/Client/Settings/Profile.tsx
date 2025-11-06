import { useEffect, useState } from "react";
import { Container, Accordion, Button, Form, InputGroup } from "react-bootstrap";
import { FaUserCog, FaPlug, FaKey, FaBolt, FaCheck, FaRegClipboard } from "react-icons/fa";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { API_URL } from "../../../config/api";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtils";

function Profile() {
    const navigate = useNavigate();
    const [npub, setNpub] = useState("");
    const [name, setName] = useState("");
    const [isCopied, setIsCopied] = useState(false);


    useEffect(() => {
        const fetchUser = async () => {
            try {
                const db_result = await axios.get(`${API_URL}/db_api/user`, {
                    withCredentials: true
                });
                console.log("db_user", db_result.data);

                const npub = db_result.data.user.npub;
                setNpub(npub);
                const pubkey = convertToHex(npub);
                const metadata = await fetchMetadata(pubkey as string);
                const md = metadata as any;
                console.log("md", md);
                db_result.data.user.name = md?.display_name || md?.name || npub;
                setName(db_result.data.user.name);

            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/");
            }
        }
        fetchUser();
    }, [])

    const copynpubtoclipboard = () => {
        navigator.clipboard.writeText(npub);
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 1500);
    }

    return (
        <Container
            className="bg-white border border-2 border-dark rounded-4 shadow-sm mt-5 p-4"
            style={{ maxWidth: "800px" }}
        >
            <h1 className="mb-4 text-center fw-bold">Profile Settings</h1>

            <Accordion defaultActiveKey="0" flush>
                {/* Account Settings */}
                <Accordion.Item eventKey="0" className="border rounded-3">
                    <Accordion.Header className="pe-4 fw-semibold">
                        <div className="d-flex align-items-center">
                            <FaUserCog size={20} className="me-2 text-primary" />
                            Account Settings
                        </div>
                    </Accordion.Header>
                    <Accordion.Body className="bg-light">
                        <Form>
                            <Form.Group className="mb-3" controlId="formUsername">
                                <Form.Label>Username</Form.Label>
                                <Form.Control type="text" value={name} onChange={(e) => setName(e.target.value)}/>
                            </Form.Group>
                            <Button variant="primary" type="submit">
                                Update Account
                            </Button>
                        </Form>
                    </Accordion.Body>
                </Accordion.Item>

                {/* Relay Connection */}
                <Accordion.Item eventKey="1" className="border rounded-3">
                    <Accordion.Header className="pe-4 fw-semibold">
                        <div className="d-flex align-items-center">
                            <FaPlug size={20} className="me-2 text-primary" />
                            Relay Connection
                        </div>
                    </Accordion.Header>
                    <Accordion.Body className="bg-light">
                        <Form>
                            <Form.Group className="mb-3" controlId="formRelay">
                                <Form.Label>Relay URL</Form.Label>
                                <Form.Control type="text" placeholder="Enter relay URL" />
                            </Form.Group>
                            <Button variant="primary" type="submit">
                                Update Relay
                            </Button>
                        </Form>
                    </Accordion.Body>
                </Accordion.Item>

                {/* Account Keys */}
                <Accordion.Item eventKey="2" className="border rounded-3">
                    <Accordion.Header className="pe-4 fw-semibold">
                        <div className="d-flex align-items-center">
                            <FaKey size={20} className="me-2 text-primary" />
                            Account Keys
                        </div>
                    </Accordion.Header>
                    <Accordion.Body className="bg-light">
                        <Form>
                            <Form.Group className="mb-3" controlId="formKeys">
                                <Form.Label>Public Key</Form.Label>
                                <InputGroup>
                                    <Form.Control type="text" value={npub} readOnly/>
                                    <Button variant={isCopied ? "success" : "outline-secondary"}
                                            onClick={copynpubtoclipboard}
                                            title="Copy npub"
                                    >
                                        {isCopied ? <FaCheck /> : <FaRegClipboard />}
                                    </Button>
                                </InputGroup>
                            </Form.Group>
                        </Form>
                    </Accordion.Body>
                </Accordion.Item>

                {/* Lightning URL */}
                <Accordion.Item eventKey="3" className="border rounded-3">
                    <Accordion.Header className="pe-4 fw-semibold">
                        <div className="d-flex align-items-center">
                            <FaBolt size={20} className="me-2 text-primary" />
                            Lightning URL
                        </div>
                    </Accordion.Header>
                    <Accordion.Body className="bg-light">
                        <Form>
                            <Form.Group className="mb-3" controlId="formLightning">
                                <Form.Label>Lightning URL</Form.Label>
                                <Form.Control type="text" placeholder="Enter Lightning URL" />
                            </Form.Group>
                            <Button variant="primary" type="submit">
                                Update Lightning
                            </Button>
                        </Form>
                    </Accordion.Body>
                </Accordion.Item>
            </Accordion>
        </Container>
    );
}

export default Profile;