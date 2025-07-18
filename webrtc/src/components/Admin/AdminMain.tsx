import { useEffect, useState } from "react"
import { Container, Row, Col, Card, Navbar, Nav, Button } from "react-bootstrap"
import { useNavigate } from "react-router-dom"
import axios from "axios"

import { joinRoom } from "../../Utils/RoomUtils"

const MAX_USERS = 5;

const AdminMain = () => {
    const navigate = useNavigate()
    const [name, setName] = useState("");
    const [room, setRoom] = useState<any>(null);
    const [data, setData] = useState<any>(null);

    useEffect(() => {
        const fetchUser = async () => {
            try {
                const db_result = await axios.get("http://localhost:6969/db_api/user", {
                    withCredentials: true
                });
                console.log("db_result", db_result.data);
                setName(db_result.data.name);
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }

        const fetchUserRoom = async () => {
            try {
                const room_result = await axios.get("http://localhost:6969/db_api/user_room", {
                    withCredentials: true
                })
                console.log("room_result", room_result.data);
                setRoom(room_result.data);
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }

        const fecthData = async () => {
            try {
                const data_result = await axios.get("http://localhost:6969/db_api/data", {
                    withCredentials: true
                })
                console.log("data_result", data_result.data);
                setData(data_result.data);
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }
        fecthData();
        fetchUserRoom();
        fetchUser();
      }, []);

      const onLogout = async () => {
        try {
          await axios.post("http://localhost:6969/api/logout", {}, {
            withCredentials: true
          });
          navigate("/admin");
        } catch (error) {
          console.error("Logout failed:", error);
        }
      };


    return (
<div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
            {/* Sticky Navbar */}
            <Navbar bg="dark" variant="dark" expand="lg" sticky="top">
                <Container fluid>
                    <Navbar.Brand>My App</Navbar.Brand>
                    <Nav className="ms-auto">
                        <Button variant="outline-light" onClick={onLogout}>Logout</Button>
                    </Nav>
                </Container>
            </Navbar>

            {/* Horizontal scrollable card container */}
            <div
            style={{
                display: 'flex',
                overflowX: 'auto',
                gap: '1rem',
                paddingBottom: '1rem',
                paddingRight: '1rem',
            }}
            >
                {data?.map((item: any, index: number) => (
                    <Card key={index} style={{ minWidth: '18rem', flex: '0 0 auto' }} className="shadow-sm text-center">
                    <Card.Body>
                        <Card.Title>{item.ticket_number}</Card.Title>
                        <Card.Text>{item.name}</Card.Text>
                        <Card.Text>{item.description}</Card.Text>
                        <Card.Text>{item.created_at}</Card.Text>
                    </Card.Body>
                    </Card>
                ))}
            </div>

            {/* Scrollable Content */}
            <div style={{ flex: 1, overflowY: 'auto' }}>
                <Container className="py-4">
                    <Row className="justify-content-center">
                        <Col md={8}>
                            <h1 className="mb-4">Welcome, {name}</h1>
                            {room ? (
                                <div className="p-3 border border-dark rounded shadow-sm mb-4" key={room.room_id}>
                                    <h4>Room: {room.room_name}</h4>
                                    <p>{room.host}</p>
                                    <p>Status: {room.active ? 'Active 🟢' : 'Inactive 🔴'}</p>
                                    <p>Users: {room.user_count} / {MAX_USERS}</p>
                                    <Button
                                        onClick={() => joinRoom(room.room_id.toString(), navigate, true)}
                                        disabled={room.user_count >= MAX_USERS}
                                    >
                                        {room.user_count >= MAX_USERS ? 'Full' : 'Join'}
                                    </Button>
                                </div>
                            ) : (
                                <p>Loading room info...</p>
                            )}

                        </Col>
                    </Row>
                </Container>
            </div>
        </div>
    )
}

export default AdminMain