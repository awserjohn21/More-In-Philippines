import { useState } from "react"
import { Container, Row, Col, Form } from "react-bootstrap"
import { Link, useNavigate } from "react-router-dom"
import axios from "axios"


function Signup(){
    const navigate = useNavigate()
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    //const [token, setToken] = useState<string | null>(null)

    const register = async (e: React.FormEvent) => {
        e.preventDefault();
        try{
            const response = await axios.post('http://localhost:6969/api/signup', {
                name,
                email,
                password
            })
            console.log(response.data)
            alert('Signup successful')
            setEmail('')
            setPassword('')
            navigate('/admin')
        }catch{
            alert('Signup failed')
        }

    }

    return(
        <Container fluid className="d-flex align-items-center justify-content-center vh-100">
            <Row>
                <Col className="border border-dark rounded p-4">
                    <Form onSubmit={register} className="d-flex flex-column align-items-center">
                        <h1>Signup Login</h1>
                        <label>Name</label>
                        <input type="text" 
                            className="form-control mb-2"
                            value={name}
                            onChange={e => setName(e.target.value)}/>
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
                    <Link to="/admin">Already have an account?</Link>
                </Col>
            </Row>
        </Container>
    )
}

export default Signup