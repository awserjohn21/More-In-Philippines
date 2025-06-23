import { Container, Row, Col } from "react-bootstrap"

const FaceVerification = () => {
    return (
        <Container fluid className="d-flex justify-content-center align-items-center vh-100">
            <Row className="pt-3">
                <Col className="border border-dark rounded p-4 text-center">
                    <h1>Face Verification</h1>
                    
                </Col>
            </Row>
        </Container>
    )
}

export default FaceVerification