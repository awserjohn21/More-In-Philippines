import { Card, CardGroup, Col } from "react-bootstrap";
import { Link } from "react-router-dom";

export default function Services() {

    return (
        <>
            <h2 className="text-center">Services</h2>
            <CardGroup className="justified-content-center d-flex">
                <Col xs={12} md={6} lg={4}>
                    <Card className="cardHighlight mx-2">
                        <Card.Body>
                            <Card.Title className="text-center">Auto Letter</Card.Title>
                            <Card.Text className="text-center">Automatically generate letters based on the details entered on the form provided</Card.Text>
                        </Card.Body>
                        <Card.Footer>
                            <Link className="btn btn-primary d-block" to={`autoletter/`}>Auto Letter</Link>
                        </Card.Footer>
                    </Card>
                </Col>
                <Col xs={12} md={6} lg={4}>
                    <Card className="cardHighlight mx-2">
                        <Card.Body>
                            <Card.Title className="text-center">Auto Judicial Affidavit</Card.Title>
                            <Card.Text className="text-center">Automatically generate judicial affidavit based on the details entered on the form provided</Card.Text>
                        </Card.Body>
                        <Card.Footer>
                            <Link className="btn btn-primary d-block" to={`autoletter/`}>Auto JudAff</Link>
                        </Card.Footer>
                    </Card>
                </Col>
                <Col xs={12} md={6} lg={4}>
                    <Card className="cardHighlight mx-2">
                        <Card.Body>
                            <Card.Title className="text-center">Auto Pleadings</Card.Title>
                            <Card.Text className="text-center">Automatically generate pleadings affidavit based on the details entered on the form provided</Card.Text>
                        </Card.Body>
                        <Card.Footer>
                            <Link className="btn btn-primary d-block" to={`autoletter/`}>Auto Pleadings</Link>
                        </Card.Footer>
                    </Card>
                </Col>
            </CardGroup>
        </>
    )
}