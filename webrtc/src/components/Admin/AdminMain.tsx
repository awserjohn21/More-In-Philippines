// The lawyer's Requests home tab: greeting, the room where a waiting client can join, the week's
// agenda, and the list of booking and reschedule requests waiting for the lawyer to answer.
//
// This runs when a lawyer opens the home dashboard, and again every 30 seconds while it stays open.
// It goes wrong as: the requests list stays empty or says "No client is waiting right now." even
// though a client booked (the booking list failed to load and the failure was only logged), a
// request that stays in the list after the lawyer answered it, a reschedule request that is missing,
// no room assigned ("No room assigned yet."), or the notice "Your account isn't verified as a lawyer
// yet, so the dashboard isn't available." for an account that is still pending approval.

import { useEffect, useState, useRef } from "react"
import {
  Box, Card, CardContent, Typography,
  Button, Skeleton, Alert, Container, Chip,
} from "@mui/material"
import { useEmbedSheet } from '../Routes/EmbedSheet'
import { useAppNavigate } from "../../hooks/useAppNavigate"
// The axios module, not the `api` instance below: `isAxiosError` is a static on the default
// export and is not copied onto instances from `axios.create()`. Matches how PaymentModal, the
// badge pages and apiClient itself narrow errors.
import axios from "axios"
import api from "../Utils/apiClient"
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal"
import { useTokenState } from "../States/AuthStates"
import { clearNamespacedAccountInfo } from "../Utils/AuthContext"
import { showAlert } from "../Utils/AlertContext"
import { AccentCard, StatusChip } from "../Utils/LawyerPrimitives"
import JoinSessionPreview, { readAlwaysShowPreference } from "../Video/JoinSessionPreview"
import BookingActionButtons from "./Calendar/BookingActionButtons"
import RescheduleActionButtons from "./Calendar/RescheduleActionButtons"
// Type-only imports (erased at compile time, no runtime dependency added). Both endpoints below
// are already modelled elsewhere, and this payload is copied in four files as it is — reusing
// beats adding a fifth partial copy.
import type { RoomRow } from "../Utils/RoomUtils"
import type { BookingResponse } from "./Calendar/LawyerCalendar"
import { alpha } from "@mui/material/styles";

const MAX_USERS = 5;

interface LawyerBooking {
  id: number;
  client_id: number | null;
  client_npub: string | null;
  start_time: string;
  end_time: string;
  status: string;
  reason: string | null;
  attorney_confirmed: boolean;
  created_at: string | null;
}

interface RescheduleRequest {
  id: number;
  slot_id: number;
  client_id: number | null;
  client_npub: string | null;
  current_start_time: string;
  current_end_time: string;
  requested_start_time: string;
  requested_end_time: string;
  reason: string | null;
  created_at: string;
}

/** Tagged union merging booking-confirmation and reschedule requests into one
 *  chronologically-sorted queue for the Requests rail — see RequestsRail below. */
type RequestItem =
  | { kind: 'booking'; data: LawyerBooking }
  | { kind: 'reschedule'; data: RescheduleRequest };

/**
 * The room this lawyer hosts, from `GET /db_api/user_room`. `host` is not on the wire — the
 * fetch resolves it from Nostr and assigns it onto the response before this is stored, so the
 * state type has to carry it even though the backend never sends it.
 */
type UserRoom = RoomRow & { host: string };

/**
 * One notice from `GET /db_api/data` — Rust `DataInfo`. Everything but `id` is `Option` there,
 * and nothing is skipped on serialize, so every one of these arrives as an explicit null rather
 * than being absent.
 */
interface DataRecord {
  id: number;
  ticket_number: number | null;
  name: string | null;
  description: string | null;
  docs: string | null;
  image: string | null;
  lawyer_id: number | null;
  created_at: string | null;
}

function fmtDateTime(dt: string): string {
  const d = new Date(dt);
  return isNaN(d.getTime()) ? dt : d.toLocaleString();
}

/*
  An npub is one unbreakable 63-character word. Shown whole as a name, it made
  the dashboard wider than a phone, so the page panned sideways inside Vision
  Drafter's in-app browser. Same shape as Browse attorneys: npub1cmq...poltr.
*/
function shortNpub(value: string): string {
    return value.startsWith("npub1") && value.length > 20 ? `${value.slice(0, 8)}...${value.slice(-5)}` : value
}

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

// Shows the lawyer's home dashboard and the requests waiting on them. The requests list reloads
// by itself every 30 seconds; if it stays empty after a client booked, the request to load the
// bookings failed.
/** Lawyer Home tab: greeting/clock, real-data stat tiles, up-next (static room), agenda, requests rail. */
const AdminMain = () => {
    const navigate = useAppNavigate()
    const sheet = useEmbedSheet()
    const [name, setName] = useState("")
    const [room, setRoom] = useState<UserRoom | null>(null)
    const [roomLoading, setRoomLoading] = useState(true)
    // Named `data`, but it is the notices list — `null` until the first fetch resolves.
    const [data, setData] = useState<DataRecord[] | null>(null)
    const [dataLoading, setDataLoading] = useState(true)
    const [weekEvents, setWeekEvents] = useState<BookingResponse[]>([])
    const [now, setNow] = useState(() => new Date())
    const [requests, setRequests] = useState<LawyerBooking[]>([])
    const [requestsLoading, setRequestsLoading] = useState(true)
    const [rescheduleRequests, setRescheduleRequests] = useState<RescheduleRequest[]>([])
    const [clientNames, setClientNames] = useState<Record<number, string>>({})
    // Set by handleCriticalFetchError but not rendered: the Phase D Home-tab rebuild
    // replaced the inline error banner main used to show. Kept so the handler's
    // non-auth error path still has somewhere to go; surfacing it again is a follow-up.
    const [, setFetchError] = useState<string | null>(null)
    // null while /db_api/user is loading; false blocks dashboard content below with a notice
    // instead — covers an unverified lawyer (role is not "lawyer") who reaches this route directly,
    // since ProtectedRoute's approval check alone can't tell them apart from an approved one.
    const [isLawyer, setIsLawyer] = useState<boolean | null>(null)
    const redirectedRef = useRef(false)
    const [previewOpen, setPreviewOpen] = useState(false)

    useEffect(() => {
        const tick = setInterval(() => setNow(new Date()), 1000)
        return () => clearInterval(tick)
    }, [])

    /** Fetches user, user room, data, week events, and pending booking requests; polls requests every 30s. */
    useEffect(() => {
        let mounted = true

        const handleCriticalFetchError = (error: unknown) => {
            // The one thing this branches on is the HTTP status, which neither `extractApiError`
            // nor `extractApiErrorCode` exposes — so it narrows through axios directly, the same
            // idiom used in PaymentModal and the badge pages.
            const status = axios.isAxiosError(error) ? error.response?.status : undefined
            // Genuine auth failure: tear down the session and go to login ONCE.
            // Clearing the token is what breaks the /admin ⇄ /admin/dashboard loop —
            // GuestOnlyRoute then sees a guest and renders the login page instead of
            // bouncing back to the dashboard.
            if (status === 401 || status === 403) {
                if (redirectedRef.current) return
                redirectedRef.current = true
                useTokenState.getState().clearAccessToken()
                clearNamespacedAccountInfo("lawyer")
                showAlert("Your session is no longer valid. Please log in.", "warning")
                navigate("/admin", { replace: true })
                return
            }
            // Other errors (500 / network): surface inline, do NOT navigate (no loop).
            console.error("Failed to load dashboard data", error)
            if (mounted) setFetchError("Could not load your dashboard. Please try again later.")
        }

        const fetchRequests = async () => {
            try {
                const { data: list } = await api.get<LawyerBooking[]>('/db_api/lawyer_bookings')
                const pending = Array.isArray(list) ? list.filter((b) => !b.attorney_confirmed) : []
                if (mounted) {
                    setRequests(pending)
                    setRequestsLoading(false)
                }
                for (const b of pending) {
                    // Bound to consts before the closure: narrowing a *property* does not survive
                    // into an async callback (the compiler cannot prove `b` was not reassigned), so
                    // reading `b.client_npub` inside `.then` would still be `string | null` and the
                    // resolved name could be null. Consts keep the guard and drop two casts.
                    const clientId = b.client_id
                    const clientNpub = b.client_npub
                    if (clientId != null && clientNpub) {
                        fetchMetadata(convertToHex(clientNpub) as string)
                            .then((meta) => {
                                const clientName = meta?.display_name || meta?.name || clientNpub
                                if (mounted) setClientNames((prev) => ({ ...prev, [clientId]: clientName }))
                            })
                            .catch(() => {})
                    }
                }
            } catch (err) {
                console.warn("Could not fetch booking requests", err)
                if (mounted) setRequestsLoading(false)
            }
        }
        const fetchRescheduleRequests = async () => {
            try {
                const { data: list } = await api.get<RescheduleRequest[]>('/db_api/lawyer_bookings/reschedule_requests')
                if (mounted) setRescheduleRequests(Array.isArray(list) ? list : [])
                for (const r of Array.isArray(list) ? list : []) {
                    // Hoisted for the same reason as the booking-requests block above:
                    // narrowing does not survive into the .then closure, so without the
                    // consts the fallback is `string | null` against a Record<number, string>.
                    const clientId = r.client_id
                    const clientNpub = r.client_npub
                    if (clientId != null && clientNpub) {
                        fetchMetadata(convertToHex(clientNpub) as string)
                            .then((meta) => {
                                const clientName = meta?.display_name || meta?.name || clientNpub
                                if (mounted) setClientNames((prev) => ({ ...prev, [clientId]: clientName }))
                            })
                            .catch(() => {})
                    }
                }
            } catch (err) {
                console.warn("Could not fetch reschedule requests", err)
            }
        }

        fetchRequests()
        fetchRescheduleRequests()
        const interval = setInterval(() => { fetchRequests(); fetchRescheduleRequests() }, 30000)

        const fetchUser = async () => {
            try {
                const db_result = await api.get(`/db_api/user`)
                const npub = db_result.data.user.npub
                const pubkey = convertToHex(npub)
                const metadata = await fetchMetadata(pubkey as string)
                db_result.data.user.name = metadata?.display_name || metadata?.name || shortNpub(npub)
                if (mounted) setName(db_result.data.user.name)
                // Fail open (missing role -> verified) so a data hiccup can't lock out a
                // real approved lawyer; only an explicit non-lawyer role blocks the dashboard.
                const role = db_result.data.user.role
                if (mounted) setIsLawyer(role == null || role === "lawyer")
            } catch (error) {
                handleCriticalFetchError(error)
            }
        }

        const fetchUserRoom = async () => {
            try {
                const room_result = await api.get<RoomRow>(`/db_api/user_room`)
                const npub = room_result.data.room_name
                const pubkey = convertToHex(npub)
                const metadata = await fetchMetadata(pubkey as string)
                // Built as a new object rather than assigned onto the response: `host` is not a
                // wire field, and typing the response means it cannot be bolted on afterwards.
                const host = metadata?.display_name || metadata?.name || npub
                if (mounted) {
                    setRoom({ ...room_result.data, host })
                    setRoomLoading(false)
                }
            } catch (error) {
                if (mounted) setRoomLoading(false)
                handleCriticalFetchError(error)
            }
        }

        const fetchData = async () => {
            try {
                const data_result = await api.get<DataRecord[]>(`/db_api/data`)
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
                const result = await api.get<BookingResponse[]>(`/db_api/lawyer_unavailable_slots`)
                if (mounted) {
                    setWeekEvents(Array.isArray(result.data) ? result.data : [])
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
        // Without this, a booking cancelled by the client after the Home tab loaded stays
        // stuck showing "Upcoming" here forever — weekEvents was only ever fetched once on
        // mount. Same 30s cadence as fetchRequests/fetchRescheduleRequests below.
        const weekEventsInterval = setInterval(fetchWeekEvents, 30000)

        return () => {
            mounted = false
            clearInterval(interval)
            clearInterval(roomInterval)
            clearInterval(weekEventsInterval)
        }
    }, [])

    const upcomingBookings = weekEvents
        .filter((e) => e.status === 'booked' && new Date(e.start_time) >= now)
        .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())

    const todayCount = weekEvents.filter((e) => {
        if (e.status !== 'booked') return false
        const d = new Date(e.start_time)
        return d.toDateString() === now.toDateString()
    }).length

    if (isLawyer === false) {
        return (
            <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
                <Box sx={{ flex: 1, overflowY: "auto", py: 4 }}>
                    <Container maxWidth="sm">
                        <Alert severity="warning" sx={{ mb: 3 }}>
                            Your account isn't verified as a lawyer yet, so the dashboard isn't available.
                            Complete verification to get access.
                        </Alert>
                        <Button
                            variant="contained"
                            fullWidth
                            onClick={() => sheet.open("/profile", { openVerificationTab: true })}
                        >
                            Go to Verification
                        </Button>
                    </Container>
                </Box>
            </Box>
        )
    }

    return (
        <Box sx={{ minHeight: "100vh", bgcolor: "background.default", display: "flex", flexDirection: "column" }}>
            <Box sx={{ flex: 1, overflowY: "auto" }}>
                <Container maxWidth={false} sx={{ maxWidth: 1180, py: { xs: 3, md: 4.25 } }}>

                    {/* Header row: greeting + clock */}
                    <Box sx={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 2, flexWrap: "wrap" }}>
                        <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.75rem", letterSpacing: "0.03em", lineHeight: 1.15, overflowWrap: "anywhere" }}>
                                {greeting(now.getHours())}, {name || <Skeleton component="span" width={100} sx={{ display: "inline-block" }} />}
                            </Typography>
                            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.1, letterSpacing: "0.05em" }}>
                                {now.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
                            </Typography>
                        </Box>
                        <Typography sx={{ fontSize: "3.2rem", fontWeight: 500, fontVariantNumeric: "tabular-nums", letterSpacing: "0.02em", lineHeight: 1, whiteSpace: "nowrap" }}>
                            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </Typography>
                    </Box>

                    {/* Stat strip — 2 tiles (pro-bono tile dropped: no quota data exists yet) */}
                    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1.75, mt: 2.75 }}>
                        <Card sx={{ boxShadow: (t) => t.shadows[2] }}>
                            <CardContent sx={{ display: "flex", alignItems: "center", gap: 1.75 }}>
                                <Box sx={{ width: 40, height: 40, borderRadius: "50%", bgcolor: "brand.surface2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                                    <Typography sx={{ fontSize: "1.1rem" }}>📅</Typography>
                                </Box>
                                <Box>
                                    <Typography sx={{ fontSize: "1.6rem", fontWeight: 600, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>{todayCount}</Typography>
                                    <Typography variant="caption" color="text.disabled" sx={{ textTransform: "uppercase", letterSpacing: "0.06em", mt: 0.5, display: "block" }}>Today</Typography>
                                </Box>
                            </CardContent>
                        </Card>
                        <Card sx={{ boxShadow: (t) => t.shadows[2] }}>
                            <CardContent sx={{ display: "flex", alignItems: "center", gap: 1.75 }}>
                                <Box sx={{ width: 40, height: 40, borderRadius: "50%", bgcolor: "brand.surface2", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                                    <Typography sx={{ fontSize: "1.1rem" }}>📥</Typography>
                                </Box>
                                <Box>
                                    <Typography sx={{ fontSize: "1.6rem", fontWeight: 600, fontVariantNumeric: "tabular-nums", lineHeight: 1 }}>{requests.length}</Typography>
                                    <Typography variant="caption" color="text.disabled" sx={{ textTransform: "uppercase", letterSpacing: "0.06em", mt: 0.5, display: "block" }}>Requests</Typography>
                                </Box>
                            </CardContent>
                        </Card>
                    </Box>

                    {/* Two-column body */}
                    <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "minmax(0,1fr) 316px" }, gap: 3, mt: 3, alignItems: "start" }}>

                        {/* Left — Today */}
                        <Box>
                            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.75 }}>
                                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>Today</Typography>
                                <Box sx={{ flex: 1, height: "1px", bgcolor: "divider" }} />
                                <Typography
                                    variant="caption"
                                    sx={{ letterSpacing: "0.05em", cursor: "pointer" }}
                                    onClick={() => sheet.open("/admin/calendar")}
                                >
                                    Full calendar &rsaquo;
                                </Typography>
                            </Box>

                            {roomLoading ? (
                                <Card sx={{ mb: 1.75 }}>
                                    <CardContent>
                                        <Skeleton variant="text" width="40%" height={28} />
                                        <Skeleton variant="text" width="60%" />
                                    </CardContent>
                                </Card>
                            ) : room && room.active ? (
                                <AccentCard accentPosition="left" sx={{ mb: 1.75 }}>
                                    <CardContent sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
                                        <Box sx={{ flex: 1, minWidth: 200 }}>
                                            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                                                <Box sx={(theme) => ({
                                                    width: 8, height: 8, borderRadius: "50%", bgcolor: "primary.main",
                                                    // Ring colour follows primary.main, which the dot already uses —
                                                    // hardcoding terracotta left a brown halo once dark mode's primary
                                                    // stopped being brown.
                                                    "@keyframes livePulse": {
                                                        "0%": { boxShadow: `0 0 0 0 ${alpha(theme.palette.primary.main, 0.45)}` },
                                                        "70%": { boxShadow: `0 0 0 9px ${alpha(theme.palette.primary.main, 0)}` },
                                                        "100%": { boxShadow: `0 0 0 0 ${alpha(theme.palette.primary.main, 0)}` },
                                                    },
                                                    animation: "livePulse 1.8s ease-out infinite",
                                                })} />
                                                <Typography variant="caption" sx={{ letterSpacing: "0.05em", color: "primary.main" }}>Client waiting &middot; Up next</Typography>
                                            </Box>
                                            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500, mt: 0.5, overflowWrap: "anywhere" }}>
                                                {shortNpub(room.host)}
                                            </Typography>
                                            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: "block" }}>
                                                Room {room.room_id} &middot; Users: {room.user_count} / {MAX_USERS}
                                            </Typography>
                                        </Box>
                                        <Button
                                            variant={room.user_count >= MAX_USERS ? "outlined" : "contained"}
                                            disabled={room.user_count >= MAX_USERS}
                                            onClick={() => {
                                                if (readAlwaysShowPreference()) setPreviewOpen(true);
                                                else navigate(`/session/${room.room_id.toString()}?role=admin`);
                                            }}
                                        >
                                            {room.user_count >= MAX_USERS ? "Full" : "Join Session"}
                                        </Button>
                                    </CardContent>
                                </AccentCard>
                            ) : null}
                            {room && room.active && (
                                <JoinSessionPreview
                                    open={previewOpen}
                                    room={room.room_id.toString()}
                                    counterpartName={room.host}
                                    viewerRole="lawyer"
                                    onClose={() => setPreviewOpen(false)}
                                />
                            )}
                            {!roomLoading && !(room && room.active) && (
                                <Typography variant="body2" color="text.disabled" sx={{ mb: 1.75 }}>
                                    No client is waiting right now.
                                </Typography>
                            )}

                            {upcomingBookings.length > 0 && (
                                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px,1fr))", gap: 1.75 }}>
                                    {upcomingBookings.slice(0, 6).map((booking, idx) => (
                                        <AccentCard key={idx}>
                                            <CardContent>
                                                <StatusChip status="upcoming" />
                                                <Typography sx={{ mt: 1.25 }}>
                                                    {new Date(booking.start_time).toLocaleDateString()}
                                                </Typography>
                                                <Typography variant="body2" color="text.secondary">
                                                    {new Date(booking.start_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                </Typography>
                                            </CardContent>
                                        </AccentCard>
                                    ))}
                                </Box>
                            )}
                        </Box>

                        {/* Right — Requests: booking confirmations and reschedule requests
                            merged into one chronological (oldest-first) queue, so a lawyer
                            never has to check two separate lists for "what needs my
                            attention." */}
                        <Box>
                            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.75 }}>
                                <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500 }}>Requests</Typography>
                                <Box sx={{ flex: 1, height: "1px", bgcolor: "divider" }} />
                                <Typography variant="caption" color="text.disabled">{requests.length + rescheduleRequests.length}</Typography>
                            </Box>

                            {requestsLoading ? (
                                <Skeleton variant="rectangular" height={100} sx={{ borderRadius: 1 }} />
                            ) : requests.length === 0 && rescheduleRequests.length === 0 ? (
                                <Typography variant="body2" color="text.disabled">You&apos;re all caught up.</Typography>
                            ) : (
                                <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
                                    {([
                                        ...requests.map((b): RequestItem => ({ kind: 'booking', data: b })),
                                        ...rescheduleRequests.map((r): RequestItem => ({ kind: 'reschedule', data: r })),
                                    ]
                                        .sort((a, b) => new Date(a.data.created_at ?? 0).getTime() - new Date(b.data.created_at ?? 0).getTime())
                                    ).map((item) => item.kind === 'booking' ? (
                                        <AccentCard key={`booking-${item.data.id}`} accentPosition="left">
                                            <CardContent>
                                                {item.data.client_id != null && clientNames[item.data.client_id] && (
                                                    <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.25 }}>
                                                        {clientNames[item.data.client_id]}
                                                    </Typography>
                                                )}
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>{fmtDateTime(item.data.start_time)}</Typography>
                                                <Typography variant="caption" color="text.secondary">to {fmtDateTime(item.data.end_time)}</Typography>
                                                {item.data.reason && (
                                                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>{item.data.reason}</Typography>
                                                )}
                                                <Box sx={{ mt: 1.25, display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
                                                  <BookingActionButtons
                                                      bookingId={item.data.id}
                                                      onActed={() => setRequests((prev) => prev.filter((x) => x.id !== item.data.id))}
                                                  />
                                                    <Button
                                                        size="small"
                                                        variant="text"
                                                        onClick={() => sheet.open(`/admin/bookings/${item.data.id}`)}
                                                        sx={{ textTransform: "none" }}
                                                    >
                                                        View submission
                                                    </Button>
                                                </Box>
                                            </CardContent>
                                        </AccentCard>
                                    ) : (
                                        <AccentCard key={`reschedule-${item.data.id}`} accentPosition="left">
                                            <CardContent>
                                                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 0.25 }}>
                                                    {item.data.client_id != null && clientNames[item.data.client_id] ? (
                                                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                                                            {clientNames[item.data.client_id]}
                                                        </Typography>
                                                    ) : <span />}
                                                    <Chip size="small" label="Reschedule" color="warning" variant="outlined" />
                                                </Box>
                                                <Typography variant="caption" color="text.secondary">Current time</Typography>
                                                <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                                                    {fmtDateTime(item.data.current_start_time)} → {fmtDateTime(item.data.current_end_time)}
                                                </Typography>
                                                <Typography variant="caption" color="text.secondary">Requested time</Typography>
                                                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                                    {fmtDateTime(item.data.requested_start_time)} → {fmtDateTime(item.data.requested_end_time)}
                                                </Typography>
                                                {item.data.reason && (
                                                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>{item.data.reason}</Typography>
                                                )}
                                                <Box sx={{ mt: 1.25 }}>
                                                    <RescheduleActionButtons
                                                        requestId={item.data.id}
                                                        onActed={() => setRescheduleRequests((prev) => prev.filter((x) => x.id !== item.data.id))}
                                                    />
                                                </Box>
                                            </CardContent>
                                        </AccentCard>
                                    ))}
                                </Box>
                            )}
                        </Box>
                    </Box>

                    {/* Data tickets — kept, folded into new layout */}
                    {!dataLoading && data && data.length > 0 && (
                        <Box sx={{ mt: 3.5 }}>
                            <Typography sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: "1.3rem", fontWeight: 500, mb: 1.75 }}>Notices</Typography>
                            <Box sx={{ display: "flex", overflowX: "auto", gap: 2 }}>
                                {data.map((item, index) => (
                                    <Card key={index} sx={{ minWidth: 240, flex: "0 0 auto" }}>
                                        <CardContent>
                                            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{item.ticket_number}</Typography>
                                            <Typography variant="body2" color="text.secondary">{item.name}</Typography>
                                            <Typography variant="body2" color="text.secondary">{item.description}</Typography>
                                            <Typography variant="caption" color="text.secondary">{item.created_at}</Typography>
                                        </CardContent>
                                    </Card>
                                ))}
                            </Box>
                        </Box>
                    )}

                    {!roomLoading && !room && (
                        <Alert severity="info" sx={{ mt: 3.5 }}>No room assigned yet.</Alert>
                    )}
                </Container>
            </Box>
            {sheet.element}
        </Box>
    )
}

export default AdminMain
