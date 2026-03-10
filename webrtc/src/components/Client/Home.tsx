import { useState, useEffect } from 'react'
import '../../App.css'
import { Container, Row, Col, Navbar, Nav, Placeholder } from 'react-bootstrap';
import { useNavigate, Link } from 'react-router-dom';
import { generateRooms } from '../../components/Utils/RoomUtils';
import { fetchRelays, fetchServers, fetchMetadata, convertToHex } from '../Utils/NostrUtilsGlobal';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { useNostrState } from '../States/NostrStates';

const MAX_USERS = 5;

/** Client home: lists rooms (from API + Nostr metadata), relays/servers in store, join session, logout. */
function CHome() {
  /** State for the list of available rooms enriched with host metadata. */
  const [rooms, setRooms] = useState<any[]>([])
  const [displayName, setDisplayName] = useState<string>("");
  const navigate = useNavigate();

  // if(rooms.length == 0){
  //   generateRooms(setRooms);
  // }

  /** Fetches the logged-in user's display name from DB and Nostr metadata. */
  useEffect(() => {
    const fetchDisplayName = async () => {
      try {
        const db_result = await api.get(`/db_api/user`);
        const npub = db_result.data.user.npub;
        const pubkey = convertToHex(npub);
        const metadata = await fetchMetadata(pubkey as string);
        const name = metadata?.display_name || metadata?.name || npub;
        setDisplayName(name);
      } catch {
        // silently fall back to "Profile" label
      }
    };
    fetchDisplayName();
  }, []);

  /** Loads relays, servers into Nostr store and generates room list. */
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


  /** Calls logout API and navigates to /. */
  const onLogout = async () => {
    try {
      await api.post(`/api/logout`, {}, { withCredentials: true });
      useTokenState.getState().clearAccessToken();
      localStorage.removeItem("accountInfo");
      navigate("/login");
    } catch (error) {
      console.error("Logout failed:", error);
      useTokenState.getState().clearAccessToken();
      localStorage.removeItem("accountInfo");
      navigate("/login");
    }
  };

  return (
    <>
      <Navbar bg="light" expand="lg" className='shadow-sm px-5' fixed='top'>
        <Navbar.Brand as={Link} to="/home" style={{ fontWeight: 'bold', cursor: 'pointer' }}>Auto Drafter</Navbar.Brand>
        <Navbar.Toggle aria-controls='basic-navbar-nav' />
        <Navbar.Collapse id='basic-navbar-nav'>
          <Nav className='ms-auto'>
            <Nav.Link onClick={() => navigate('/profile')}>
              {displayName === "" ? (
                <Placeholder animation="glow">
                  <Placeholder xs={4} size="sm" style={{ borderRadius: "10px", minWidth: "60px", minHeight: "20px" }} />
                </Placeholder>
              ) : (
                `Hi, ${displayName.split(" ")[0]}`
              )}
            </Nav.Link>
            <Nav.Link onClick={onLogout}>Logout</Nav.Link>
          </Nav>
        </Navbar.Collapse>
      </Navbar>

      <Container fluid className='d-flex flex-column justify-content-center align-items-center min-vh-100'>
        <Row>
          <h3 className='text-center'>Rooms</h3>
          {rooms.map(room => (
            <Col className='text-center' key={room.id}>
              <div className="p-3 border border-dark rounded shadow-sm">
                <h4>Room: {room.roomName}</h4>
                <p>{room.host}</p>
                <p>Status: {room.isActive ? 'Active 🟢' : 'Inactive 🔴'}</p>
                <p>Users: {room.userCount} / {MAX_USERS}</p>
                <button onClick={() => navigate(`/session/${room.id}`)}
                  disabled={room.userCount >= MAX_USERS}>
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
