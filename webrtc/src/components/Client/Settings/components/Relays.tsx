import { Accordion, Form, Button, ListGroup, InputGroup } from "react-bootstrap";
import { FaPlug, FaTrash } from "react-icons/fa";
import { useState } from "react";
import { useNostrState } from "../../../States/NostrStates";

function RelaySettings() {
  const { relays, addRelay, removeRelay } = useNostrState();
  const [relayInput, setRelayInput] = useState("");

  const accountInfo = localStorage.getItem("accountInfo");
  const sk = accountInfo ? JSON.parse(accountInfo).sk : null;
  const handleAddRelay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!relayInput.trim()) return;
    addRelay(relayInput.trim(), sk);
    setRelayInput("");
  };

  return (
    <Accordion.Item eventKey="1" className="border rounded-3">
      <Accordion.Header className="pe-4 fw-semibold">
        <div className="d-flex align-items-center">
          <FaPlug size={20} className="me-2 text-primary" />
          Relay Connection
        </div>
      </Accordion.Header>

      <Accordion.Body className="bg-light">

        {/* Add Relay */}
        <Form onSubmit={handleAddRelay} className="mb-3">
          <Form.Label>Add Relay</Form.Label>

          <InputGroup>
            <Form.Control
              type="text"
              placeholder="wss://example.com"
              value={relayInput}
              onChange={(e) => setRelayInput(e.target.value)}
            />
            <Button type="submit" variant="primary">Add</Button>
          </InputGroup>
        </Form>

        {/* List Relays */}
        <ListGroup>
          {relays.length === 0 && (
            <ListGroup.Item className="text-muted">
              No relays added yet.
            </ListGroup.Item>
          )}

          {relays.map((relay) => (
            <ListGroup.Item
              key={relay}
              className="d-flex justify-content-between align-items-center"
            >
              {relay}

              <Button
                variant="danger"
                size="sm"
                onClick={() => removeRelay(relay, sk)}
              >
                <FaTrash size={14} />
              </Button>
            </ListGroup.Item>
          ))}
        </ListGroup>
      </Accordion.Body>
    </Accordion.Item>
  );
}

export default RelaySettings;
