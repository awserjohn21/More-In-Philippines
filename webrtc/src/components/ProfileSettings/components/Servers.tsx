import { Accordion, Form, Button, ListGroup, InputGroup, Badge } from "react-bootstrap";
import { FaTrash, FaServer, FaArrowUp } from "react-icons/fa";
import { useState } from "react";
import { useNostrState } from "../../States/NostrStates";
import { publishServerListExt } from "../../Utils/NostrUtilsExt";

function ServerSettings() {
  const {
    servers,
    addServer,
    removeServer,
    setServers,
    serverType,
    setServerType
  } = useNostrState();

  const [serverInput, setServerInput] = useState("");

  const handleAddServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverInput.trim()) return;
    addServer(serverInput.trim());
    setServerInput("");
  };

  const makePreferred = async (server: string) => {
    const newList = [server, ...servers.filter((s) => s !== server)];
    setServers(newList);

    try {
      await publishServerListExt(newList);
      console.log("Published server list with new preferred:", newList);
    } catch (error) {
      console.error("Failed to publish server list:", error);
    }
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

        {/* SELECT SERVER TYPE */}
        <Form.Group className="mb-3">
          <Form.Label>Select Media Server Type</Form.Label>
          <Form.Select
            value={serverType}
            onChange={(e) => {
              const newType = e.target.value as "s3" | "blossom";
              setServerType(newType);
            }}
          >
            <option value="s3">AWS S3</option>
            <option value="blossom">Blossom Server</option>
          </Form.Select>
        </Form.Group>

        {/* BLOSSOM UI */}
        {serverType === "blossom" && (
          <>
            {/* Add Blossom Server */}
            <Form onSubmit={handleAddServer} className="mb-3">
              <Form.Label>Add Blossom Server</Form.Label>
              <InputGroup>
                <Form.Control
                  type="text"
                  placeholder="https://example.com/upload"
                  value={serverInput}
                  onChange={(e) => setServerInput(e.target.value)}
                />
                <Button type="submit" variant="primary">
                  Add
                </Button>
              </InputGroup>
            </Form>

            {/* Server List */}
            <ListGroup>
              {servers.length === 0 && (
                <ListGroup.Item className="text-muted">
                  No Blossom servers added yet.
                </ListGroup.Item>
              )}

              {servers.map((server, index) => (
                <ListGroup.Item
                  key={server}
                  className="d-flex justify-content-between align-items-center"
                >
                  <div>
                    {server}
                    {index === 0 && (
                      <Badge bg="success" className="ms-2">
                        Preferred
                      </Badge>
                    )}
                  </div>

                  <div className="d-flex gap-2">
                    {index > 0 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => makePreferred(server)}
                      >
                        <FaArrowUp size={14} />
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => removeServer(server)}
                    >
                      <FaTrash size={14} />
                    </Button>
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
          </>
        )}
      </Accordion.Body>
    </Accordion.Item>
  );
}

export default ServerSettings;
