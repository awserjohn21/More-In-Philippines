import { useEffect, useState } from 'react';
import './App.css'
import { Container, Row, Col, Navbar, Nav } from 'react-bootstrap';
import { useNavigate, Link } from 'react-router-dom';
import { LANDING_PAGE_DESCRIPTION } from './constants/texts';
import api from './components/Utils/apiClient';

/** Landing page: redirects to /home if a valid session exists, otherwise shows login link. */
function App() {
  const navigate = useNavigate();
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    const checkSession = async () => {
      try {
        await api.get('/api/verify', { withCredentials: true });
        navigate('/home');
      } catch {
        // no valid session — stay on landing page
      } finally {
        setChecking(false);
      }
    };
    checkSession();
  }, []);

  if (checking) return null;

  return (
    <>
      <Navbar bg="light" expand="lg" className='shadow-sm px-5' fixed='top'>
        <Navbar.Brand as={Link} to="/" style={{fontWeight: 'bold', cursor: 'pointer'}}>Auto Drafter</Navbar.Brand>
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
          <Col>
            <p>{LANDING_PAGE_DESCRIPTION}</p>
          </Col>
        </Row>
      </Container>
    </>
  )
}

export default App
