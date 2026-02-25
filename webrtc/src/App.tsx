import './App.css'
import { Container, Row, Col, Navbar, Nav } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';

/** Landing page: nav with Login link and short Auto Drafter description. */
function App() {
  const navigate = useNavigate();

  return (
    <>
      <Navbar bg="light" expand="lg" className='shadow-sm px-5' fixed='top'>
        <Navbar.Brand style={{fontWeight: 'bold'}}>Auto Drafter</Navbar.Brand>
        <Navbar.Toggle aria-controls='basic-navbar-nav'/>
        <Navbar.Collapse id='basic-navbar-nav'>
          <Nav className='ms-auto'>
            <Nav.Link onClick={() => navigate('/login')}>Login</Nav.Link>
          </Nav>
        </Navbar.Collapse>
      </Navbar>

      <Container fluid className='d-flex flex-column justify-content-center align-items-center min-vh-100'>
        <Row>
          <Col>
            <h1>Auto Drafter</h1>
          </Col>
        </Row>

        <Row className='px-5 d-none d-md-flex' style={{maxWidth: '70%'}}>
          <Col >
            <p>Auto Drafter is an advanced document automation tool specifically designed for law firms and legal professionals. 
            It streamlines the process of generating various legal documents, such as letters, judicial affidavits, pleadings, 
            and other necessary filings. By utilizing templates and customizable fields, Auto Drafter enhances efficiency, 
            reduces errors, and saves time for legal practitioners.</p>
          </Col>
        </Row>
      </Container>
    </>
  )
}

export default App
