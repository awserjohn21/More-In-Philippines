import { Accordion, Form, Button, ListGroup, InputGroup } from "react-bootstrap";
import { FaPlug, FaTrash, FaServer } from "react-icons/fa";
import { useState } from "react";
import { useNostrState } from "../../../States/NostrStates";

function ServerSettings() {
  const { servers, addServer, removeServer } = useNostrState();
  const [serverInput, setServerInput] = useState("");

  const accountInfo = localStorage.getItem("accountInfo");
  const sk = accountInfo ? JSON.parse(accountInfo).sk : null;
  const handleAddRelay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverInput.trim()) return;
    addServer(serverInput.trim(), sk);
    setServerInput("");
  };

  return (
    <Accordion.Item eventKey="2" className="border rounded-3">
      <Accordion.Header className="pe-4 fw-semibold">
        <div className="d-flex align-items-center">
          <FaServer size={20} className="me-2 text-primary" />
          Media Server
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
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
            />
            <Button type="submit" variant="primary">Add</Button>
          </InputGroup>
        </Form>

        {/* List Relays */}
        <ListGroup>
          {servers.length === 0 && (
            <ListGroup.Item className="text-muted">
              No relays added yet.
            </ListGroup.Item>
          )}

          {servers.map((server) => (
            <ListGroup.Item
              key={server}
              className="d-flex justify-content-between align-items-center"
            >
              {server}

              <Button
                variant="danger"
                size="sm"
                onClick={() => removeServer(server, sk)}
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

export default ServerSettings;
