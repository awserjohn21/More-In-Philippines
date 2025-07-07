import { useEffect, useState } from "react"
import { Container, Row, Col } from "react-bootstrap"
import { useNavigate } from "react-router-dom"
import axios from "axios"

import { joinRoom } from "../../Utils/RoomUtils"

const MAX_USERS = 5;

const AdminMain = () => {
    const navigate = useNavigate()
    const [name, setName] = useState("");
    const [room, setRoom] = useState<any>(null);
    // const [isActive, setIsActive] = useState(false);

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

        // setIsActive(localStorage.getItem("room3") === 'true');
        fetchUserRoom();
        fetchUser();
      }, []);


    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row>
                <Col>
                    <h1>Welcome, {name}</h1>
                    {room ? (
                        <div className="p-3 border border-dark rounded shadow-sm" key={room.room_id}>
                        <h4>Room: {room.room_name}</h4>
                        <p>{room.host}</p>
                        <p>Status: {room.active ? 'Active 🟢' : 'Inactive 🔴'}</p>
                        <p>Users: {room.user_count} / {MAX_USERS}</p>
                        <button
                            onClick={() => joinRoom(room.room_id.toString(), navigate, true)}
                            disabled={room.user_count >= MAX_USERS}
                        >
                            {room.user_count >= MAX_USERS ? 'Full' : 'Join'}
                        </button>
                        </div>
                    ) : (
                        <p>Loading room info...</p>
                    )}
                </Col>
            </Row>
        </Container>
    )
}

export default AdminMain