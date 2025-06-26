import { useState } from "react"
import { Container, Row, Col, Form } from "react-bootstrap"
import { useNavigate } from "react-router-dom"
import axios from "axios"

import { useRegisterState } from "../../States/AuthStates"
function IdVerification() {
    const navigate = useNavigate()
    const {formData, clearFormData} = useRegisterState((state) => state)
    const [idpId, setIdpId] = useState("")

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64String = reader.result as string;
                setIdpId(base64String);
            };
            reader.readAsDataURL(file);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try{
            const response = await axios.post('http://localhost:6969/api/idp_verify', {
                data: idpId
            })
            console.log(response.data)
            if (response.data.valid) {
                try{
                    const userinfo = await axios.post('http://localhost:6969/api/signup', {
                        name: formData.name,
                        credentials: {
                            email: formData.email,
                            password: [redacted]
                        }
                        
                    })
                    console.log(userinfo.data)
                    alert('Signup successful')
                    clearFormData()
                    navigate('/admin')
                }catch{
                    alert('Signup failed')
                }
              } else {
                alert('Verification failed');
              }
              
        }catch{
            alert('Error in api request')
        }
    }
    
    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
        <Row>
            <Col className="border border-dark rounded p-4 text-center">
                <Form onSubmit={handleSubmit}>
                    <h3>Upload IBP ID for Verification</h3>
                    <input
                        type="file"
                        name="ibp_id"
                        id="ibp_id"
                        accept="image/*"
                        onChange={handleImageUpload}
                        className="form-control my-3"
                    />
                    {idpId && (
                        <img
                        src={idpId}
                        alt="preview image"
                        className="img-fluid mt-3"
                        style={{ maxHeight: '200px' }}
                        />
                    )}
                    <button type="submit" className="btn btn-primary mt-3">
                        Submit
                    </button>
                </Form>
            </Col>
            
        </Row>
        </Container>

    )
}

export default IdVerification