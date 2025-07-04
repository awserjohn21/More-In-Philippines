import { useEffect, useState } from "react"
import { Container, Row, Col } from "react-bootstrap"
import { useNavigate } from "react-router-dom"
import axios from "axios"

import { useLoginState } from "../../States/AuthStates"
const AdminMain = () => {
    const navigate = useNavigate()
    const [name, setName] = useState("");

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

        fetchUser();
      }, []);


    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row>
                <Col>
                    <h1>Welcome, {name}</h1>
                </Col>
            </Row>
        </Container>
    )
}

export default AdminMain