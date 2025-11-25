import { Accordion, Button, Form } from "react-bootstrap";
import { FaBolt } from "react-icons/fa";

export default function LightningSettings() {
    return (
        <Accordion.Item eventKey="3" className="border rounded-3">
            <Accordion.Header className="pe-4 fw-semibold">
                <FaBolt className="me-2 text-primary" /> Lightning URL
            </Accordion.Header>
            <Accordion.Body className="bg-light">
                <Form>
                    <Form.Group className="mb-3">
                        <Form.Label>Lightning URL</Form.Label>
                        <Form.Control type="text" placeholder="Enter Lightning URL" />
                    </Form.Group>
                    <Button variant="primary">Update Lightning</Button>
                </Form>
            </Accordion.Body>
        </Accordion.Item>
    );
}
