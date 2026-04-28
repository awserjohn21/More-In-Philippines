import { useState, useEffect, useCallback } from 'react'
import '../../App.css'
import { Container, Row, Col, Navbar, Nav, Placeholder, Alert, Button } from 'react-bootstrap';
import { useNavigate, Link } from 'react-router-dom';
import { generateRooms } from '../../components/Utils/RoomUtils';
import { fetchRelays, fetchServers, fetchMetadata, convertToHex } from '../Utils/NostrUtilsGlobal';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { useNostrState } from '../States/NostrStates';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';

const MAX_USERS = 5;

/** Client home: lists rooms (from API + Nostr metadata), relays/servers in store, join session, logout. */
function CHome() {
  /** State for the list of available rooms enriched with host metadata. */
  const [rooms, setRooms] = useState<any[]>([])
  const [isRoomsLoading, setIsRoomsLoading] = useState<boolean>(true);
  const [roomsError, setRoomsError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string>("");
  const navigate = useNavigate();

  interface LoadRoomsOptions {
    showLoading?: boolean;
    clearError?: boolean;
  }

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
  const loadRooms = useCallback(async ({ showLoading = true, clearError = true }: LoadRoomsOptions = {}) => {
    if (showLoading) {
      setIsRoomsLoading(true);
    }
    if (clearError) {
      setRoomsError(null);
    }

    const t0 = performance.now();

    try {
      const cachedRelays: string[] = JSON.parse(localStorage.getItem('relays') ?? '[]');
      const cachedServers: string[] = JSON.parse(localStorage.getItem('servers') ?? '[]');

      if (cachedRelays.length > 0) {
        useNostrState.getState().setRelays(cachedRelays);
        useNostrState.getState().setServers(cachedServers);
        console.log('[rooms] relay cache hit — skipped Nostr fetch');
      } else {
        const [relays, servers] = await Promise.all([fetchRelays(), fetchServers()]);
        useNostrState.getState().setRelays(relays);
        useNostrState.getState().setServers(servers);
        console.log(`[rooms] Nostr fetch done in ${(performance.now() - t0).toFixed(0)}ms`);
      }

      await generateRooms(setRooms);
      console.log(`[rooms] total load time: ${(performance.now() - t0).toFixed(0)}ms`);
      // Always clear the error on success — background polls can self-heal the UI.
      setRoomsError(null);
    } catch (error) {
      console.error("Unexpected error generating rooms:", error);
      if (showLoading) {
        setRoomsError("We could not load rooms right now. Please try again.");
      }
    } finally {
      if (showLoading) {
        setIsRoomsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    loadRooms();

    // Keep room occupancy fresh so "Full" state reflects live call presence.
    const interval = window.setInterval(() => {
      void loadRooms({ showLoading: false, clearError: false });
    }, 5000);

    return () => {
      window.clearInterval(interval);
    };
  }, [loadRooms]);


  /** Calls logout API and navigates to /. */
  const onLogout = async () => {
    try {
      await api.post(`/api/logout`, {}, { withCredentials: true });
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo("client");
      localStorage.removeItem("accountInfo");
      navigate("/login");
    } catch (error) {
      console.error("Logout failed:", error);
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo("client");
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
            <Nav.Link onClick={() => navigate('/screening/certificate-indigency')}>
              Certificate Screening
            </Nav.Link>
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

      <Container fluid className='c-home-shell d-flex flex-column justify-content-center align-items-center min-vh-100'>
        <Row className='c-home-rooms-grid w-100 px-3' aria-busy={isRoomsLoading}>
          <h3 className='c-home-rooms-title text-center'>Rooms</h3>
          {isRoomsLoading && (
            <>
              <p className='text-center text-muted mb-4 c-home-rooms-status' role='status' aria-live='polite'>Loading rooms...</p>
              {[1, 2, 3].map((skeletonId) => (
                <Col xs={12} md={6} lg={4} className='text-center mb-4' key={`room-skeleton-${skeletonId}`}>
                  <div className='c-home-room-card c-home-room-card--skeleton p-3 border rounded shadow-sm'>
                    <Placeholder as='h4' animation='glow'>
                      <Placeholder xs={6} />
                    </Placeholder>
                    <Placeholder animation='glow'>
                      <Placeholder xs={8} />
                    </Placeholder>
                    <Placeholder animation='glow'>
                      <Placeholder xs={7} />
                    </Placeholder>
                    <Placeholder animation='glow' className='mb-3'>
                      <Placeholder xs={5} />
                    </Placeholder>
                    <Placeholder.Button variant='secondary' xs={4} aria-hidden='true' />
                  </div>
                </Col>
              ))}
            </>
          )}

          {!isRoomsLoading && roomsError && (
            <Col xs={12} md={8} lg={6} className='mx-auto'>
              <Alert variant='warning' className='text-center c-home-feedback-card'>
                <p className='mb-2'>{roomsError}</p>
                <p className='text-muted small mb-2'>Retrying automatically&hellip;</p>
                <Button variant='outline-dark' size='sm' onClick={() => void loadRooms()}>Retry now</Button>
                <div className='c-home-retry-bar' aria-hidden='true' />
              </Alert>
            </Col>
          )}

          {!isRoomsLoading && !roomsError && rooms.length === 0 && (
            <Col xs={12} md={8} lg={6} className='mx-auto text-center'>
              <div className='c-home-feedback-card p-4 border rounded shadow-sm'>
                <h5 className='mb-2'>No rooms available yet</h5>
                <p className='text-muted mb-3'>Check back in a moment or refresh to try again.</p>
                <Button variant='outline-dark' size='sm' onClick={() => void loadRooms()}>Refresh</Button>
              </div>
            </Col>
          )}

          {!isRoomsLoading && !roomsError && rooms.map((room) => {
            const hostText = typeof room.host === 'string' ? room.host : String(room.host ?? 'Unknown Host');
            const isNpubHost = hostText.startsWith('npub1');

            return (
              <Col xs={12} md={6} lg={4} className='text-center mb-4' key={room.id}>
                <div className='c-home-room-card p-3 border rounded shadow-sm'>
                  <h4 className='c-home-room-title'>Room: {room.roomName}</h4>
                  <p
                    className={isNpubHost ? 'c-home-room-host c-home-room-host--npub' : 'c-home-room-host'}
                    title={hostText}
                  >
                    {hostText}
                  </p>
                  <p className='c-home-room-meta'>
                    Status:
                    <span className={room.isActive ? 'c-home-status-chip c-home-status-chip--active' : 'c-home-status-chip c-home-status-chip--inactive'}>
                      {room.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </p>
                  <p className='c-home-room-meta'>Users: {room.userCount} / {MAX_USERS}</p>
                  <Button className='c-home-room-join-btn' variant='dark' onClick={() => navigate(`/session/${room.id}`)}
                    disabled={room.userCount >= MAX_USERS}>
                    {room.userCount >= MAX_USERS ? 'Full' : 'Join'}
                  </Button>
                </div>
              </Col>
            );
          })}
        </Row>
      </Container>
    </>
  )
}

export default CHome
