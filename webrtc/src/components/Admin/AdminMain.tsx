import { useEffect, useState } from "react"
import { Container, Row, Col, Card, Navbar, Nav, Button, Badge } from "react-bootstrap"
import { useNavigate } from "react-router-dom"
import api from "../Utils/apiClient"
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal"
import { useLoginState, useTokenState } from "../States/AuthStates"
import { clearNamespacedAccountInfo } from "../Utils/AuthContext";


const MAX_USERS = 5;

/** Admin dashboard: user info, room card (join session), data tickets, pending approvals count, logout. */
const AdminMain = () => {
    const navigate = useNavigate()
    /** State for the user's display name (from Nostr metadata). */
    const [name, setName] = useState("");
    /** State for the administrator's room information. */
    const [room, setRoom] = useState<any>(null);
    /** State for the fetched ticket/data records. */
    const [data, setData] = useState<any>(null);
    /** State for the count of pending lawyer approvals. */
    const [pendingApprovals, setPendingApprovals] = useState<number>(0);

    /** Fetches user, user room, data; polls pending approvals every 30s; redirects to /admin on auth error. */
    useEffect(() => {
        // fetch pending approvals count and poll every 30s
        let mounted = true;
        /** Fetches approvals list and sets count of non-approved/rejected. */
        const fetchPendingCount = async () => {
            try {
                const resp = await api.get(`/db_api/approvals`);
                const list = Array.isArray(resp.data) ? resp.data : resp.data?.approvals || [];
                // count items that are not approved/rejected (assumed pending)
                const count = list.filter((a: any) => a.status !== 'approved' && a.status !== 'rejected').length;
                if (mounted) setPendingApprovals(count);
            } catch (err) {
                console.warn('Could not fetch approvals count', err);
            }
        };
        fetchPendingCount();
        const interval = setInterval(fetchPendingCount, 30000);
        /** Fetches current user and display name from Nostr metadata. */
        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`);
                console.log("db_user", db_result.data);

                const npub = db_result.data.user.npub;
                const pubkey = convertToHex(npub);
                const metadata = await fetchMetadata(pubkey as string);
                const md = metadata as any;
                console.log("md", md);
                db_result.data.user.name = md?.display_name || md?.name || npub;
                setName(db_result.data.user.name);

            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }

        /** Fetches user's room and host metadata. */
        const fetchUserRoom = async () => {
            try {
                const room_result = await api.get(`/db_api/user_room`)
                console.log("room_result", room_result.data);

                const npub = room_result.data.room_name;
                const pubkey = convertToHex(npub);
                const metadata = await fetchMetadata(pubkey as string);
                const md = metadata as any;
                console.log("md", md);
                room_result.data.host = md?.display_name || md?.name || npub;

                setRoom(room_result.data,);
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }

        /** Fetches ticket/data list from the database. */
        const fecthData = async () => {
            try {
                const data_result = await api.get(`/db_api/data`)
                console.log("data_tickets", data_result.data);
                setData(data_result.data);
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin");
            }
        }
        fecthData();
        fetchUserRoom();
        fetchUser();
        const roomInterval = setInterval(fetchUserRoom, 5000);
        return () => {
            mounted = false;
            clearInterval(interval);
            clearInterval(roomInterval);
        };
    }, []);

    /** Calls logout API and navigates to /admin. */
    const onLogout = async () => {
        try {
            // logout uses the refresh cookie on the server side so keep withCredentials here
            await api.post(`/api/logout`, {}, { withCredentials: true });
            useLoginState.getState().clearFormData();
            useTokenState.getState().clearAccessToken();
            clearNamespacedAccountInfo("lawyer");
            localStorage.removeItem("accountInfo");
            navigate("/admin");
        } catch (error) {
            console.error("Logout failed:", error);
            useLoginState.getState().clearFormData();
            useTokenState.getState().clearAccessToken();
            clearNamespacedAccountInfo("lawyer");
            localStorage.removeItem("accountInfo");
            navigate("/admin");
        }
    };


    return (
        <div style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
            {/* Sticky Navbar */}
            <Navbar bg="dark" variant="dark" expand="lg" sticky="top">
                <Container fluid>
                    <Navbar.Brand>Auto Drafter - Lawyer</Navbar.Brand>
                    <Nav className="ms-auto">
                        <Nav.Link onClick={() => navigate('/admin/approvals')}>
                            Approvals
                            {pendingApprovals > 0 && (
                                <Badge bg="danger" className="ms-2">{pendingApprovals}</Badge>
                            )}
                        </Nav.Link>
                        <Nav.Link onClick={() => navigate('/lawyer/screening')}>
                            Certificate Screening
                        </Nav.Link>
                        <Nav.Link onClick={() => navigate('/profile')}>Profile</Nav.Link>
                        <Nav.Link onClick={onLogout}>Logout</Nav.Link>
                    </Nav>
                </Container>
            </Navbar>

            {/* Horizontal scrollable card container */}
            <div
                style={{
                    display: 'flex',
                    overflowX: 'auto',
                    gap: '1rem',
                    paddingBottom: '1rem',
                    paddingRight: '1rem',
                }}
            >
                {data?.map((item: any, index: number) => (
                    <Card key={index} style={{ minWidth: '18rem', flex: '0 0 auto' }} className="shadow-sm text-center">
                        <Card.Body>
                            <Card.Title>{item.ticket_number}</Card.Title>
                            <Card.Text>{item.name}</Card.Text>
                            <Card.Text>{item.description}</Card.Text>
                            <Card.Text>{item.created_at}</Card.Text>
                        </Card.Body>
                    </Card>
                ))}
            </div>

            {/* Scrollable Content */}
            <div style={{ flex: 1, overflowY: 'auto' }}>
                <Container className="py-4">
                    <Row className="justify-content-center">
                        <Col md={8}>
                            <h1 className="mb-4">Welcome, {name}</h1>
                            {room ? (
                                <div className="p-3 border border-dark rounded shadow-sm mb-4" key={room.room_id}>
                                    <h4>Room: {room.room_id}</h4>
                                    <p>{room.host}</p>
                                    <p>Status: {room.active ? 'Active 🟢' : 'Inactive 🔴'}</p>
                                    <p>Users: {room.user_count} / {MAX_USERS}</p>
                                    <Button
                                        onClick={() => navigate(`/session/${room.room_id.toString()}?role=admin`)}
                                        disabled={room.user_count >= MAX_USERS}
                                    >
                                        {room.user_count >= MAX_USERS ? 'Full' : 'Join'}
                                    </Button>
                                </div>
                            ) : (
                                <p>Loading room info...</p>
                            )}

                            <Card className="shadow-sm">
                                <Card.Body>
                                    <Card.Title>Certificate of Indigency Screening</Card.Title>
                                    <Card.Text>
                                        Open the lawyer review queue to validate pending Certificate of Indigency submissions.
                                    </Card.Text>
                                    <Button variant="outline-primary" onClick={() => navigate('/lawyer/screening')}>
                                        Open Screening Queue
                                    </Button>
                                </Card.Body>
                            </Card>

                        </Col>
                    </Row>
                </Container>
            </div>
        </div>
    )
}

export default AdminMain