import { useState, useEffect } from 'react'
import '../../App.css'
import { Container, Row, Col, Navbar, Nav } from 'react-bootstrap';
import { useNavigate } from 'react-router-dom';
import { generateRooms, joinRoom } from '../../components/Utils/RoomUtils';
import { fetchRelays, fetchServers } from '../Utils/NostrUtilsGlobal';
import axios from 'axios';
import { API_URL } from '../../config/api';
import { useNostrState } from '../States/NostrStates';

const MAX_USERS = 5;
function CHome() {
  const [rooms, setRooms] = useState<any[]>([])
  const navigate = useNavigate();
  
  // if(rooms.length == 0){
  //   generateRooms(setRooms);
  // }

  useEffect(() => {
    const init = async () => {
      try {
        const relays = await fetchRelays();
        useNostrState.getState().setRelays(relays);
        
        const servers = await fetchServers();
        useNostrState.getState().setServers(servers);
        
        await generateRooms(setRooms);
      } catch (error) {
        console.error("Unexpected error generating rooms:", error);
        // navigate("/");
      }
    };

    init();
  }, []);  


  const onLogout = async () => {
    try {
      await axios.post(`${API_URL}/api/logout`, {}, {
        withCredentials: true
      });
      navigate("/");
    } catch (error) {
      console.error("Logout failed:", error);
      navigate("/");
    }
  };
  
  return (
    <>
      <Navbar bg="light" expand="lg" className='shadow-sm px-5' fixed='top'>
        <Navbar.Brand style={{fontWeight: 'bold'}}>Auto Drafter</Navbar.Brand>
        <Navbar.Toggle aria-controls='basic-navbar-nav'/>
        <Navbar.Collapse id='basic-navbar-nav'>
          <Nav className='ms-auto'>
            <Nav.Link onClick={() => navigate('/profile')}>Profile</Nav.Link>
            <Nav.Link onClick={onLogout}>Logout</Nav.Link>
          </Nav>
        </Navbar.Collapse>
      </Navbar>

        <Container fluid className='d-flex flex-column justify-content-center align-items-center min-vh-100'>
            <Row>
            <h3 className='text-center'>Rooms</h3>
            {rooms.map(room => (
                <Col className='text-center'  key={room.id}>
                <div className="p-3 border border-dark rounded shadow-sm">
                    <h4>Room: {room.roomName}</h4>
                    <p>{room.host}</p>
                    <p>Status: {room.isActive ? 'Active 🟢' : 'Inactive 🔴'}</p>
                    <p>Users: {room.userCount} / {MAX_USERS}</p>
                    <button onClick={() => joinRoom(room.id, navigate, false)}
                            disabled={room.userCount>=MAX_USERS}>
                            {room.userCount >= MAX_USERS ? 'Full' : 'Join'}
                    </button>
                </div>
            </Col>
            ))}
            </Row>
        </Container>
    </>
  )
}

export default CHome
