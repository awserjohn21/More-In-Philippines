import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Container, Row, Col, Form } from "react-bootstrap"
import axios from "axios"

import { useLoginState } from "../../States/AuthStates"

function Login(){
    const {formData, setFormData, clearFormData} = useLoginState((state) => state)
    const navigate = useNavigate()


    const handleInputChange = (key: string, event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(key, event.target.value);
    }

    const login = async (e: React.FormEvent) => {
        e.preventDefault();
        try{
            const response = await axios.post('http://localhost:6969/api/login', {
                credentials: {
                    email: formData.email,
                    password: [redacted]
                }
            },
            {
                withCredentials: true
            })
            console.log(response.data)
            alert('Login successful')
            clearFormData()
            navigate('/')
        }catch{
            alert('Login failed')
        }
    }

    return(
        <Container fluid className="d-flex align-items-center justify-content-center vh-100">
            <Row>
                <Col className="border border-dark rounded p-4">
                    <Form onSubmit={login} className="d-flex flex-column align-items-center">
                        <h1>Admin Login</h1>
                        <label>Email</label>
                        <input type="email" 
                            className="form-control mb-2"
                            onChange={(event) => handleInputChange("email", event)}/>
                        <label>Password</label>
                        <input type="password" 
                            className="form-control mb-2"
                            onChange={(event) => handleInputChange("password", event)}/>
                        <button type="submit">Login</button>
                    </Form>
                    <Link to="/signup">No account? Sign up here</Link>
                </Col>
            </Row>
        </Container>
    )
}

export default Login