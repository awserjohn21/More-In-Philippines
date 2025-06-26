import { Container, Row, Col, Form } from "react-bootstrap"
import { Link, useNavigate } from "react-router-dom"
// import axios from "axios"

import { useRegisterState } from "../../States/AuthStates"

function Signup(){
    const {formData, setFormData} = useRegisterState((state) => state)
    const navigate = useNavigate()

    const handleInputChange = (key: string, event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(key, event.target.value);
    }

    const register = async (e: React.FormEvent) => {
        e.preventDefault();
        try{
            // const response = await axios.post('http://localhost:6969/api/signup', {
            //     name: formData.name,
            //     credentials: {
            //         email: formData.email,
            //         password: [redacted]
            //     }
                
            // })
            // console.log(response.data)
            //alert('Signup successful')
            // clearFormData()
            navigate('/signup/idverification')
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
                            value={formData.name}
                            onChange={(event) => handleInputChange('name', event)}/>
                        <label>Email</label>
                        <input type="email" 
                            className="form-control mb-2"
                            value={formData.email}
                            onChange={(event) => handleInputChange('email', event)}/>
                        <label>Password</label>
                        <input type="password" 
                            className="form-control mb-2"
                            value={[redacted]}
                            onChange={(event) => handleInputChange('password', event)}/>
                        <button type="submit">Login</button>
                    </Form>
                    <Link to="/admin">Already have an account?</Link>
                </Col>
            </Row>
        </Container>
    )
}

export default Signup