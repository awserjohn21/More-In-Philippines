import { useEffect, useState, useRef } from "react"
import {
  AppBar, Toolbar, Box, Card, CardContent, Typography,
  Button, Badge as MuiBadge, Skeleton, Alert, Container,
} from "@mui/material"
import { useNavigate } from "react-router-dom"
import api from "../Utils/apiClient"
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal"
import { useLoginState, useTokenState } from "../States/AuthStates"
import { clearNamespacedAccountInfo } from "../Utils/AuthContext"
import { showAlert } from "../Utils/AlertContext"
import { clearChatCache } from "../Utils/chatCache"
import { clearMlsStateCache } from "../Utils/mlsStateCache"
import { resetSharedMlsEngine } from "../Utils/mlsEngineShared"
import AppCalendar from "../Calendar/AppCalendar"
import EventDetailModal from "../Calendar/EventDetailModal"
import { calendarEventToEvent } from "../Calendar/types"
import { useHolidays } from "../Calendar/useHolidays"
import { detectUserCountry, toRealUtcDate } from "../Calendar/timezone"
import type { AppCalendarEventClickInfo } from "../Calendar/calendarTypes"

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
    const [pendingBookings, setPendingBookings] = useState<number>(0)
    const [unreadMessages, setUnreadMessages] = useState<number>(
        parseInt(localStorage.getItem("lawyer_unread_messages") || "0", 10)
    )
    const [weekEvents, setWeekEvents] = useState<any[]>([])
    const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? 'PH')
    /** Read-only detail view for a clicked event on the "This Week" card. Null when closed. */
    const [selectedWeekEvent, setSelectedWeekEvent] = useState<{
        title: string
        description: string | null
        start: Date
        end: Date
        status: string
        eventType: 'unavailable' | 'note'
    } | null>(null)

    /** "This Week" is a dashboard summary — events open read-only; editing lives on /lawyer/calendar. */
    const handleWeekEventClick = (info: AppCalendarEventClickInfo) => {
        const status = (info.extendedProps.status as string) || 'unavailable'
        const eventType = (info.extendedProps.event_type as 'unavailable' | 'note') || 'unavailable'
        setSelectedWeekEvent({
            title: info.title || 'Event',
            description:
                (info.extendedProps.description as string | null) ||
                (info.extendedProps.reason as string | null) ||
                null,
            // Fake-local → real UTC, the same boundary conversion the rest of the calendar does.
            start: toRealUtcDate(info.start),
            end: toRealUtcDate(info.end),
            status: status === 'booked' ? 'Booked' : 'Unavailable',
            eventType,
        })
    }

    const [fetchError, setFetchError] = useState<string | null>(null)
    // null while /db_api/user is loading; false blocks dashboard content below with a notice
    // instead — covers an unverified lawyer (is_lawyer=false) who reaches this route directly,
    // since ProtectedRoute's approval check alone can't tell them apart from an approved one.
    const [isLawyer, setIsLawyer] = useState<boolean | null>(null)
    const redirectedRef = useRef(false)

    /** Fetches user, user room, data; polls pending approvals every 30s; redirects to /admin on auth error. */
    useEffect(() => {
        let mounted = true

        const handleCriticalFetchError = (error: any) => {
            const status = error?.response?.status
            // Genuine auth failure: tear down the session and go to login ONCE.
            // Clearing the token is what breaks the /admin ⇄ /admin/dashboard loop —
            // GuestOnlyRoute then sees a guest and renders the login page instead of
            // bouncing back to the dashboard.
            if (status === 401 || status === 403) {
                if (redirectedRef.current) return
                redirectedRef.current = true
                useTokenState.getState().clearAccessToken()
                // Also drop the "lawyer" auth context (not just the token) — otherwise
                // apiClient's response interceptor keeps silently re-minting a fresh
                // access token from the still-valid refresh cookie on every later
                // verify_bearer call, resurrecting this same invalid session and
                // repeating this exact redirect on the next page/route.
                useTokenState.getState().setAuthContext(null)
                clearNamespacedAccountInfo("lawyer")
                showAlert("Your session is no longer valid. Please log in.", "warning")
                navigate("/admin", { replace: true })
                return
            }
            // Other errors (500 / network): surface inline, do NOT navigate (no loop).
            console.error("Failed to load dashboard data", error)
            if (mounted) setFetchError("Could not load your dashboard. Please try again later.")
        }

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
        const fetchPendingBookings = async () => {
            try {
                const resp = await api.get(`/db_api/lawyer_bookings`)
                const list = Array.isArray(resp.data) ? resp.data : []
                const count = list.filter((b: any) => !b.attorney_confirmed).length
                if (mounted) setPendingBookings(count)
            } catch (err) {
                console.warn("Could not fetch booking requests count", err)
            }
        }
        fetchPendingCount()
        fetchPendingBookings()
        const interval = setInterval(() => { fetchPendingCount(); fetchPendingBookings(); }, 30000)

        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`)
                // Fail open (undefined/null -> treated as verified) so a data hiccup doesn't
                // lock out a real approved lawyer; explicit `false` is what blocks the dashboard.
                if (mounted) setIsLawyer(db_result.data.user.is_lawyer !== false)
                const npub = db_result.data.user.npub
                const pubkey = convertToHex(npub)
                const metadata = await fetchMetadata(pubkey as string)
                const md = metadata as any
                db_result.data.user.name = md?.display_name || md?.name || npub
                if (mounted) setName(db_result.data.user.name)
            } catch (error) {
                handleCriticalFetchError(error)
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
                if (mounted) setRoomLoading(false)
                handleCriticalFetchError(error)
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
                if (mounted) setDataLoading(false)
                handleCriticalFetchError(error)
            }
        }

        const fetchWeekEvents = async () => {
            try {
                const result = await api.get(`/db_api/lawyer_unavailable_slots`)
                if (mounted) {
                    setWeekEvents(result.data || [])
                }
            } catch (error) {
                console.warn("Could not fetch calendar events", error)
            }
        }

        fetchData()
        fetchUserRoom()
        fetchUser()
        fetchWeekEvents()
        const roomInterval = setInterval(fetchUserRoom, 5000)

        return () => {
            mounted = false
            clearInterval(interval)
            clearInterval(roomInterval)
        }
    }, [])

    /** Calls logout API and navigates to /admin. */
    const onLogout = async () => {
        const npub = useTokenState.getState().npub
        try {
            await api.post(`/api/logout`, {}, { withCredentials: true })
            useLoginState.getState().clearFormData()
            useTokenState.getState().clearAccessToken()
            useTokenState.getState().setAuthContext(null)
            clearNamespacedAccountInfo("lawyer")
            localStorage.removeItem("accountInfo")
            if (npub) void clearChatCache(npub)
            if (npub) void clearMlsStateCache(npub)
            resetSharedMlsEngine()
            navigate("/admin")
        } catch (error) {
            console.error("Logout failed:", error)
            useLoginState.getState().clearFormData()
            useTokenState.getState().clearAccessToken()
            useTokenState.getState().setAuthContext(null)
            clearNamespacedAccountInfo("lawyer")
            localStorage.removeItem("accountInfo")
            if (npub) void clearChatCache(npub)
            if (npub) void clearMlsStateCache(npub)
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
                        onClick={() => navigate("/admin/bookings")}
                        sx={{ mr: 1 }}
                    >
                        <MuiBadge badgeContent={pendingBookings > 0 ? pendingBookings : null} color="error">
                            Bookings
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
                    <Button
                        color="inherit"
                        onClick={() => navigate("/admin/calendar")}
                        sx={{ mr: 1 }}
                    >
                        Calendar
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

            {isLawyer === false ? (
                <Box sx={{ flex: 1, overflowY: "auto", py: 4 }}>
                    <Container maxWidth="sm">
                        <Alert severity="warning" sx={{ mb: 3 }}>
                            Your account isn't verified as a lawyer yet, so the dashboard isn't available.
                            Complete verification to get access.
                        </Alert>
                        <Button
                            variant="contained"
                            fullWidth
                            onClick={() => navigate("/profile", { state: { openVerificationTab: true } })}
                        >
                            Go to Verification
                        </Button>
                    </Container>
                </Box>
            ) : (
                <>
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
                    {fetchError && (
                        <Alert severity="error" sx={{ mb: 3 }}>{fetchError}</Alert>
                    )}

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

                    {/* This Week Calendar Card */}
                    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)", mt: 3 }}>
                        <CardContent>
                            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                                This Week
                            </Typography>
                            <Box sx={{ height: 400, overflow: 'auto' }}>
                                <AppCalendar
                                    mode="view"
                                    initialView="timeGridWeek"
                                    events={weekEvents.map(calendarEventToEvent)}
                                    holidays={holidays}
                                    onVisibleRangeChange={onVisibleRangeChange}
                                    onEventClick={handleWeekEventClick}
                                />
                            </Box>
                            {selectedWeekEvent && (
                                <EventDetailModal
                                    open
                                    title={selectedWeekEvent.title}
                                    description={selectedWeekEvent.description}
                                    start={selectedWeekEvent.start}
                                    end={selectedWeekEvent.end}
                                    meta={[
                                        {
                                            label: "Type",
                                            value:
                                                selectedWeekEvent.status === "Booked"
                                                    ? "Booked"
                                                    : selectedWeekEvent.eventType === "note"
                                                        ? "Personal Note"
                                                        : "Unavailable",
                                        },
                                        {
                                            // Same fix as the lawyer calendar's own detail modal: `status`
                                            // is booking-machinery ("unavailable" covers both blocking
                                            // slots and non-blocking personal notes), not a user-facing
                                            // label — derive booking impact from event_type instead.
                                            label: "Blocks booking",
                                            value:
                                                selectedWeekEvent.status === "Booked"
                                                    ? "Yes"
                                                    : selectedWeekEvent.eventType === "note"
                                                        ? "No — visible to you only"
                                                        : "Yes",
                                        },
                                    ]}
                                    onClose={() => setSelectedWeekEvent(null)}
                                />
                            )}
                        </CardContent>
                    </Card>

                    {/* Upcoming Bookings Card */}
                    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)", mt: 3 }}>
                        <CardContent>
                            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                                Upcoming Bookings
                            </Typography>
                            {weekEvents.filter((e: any) => e.status === 'booked' && new Date(e.start_time) >= new Date()).slice(0, 5).length > 0 ? (
                                <>
                                    {weekEvents
                                        .filter((e: any) => e.status === 'booked' && new Date(e.start_time) >= new Date())
                                        .sort((a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())
                                        .slice(0, 5)
                                        .map((booking: any, idx: number) => (
                                            <Typography key={idx} variant="body2" sx={{ mb: 1 }}>
                                                {new Date(booking.start_time).toLocaleDateString()} {new Date(booking.start_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                            </Typography>
                                        ))}
                                    <Button
                                        variant="text"
                                        sx={{ mt: 2 }}
                                        onClick={() => navigate("/admin/calendar")}
                                    >
                                        View Full Calendar →
                                    </Button>
                                </>
                            ) : (
                                <Typography variant="body2" color="text.secondary">
                                    No upcoming bookings
                                </Typography>
                            )}
                        </CardContent>
                    </Card>

                    {/* Upcoming Holidays Card */}
                    <Card sx={{ boxShadow: "0 2px 12px rgba(0,0,0,0.06)", mt: 3 }}>
                        <CardContent>
                            <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
                                Upcoming Holidays
                            </Typography>
                            {holidays.filter(h => new Date(h.date) >= new Date()).slice(0, 5).length > 0 ? (
                                <>
                                    {holidays
                                        .filter(h => new Date(h.date) >= new Date())
                                        .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
                                        .slice(0, 5)
                                        .map((holiday: any, idx: number) => (
                                            <Typography key={idx} variant="body2" sx={{ mb: 1 }}>
                                                {new Date(holiday.date).toLocaleDateString()} - {holiday.name}
                                            </Typography>
                                        ))}
                                </>
                            ) : (
                                <Typography variant="body2" color="text.secondary">
                                    No upcoming holidays in the next period
                                </Typography>
                            )}
                        </CardContent>
                    </Card>
                </Container>
            </Box>
                </>
            )}
        </Box>
    )
}

export default AdminMain
