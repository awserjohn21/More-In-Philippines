import { useState, useEffect, useCallback } from 'react'
import '../../App.css'
import { Container, Row, Col, Navbar, Nav, Placeholder, Alert, Button } from 'react-bootstrap';
import { Card, CardContent, CardActions, Avatar, Typography, Box, Button as MuiButton } from '@mui/material';
import PersonOutlineIcon from '@mui/icons-material/PersonOutlined';
import { useNavigate, Link } from 'react-router-dom';
import { generateRooms } from '../../components/Utils/RoomUtils';
import { fetchRelays, fetchServers, fetchMetadata, convertToHex } from '../Utils/NostrUtilsGlobal';
import api from '../Utils/apiClient';
import { useTokenState } from '../States/AuthStates';
import { useNostrState } from '../States/NostrStates';
import { clearNamespacedAccountInfo } from '../Utils/AuthContext';
import { clearChatCache } from '../Utils/chatCache';
import { clearMlsStateCache } from '../Utils/mlsStateCache';
import { resetSharedMlsEngine } from '../Utils/mlsEngineShared';
import { stopGlobalMlsInbox } from '../Utils/mlsGlobalInbox';
import { clearConversationIndex } from '../Utils/mlsConversationIndex';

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
    const npub = useTokenState.getState().npub;
    try {
      await api.post(`/api/logout`, {}, { withCredentials: true });
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo("client");
      localStorage.removeItem("accountInfo");
      if (npub) void clearChatCache(npub);
      if (npub) void clearMlsStateCache(npub);
      if (npub) void clearConversationIndex(npub);
      stopGlobalMlsInbox();
      resetSharedMlsEngine();
      navigate("/login");
    } catch (error) {
      console.error("Logout failed:", error);
      useTokenState.getState().clearAccessToken();
      clearNamespacedAccountInfo("client");
      localStorage.removeItem("accountInfo");
      if (npub) void clearChatCache(npub);
      if (npub) void clearMlsStateCache(npub);
      if (npub) void clearConversationIndex(npub);
      stopGlobalMlsInbox();
      resetSharedMlsEngine();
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
            <Nav.Link onClick={() => navigate('/lawyers')}>
              Find a Lawyer
            </Nav.Link>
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

      <Container fluid className='c-home-shell d-flex flex-column justify-content-center align-items-center min-vh-100' style={{ paddingTop: '72px' }}>
        <Row className='c-home-rooms-grid w-100 px-3 align-items-stretch' aria-busy={isRoomsLoading}>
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

          {!isRoomsLoading && !roomsError && [...rooms].sort((a, b) => Number(b.isActive) - Number(a.isActive)).map((room) => {
            const hostText = typeof room.host === 'string' ? room.host : String(room.host ?? 'Unknown Host');
            const isNpubHost = hostText.startsWith('npub1');
            const initials = isNpubHost
              ? '?'
              : hostText.split(' ').filter(Boolean).map((w: string) => w[0]).join('').toUpperCase().slice(0, 2);
            // Distinct avatar colors for visual variety — intentional design palette, not status colors.
            const AVATAR_PALETTE = ['#1e3a5f', '#0f766e', '#6d28d9', '#b45309', '#be123c'];
            const avatarBg = AVATAR_PALETTE[Number(room.id) % AVATAR_PALETTE.length] ?? AVATAR_PALETTE[0];

            return (
              <Col xs={12} md={6} lg={4} className='mb-4 px-2' key={room.id}>
                <Card
                  elevation={0}
                  sx={{
                    borderRadius: 2,
                    border: 1,
                    borderColor: 'divider',
                    borderLeft: '4px solid',
                    borderLeftColor: room.isActive ? 'success.main' : 'divider',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    transition: 'transform 180ms ease, box-shadow 180ms ease',
                    '&:hover': { transform: 'translateY(-3px)', boxShadow: '0 12px 24px rgba(15,23,42,0.10)' },
                    '@keyframes roomCardEnter': {
                      from: { opacity: 0, transform: 'translateY(8px)' },
                      to: { opacity: 1, transform: 'translateY(0)' },
                    },
                    animation: 'roomCardEnter 260ms ease both',
                  }}
                >
                  <CardContent sx={{ flex: 1, p: 2.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2 }}>
                      <Avatar sx={{ bgcolor: avatarBg, width: 44, height: 44, fontSize: '0.9rem', fontWeight: 700, flexShrink: 0 }}>
                        {initials}
                      </Avatar>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography
                          variant='subtitle1'
                          title={hostText}
                          noWrap={!isNpubHost}
                          sx={{
                            fontWeight: 700,
                            color: 'text.primary',
                            lineHeight: 1.25,
                            ...(isNpubHost && { fontFamily: 'monospace', fontSize: '0.78rem', color: 'text.secondary', whiteSpace: 'normal', wordBreak: 'break-all' }),
                          }}
                        >
                          {hostText}
                        </Typography>
                        <Typography variant='caption' color='text.secondary'>
                          Room #{room.roomName}
                        </Typography>
                      </Box>
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                      <Box sx={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        bgcolor: room.isActive ? 'success.main' : 'text.disabled',
                        flexShrink: 0,
                        ...(room.isActive && {
                          '@keyframes livePulse': {
                            '0%': { boxShadow: '0 0 0 0 rgba(22,163,74,0.55)' },
                            '70%': { boxShadow: '0 0 0 6px rgba(22,163,74,0)' },
                            '100%': { boxShadow: '0 0 0 0 rgba(22,163,74,0)' },
                          },
                          animation: 'livePulse 1.8s ease-out infinite',
                        }),
                      }} />
                      <Typography variant='body2' sx={{ fontWeight: 500, color: room.isActive ? 'success.dark' : 'text.disabled' }}>
                        {room.isActive ? 'Active' : 'Inactive'}
                      </Typography>
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <PersonOutlineIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                      <Typography variant='body2' color='text.secondary'>
                        {room.userCount} / {MAX_USERS} in session
                      </Typography>
                    </Box>
                  </CardContent>

                  <CardActions sx={{ px: 2.5, pb: 2.5, pt: 0, justifyContent: 'center' }}>
                    <MuiButton
                      variant={room.isActive ? 'contained' : 'outlined'}
                      disableElevation
                      disabled={room.userCount >= MAX_USERS}
                      onClick={() => navigate(`/session/${room.id}`)}
                      sx={{
                        textTransform: 'none',
                        fontWeight: 600,
                        borderRadius: 2,
                        px: 5,
                        minWidth: 130,
                        ...(room.isActive
                          ? { bgcolor: 'primary.main', '&:hover': { bgcolor: 'primary.dark' } }
                          : { borderColor: 'divider', color: 'text.primary', '&:hover': { borderColor: 'text.disabled' } }),
                      }}
                    >
                      {room.userCount >= MAX_USERS ? 'Full' : 'Join'}
                    </MuiButton>
                  </CardActions>
                </Card>
              </Col>
            );
          })}
        </Row>
      </Container>
    </>
  )
}

export default CHome
