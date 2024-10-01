import React, { useState } from 'react';
import { Form, Button, InputGroup, Card } from 'react-bootstrap';

const Chat = () => {
    const [messages, setMessages] = useState([]); // Chat messages
    const [chatInput, setChatInput] = useState(''); // Chat input field

    const handleChatInputChange = (e) => {
        setChatInput(e.target.value);
    };

    const handleChatSubmit = (e) => {
        e.preventDefault();
        if (chatInput.trim()) {
            setMessages([...messages, chatInput]); // Add new message to chat history
            setChatInput(''); // Clear input field
        }
    };

  return (
    <Card className="w-100 d-flex flex-column my-4">
        <Card.Body className="flex-grow-1 d-flex flex-column">
            <div className="flex-grow-1 mb-3" style={{ overflowY: 'auto', backgroundColor: '#f9f9f9', padding: '10px' }}>
                {messages.length === 0 ? (
                    <p>No messages yet.</p>
                ) : (
                    messages.map((msg, index) => (
                        <div key={index} className="mb-2">
                            <strong>User:</strong> {msg}
                        </div>
                    ))
                )}
            </div>
            <Form onSubmit={handleChatSubmit} className="d-flex">
                <InputGroup>
                <Form.Control
                    type="text"
                    value={chatInput}
                    onChange={handleChatInputChange}
                    placeholder="Type a message..."
                    className="me-2"
                />
                <Button type="submit" variant="primary">
                    Send
                </Button>
                </InputGroup>
            </Form>
        </Card.Body>
    </Card>
  );
};

export default Chat;