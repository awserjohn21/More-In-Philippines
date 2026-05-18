import { Container, Row, Col, Form } from "react-bootstrap"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import { useRegisterState, useProfileState } from "../../States/AuthStates"
import { showAlert } from "../../Utils/AlertContext";

const CSignup = () => {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const rawRedirect = searchParams.get("redirect");
    const redirect = rawRedirect?.startsWith("/") ? rawRedirect : null;
    const joiningSession = searchParams.get("role") === "client" && redirect?.startsWith("/session/");
    const {formData, setFormData} = useRegisterState((state) => state)
    const {setFormData: setProfileData} = useProfileState((state) => state)

    const handleInputChange = (key: string, event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(key, event.target.value);
    }

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = () => {
                setProfileData('profilePic', file);
            };
            reader.readAsDataURL(file);
        }
    }

    const verifyStep1 =  (e: React.FormEvent) => {
        e.preventDefault();
        try{
            if (!formData.name.trim()) {
                showAlert('Please fill in all fields', 'warning')
                return;
            }
            console.log("Moving to next step...")
            navigate(redirect ? `/generatekey?redirect=${encodeURIComponent(redirect)}` : '/generatekey');
        }catch{
            showAlert('Signup failed', 'danger')
        }

    }

    return(
        <Container fluid className="d-flex align-items-center justify-content-center vh-100">
            <Row>
                <Col className="border border-dark rounded p-4">
                    <Form onSubmit={verifyStep1} className="d-flex flex-column align-items-center">
                        <h1>Create Account</h1>
                        {joiningSession && (
                            <p className="text-muted text-center small mb-3">
                                You’re creating a client account to join a private session.
                            </p>
                        )}
                        <label>Name</label>
                        <input type="text" 
                            className="form-control mb-2"
                            value={formData.name}
                            onChange={(event) => handleInputChange('name', event)}/>

                        <label>Profile Picture</label>
                        <input type="file" accept="image/*"
                            className="form-control mb-2"
                            // value={profileData.profilePic}
                            onChange={handleImageUpload}/>

                        <button type="submit">Next</button>
                    </Form>
                    <Link to="/admin">Already have an account?</Link>
                </Col>
            </Row>
        </Container>
    )
}

export default CSignup