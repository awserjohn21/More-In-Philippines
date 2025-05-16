import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { Container, Row, Col, Form } from "react-bootstrap"
import axios from "axios"


function Login(){
    const navigate = useNavigate()
    const [email, setEmail] = useState('')
    const [password, setPassword] = useState('')

    const login = async (e: React.FormEvent) => {
        e.preventDefault();
        console.log("trying to login", email, password)
        try{
            const response = await axios.post('http://localhost:6969/api/login', {
                email,
                password
            },
            {
                withCredentials: true
            })
            console.log(response.data)
            alert('Login successful')
            navigate('/')
            setEmail('')
            setPassword('')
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
                            value={email}
                            onChange={e => setEmail(e.target.value)}/>
                        <label>Password</label>
                        <input type="password" 
                            className="form-control mb-2"
                            value={password}
                            onChange={e => setPassword(e.target.value)}/>
                        <button type="submit">Login</button>
                    </Form>
                    <Link to="/signup">No account? Sign up here</Link>
                </Col>
            </Row>
        </Container>
    )
}

export default Login