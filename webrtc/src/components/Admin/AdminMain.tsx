import { useEffect, useState } from "react"
import {
  AppBar, Toolbar, Box, Card, CardContent, Typography,
  Button, Badge as MuiBadge, Skeleton, Alert, Container,
} from "@mui/material"
import { useNavigate } from "react-router-dom"
import api from "../Utils/apiClient"
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal"
import { useLoginState, useTokenState } from "../States/AuthStates"
import { clearNamespacedAccountInfo } from "../Utils/AuthContext"
import { clearChatCache } from "../Utils/chatCache"
import { clearMlsStateCache } from "../Utils/mlsStateCache"
import { resetSharedMlsEngine } from "../Utils/mlsEngineShared"
import { startGlobalMlsInbox, stopGlobalMlsInbox } from "../Utils/mlsGlobalInbox"
import { getConversationIndex, clearConversationIndex } from "../Utils/mlsConversationIndex"
import { getNamespacedAccountInfo } from "../Utils/AuthContext"
import { CHAT_TRANSPORT } from "../../config/api"

const MAX_USERS = 5;

/** Admin dashboard: user info, room card (join session), data tickets, pending approvals count, logout. */
const AdminMain = () => {
    const navigate = useNavigate()
    const [name, setName] = useState("")
    const [room, setRoom] = useState<any>(null)
    const [roomLoading, setRoomLoading] = useState(true)
    const [data, setData] = useState<any>(null)
    const [dataLoading, setDataLoading] = useState(true)
    const [pendingApprovals, setPendingApprovals] = useState<number>(0)
    const [unreadMessages, setUnreadMessages] = useState<number>(
        parseInt(localStorage.getItem("lawyer_unread_messages") || "0", 10)
    )

    /** Fetches user, user room, data; polls pending approvals every 30s; redirects to /admin on auth error. */
    useEffect(() => {
        let mounted = true

        const fetchPendingCount = async () => {
            try {
                const resp = await api.get(`/db_api/approvals`)
                const list = Array.isArray(resp.data) ? resp.data : resp.data?.approvals || []
                const count = list.filter((a: any) => a.status !== "approved" && a.status !== "rejected").length
                if (mounted) setPendingApprovals(count)
            } catch (err) {
                console.warn("Could not fetch approvals count", err)
            }
        }
        fetchPendingCount()
        const interval = setInterval(fetchPendingCount, 30000)

        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`)
                const npub = db_result.data.user.npub
                const pubkey = convertToHex(npub)
                const metadata = await fetchMetadata(pubkey as string)
                const md = metadata as any
                db_result.data.user.name = md?.display_name || md?.name || npub
                if (mounted) setName(db_result.data.user.name)
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin")
            }
        }

        const fetchUserRoom = async () => {
            try {
                const room_result = await api.get(`/db_api/user_room`)
                const npub = room_result.data.room_name
                const pubkey = convertToHex(npub)
                const metadata = await fetchMetadata(pubkey as string)
                const md = metadata as any
                room_result.data.host = md?.display_name || md?.name || npub
                if (mounted) {
                    setRoom(room_result.data)
                    setRoomLoading(false)
                }
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin")
            }
        }

        const fetchData = async () => {
            try {
                const data_result = await api.get(`/db_api/data`)
                if (mounted) {
                    setData(data_result.data)
                    setDataLoading(false)
                }
            } catch (error) {
                console.error("Not Authenticated", error)
                navigate("/admin")
            }
        }

        fetchData()
        fetchUserRoom()
        fetchUser()
        const roomInterval = setInterval(fetchUserRoom, 5000)

        return () => {
            mounted = false
            clearInterval(interval)
            clearInterval(roomInterval)
        }
    }, [])

    /**
     * MLS messages never touch the backend (client-side E2E over Nostr
     * relays, per product requirement -- no message content in the backend
     * DB), so the unread badge for that transport can't come from the
     * `/db_api`-style polling above. Starts the persistent global inbox once
     * per session and polls the local IndexedDB index it fills in (AD-65 M7).
     */
    useEffect(() => {
        if (CHAT_TRANSPORT !== "mls") return
        const nsec = getNamespacedAccountInfo("lawyer").nsec as string | undefined
        if (!nsec) return
        const npub = useTokenState.getState().npub
        if (!npub) return

        let mounted = true
        void startGlobalMlsInbox(nsec, npub)

        const pollUnread = async () => {
            const index = await getConversationIndex(npub)
            const total = index.reduce((sum, c) => sum + c.unreadCount, 0)
            if (mounted) setUnreadMessages(total)
        }
        pollUnread()
        const mlsInterval = setInterval(pollUnread, 5000)

        return () => {
            mounted = false
            clearInterval(mlsInterval)
        }
    }, [])

    /** Calls logout API and navigates to /admin. */
    const onLogout = async () => {
        const npub = useTokenState.getState().npub
        try {
            await api.post(`/api/logout`, {}, { withCredentials: true })
            useLoginState.getState().clearFormData()
            useTokenState.getState().clearAccessToken()
            clearNamespacedAccountInfo("lawyer")
            localStorage.removeItem("accountInfo")
            if (npub) void clearChatCache(npub)
            if (npub) void clearMlsStateCache(npub)
            if (npub) void clearConversationIndex(npub)
            stopGlobalMlsInbox()
            resetSharedMlsEngine()
            navigate("/admin")
        } catch (error) {
            console.error("Logout failed:", error)
            useLoginState.getState().clearFormData()
            useTokenState.getState().clearAccessToken()
            clearNamespacedAccountInfo("lawyer")
            localStorage.removeItem("accountInfo")
            if (npub) void clearChatCache(npub)
            if (npub) void clearMlsStateCache(npub)
            if (npub) void clearConversationIndex(npub)
            stopGlobalMlsInbox()
            resetSharedMlsEngine()
            navigate("/admin")
        }
    }

    return (
        <Box sx={{ minHeight: "100vh", bgcolor: "grey.50", display: "flex", flexDirection: "column" }}>
            {/* AppBar */}
            <AppBar position="sticky" color="default" elevation={1}>
                <Toolbar>
                    <Typography variant="h6" sx={{ fontWeight: 700, flexGrow: 1 }}>
                        Auto Drafter — Lawyer
                    </Typography>
                    <Button
                        color="inherit"
                        onClick={() => navigate("/admin/approvals")}
                        sx={{ mr: 1 }}
                    >
                        <MuiBadge badgeContent={pendingApprovals > 0 ? pendingApprovals : null} color="error">
                            Approvals
                        </MuiBadge>
                    </Button>
                    <Button
                        color="inherit"
                        onClick={() => { setUnreadMessages(0); navigate("/admin/messages"); }}
                        sx={{ mr: 1 }}
                    >
                        <MuiBadge badgeContent={unreadMessages > 0 ? unreadMessages : null} color="primary">
                            Messages
                        </MuiBadge>
                    </Button>
                    <Button color="inherit" onClick={() => navigate("/lawyer/screening")} sx={{ mr: 1 }}>
                        Certificate Screening
                    </Button>
                    <Button color="inherit" onClick={() => navigate("/profile")} sx={{ mr: 1 }}>
                        Profile
                    </Button>
                    <Button color="inherit" onClick={onLogout}>
                        Logout
                    </Button>
                </Toolbar>
            </AppBar>

            {/* Data tickets — horizontal scroll row */}
            {!dataLoading && data && data.length > 0 && (
                <Box
                    sx={{
                        display: "flex",
                        overflowX: "auto",
                        gap: 2,
                        px: 2,
                        py: 2,
                        bgcolor: "background.paper",
                        borderBottom: "1px solid",
                        borderColor: "divider",
                    }}
                >
                    {data.map((item: any, index: number) => (
                        <Card
                            key={index}
                            sx={{
                                minWidth: 240,
                                flex: "0 0 auto",
                                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                            }}
                        >
                            <CardContent>
                                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                                    {item.ticket_number}
                                </Typography>
                                <Typography variant="body2" color="text.secondary">{item.name}</Typography>
                                <Typography variant="body2" color="text.secondary">{item.description}</Typography>
                                <Typography variant="caption" color="text.secondary">{item.created_at}</Typography>
                            </CardContent>
                        </Card>
                    ))}
                </Box>
            )}
            {dataLoading && (
                <Box sx={{ display: "flex", gap: 2, px: 2, py: 2, bgcolor: "background.paper", borderBottom: "1px solid", borderColor: "divider" }}>
                    {[0, 1, 2].map((i) => (
                        <Card key={i} sx={{ minWidth: 240, flex: "0 0 auto", boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                            <CardContent>
                                <Skeleton variant="text" width="50%" height={22} />
                                <Skeleton variant="text" width="80%" />
                                <Skeleton variant="text" width="70%" />
                                <Skeleton variant="text" width="40%" />
                            </CardContent>
                        </Card>
                    ))}
                </Box>
            )}

            {/* Main content */}
            <Box sx={{ flex: 1, overflowY: "auto", py: 4 }}>
                <Container maxWidth="sm">
                    <Typography variant="h5" sx={{ fontWeight: 600, mb: 3 }}>
                        Welcome, {name || <Skeleton component="span" width={120} sx={{ display: "inline-block" }} />}
                    </Typography>

                    {/* Room card — 4-branch state machine */}
                    {roomLoading ? (
                        <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)", mb: 3 }}>
                            <CardContent>
                                <Skeleton variant="text" width="40%" height={28} sx={{ mb: 1 }} />
                                <Skeleton variant="text" width="60%" />
                                <Skeleton variant="text" width="30%" />
                                <Skeleton variant="rectangular" height={44} sx={{ mt: 2, borderRadius: 1 }} />
                            </CardContent>
                        </Card>
                    ) : !room ? (
                        <Alert severity="info" sx={{ mb: 3 }}>No room assigned yet.</Alert>
                    ) : (
                        <Card
                            sx={{
                                boxShadow: "0 2px 12px rgba(0,0,0,0.06)",
                                borderLeft: "4px solid",
                                borderColor: room.active ? "success.main" : "text.disabled",
                                mb: 3,
                            }}
                        >
                            <CardContent>
                                <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
                                    <Box
                                        sx={{
                                            width: 8,
                                            height: 8,
                                            borderRadius: "50%",
                                            flexShrink: 0,
                                            bgcolor: room.active ? "success.main" : "text.disabled",
                                            ...(room.active && {
                                                "@keyframes livePulse": {
                                                    "0%": { boxShadow: "0 0 0 0 rgba(22,163,74,0.55)" },
                                                    "70%": { boxShadow: "0 0 0 6px rgba(22,163,74,0)" },
                                                    "100%": { boxShadow: "0 0 0 0 rgba(22,163,74,0)" },
                                                },
                                                animation: "livePulse 1.8s ease-out infinite",
                                                "@media (prefers-reduced-motion: reduce)": {
                                                    animation: "none",
                                                },
                                            }),
                                        }}
                                    />
                                    <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                                        Room: {room.room_id}
                                    </Typography>
                                    <Typography variant="body2" color={room.active ? "success.dark" : "text.disabled"} sx={{ ml: "auto" }}>
                                        {room.active ? "Active" : "Inactive"}
                                    </Typography>
                                </Box>
                                <Typography variant="body2" color="text.secondary">{room.host}</Typography>
                                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                                    Users: {room.user_count} / {MAX_USERS}
                                </Typography>
                                <Button
                                    variant={room.user_count >= MAX_USERS ? "outlined" : "contained"}
                                    size="large"
                                    fullWidth
                                    disabled={room.user_count >= MAX_USERS}
                                    onClick={() => navigate(`/session/${room.room_id.toString()}?role=admin`)}
                                    sx={{ mt: 2 }}
                                >
                                    {room.user_count >= MAX_USERS ? "Full" : "Join Session"}
                                </Button>
                            </CardContent>
                        </Card>
                    )}

                    {/* Certificate of Indigency Screening card */}
                    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)" }}>
                        <CardContent>
                            <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
                                Certificate of Indigency Screening
                            </Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                                Open the lawyer review queue to validate pending Certificate of Indigency submissions.
                            </Typography>
                            <Button
                                variant="outlined"
                                size="large"
                                fullWidth
                                onClick={() => navigate("/lawyer/screening")}
                            >
                                Open Screening Queue
                            </Button>
                        </CardContent>
                    </Card>
                </Container>
            </Box>
        </Box>
    )
}

export default AdminMain
