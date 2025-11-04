import { Container, Row, Col, Form } from "react-bootstrap"
import axios from "axios"

import { API_URL } from "../../../../config/api";
import { SignupProps } from "../../../Props/SignupProps";
import {useIdState} from "../../../States/AuthStates"


const Step2 = ({onNext, onPrev}: SignupProps) => {
    const {formData, setFormData} = useIdState((state) => state)
    

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                const base64String = reader.result as string;
                setFormData('id', base64String);
            };
            reader.readAsDataURL(file);
        }
    };

    const verifyStep2 =  (e: React.FormEvent) => {
        e.preventDefault();
        try{
            if (!formData.id.trim()) {
                alert('Please fill in all fields')
                return;
            }
            console.log("Moving to next step...")
            onNext();
        }catch{
            alert('Signup failed')
        }

    }

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.id.trim()) {
            alert('Please fill in all fields')
            return;
        }

        try{
            const response = await axios.post(`${API_URL}/api/idp_verify`, {
                data: formData.id
            })
            console.log(response.data)
            if (response.data.valid) {
                try{
                    alert('IDP ID Verified')
                    console.log("Moving to next step...")
                    onNext();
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
                    {formData.id && (
                        <img
                        src={formData.id}
                        alt="preview image"
                        className="img-fluid mt-3"
                        style={{ maxHeight: '200px' }}
                        />
                    )}
                    <button type="button" className="btn btn-primary mt-3" onClick={onPrev}> Previous </button>
                    <button type="submit" className="btn btn-primary mt-3">
                        Verify
                    </button>
                </Form>
            </Col>
            
        </Row>
        </Container>

    )
}

export default Step2
