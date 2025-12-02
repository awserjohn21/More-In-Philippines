import { useState } from "react";
import { Accordion, Form, InputGroup, Button } from "react-bootstrap";
import { FaKey, FaCheck, FaRegClipboard } from "react-icons/fa";

export default function AccountKeys({ npub }: { npub: string }) {
    const [isCopied, setIsCopied] = useState(false);

    const copyToClipboard = () => {
        navigator.clipboard.writeText(npub);
        setIsCopied(true);
        setTimeout(() => setIsCopied(false), 1500);
    };

    return (
        <Accordion.Item eventKey="3" className="border rounded-3">
            <Accordion.Header className="pe-4 fw-semibold">
                <FaKey className="me-2 text-primary" /> Account Keys
            </Accordion.Header>
            <Accordion.Body className="bg-light">
                <Form>
                    <Form.Group className="mb-3">
                        <Form.Label>Public Key</Form.Label>
                        <InputGroup>
                            <Form.Control type="text" value={npub} readOnly />
                            <Button 
                                variant={isCopied ? "success" : "outline-secondary"}
                                onClick={copyToClipboard}
                            >
                                {isCopied ? <FaCheck /> : <FaRegClipboard />}
                            </Button>
                        </InputGroup>
                    </Form.Group>
                </Form>
            </Accordion.Body>
        </Accordion.Item>
    );
}
