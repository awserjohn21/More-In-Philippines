// A highlighted card on the lawyer's dashboard for the consultation that is running now or booked
// next, today or on a later day: the date, how long until it starts, who it is with, an "Open
// booking" button and, until it starts, a "Reschedule" button that opens the booking with the
// picker already up. Without it the next session was only a small grey line and was easy to miss.
//
// This runs when the lawyer opens the dashboard with a session still to come or in progress. They
// would report that the card is missing, sits on a later day than the session due first today, shows
// the wrong countdown, or that "Open booking" opens the wrong booking or nothing.

import { Box, Button, Typography } from "@mui/material"
import { alpha, type Theme } from "@mui/material/styles"
import type { BookingResponse } from "./Calendar/LawyerCalendar"
import { dateTile, slotWhen, startsIn } from "./dashboardRequests"

interface NextSessionCardProps {
    booking: BookingResponse
    clientName: string
    now: Date
    onOpen: () => void
    onReschedule: () => void
}

const GENERIC_NAME = "Client consultation"

// The colour is `primary`, not a fixed green, because a Host's branding replaces it per
// organisation. Small text in the brand colour passes on light surfaces (darker shade), but a deep
// accent on the dark page measured 2.5:1, so dark mode keeps the page ink for text and shows the
// brand in the tint, border, chip and button.
const accentText = (mode: "light" | "dark") => (mode === "dark" ? "text.primary" : "primary.dark")
const tint = (t: Theme) => alpha(t.palette.primary.main, t.palette.mode === "dark" ? 0.16 : 0.12)

export default function NextSessionCard({ booking, clientName, now, onOpen, onReschedule }: NextSessionCardProps) {
    const started = new Date(booking.start_time) <= now
    const when = slotWhen(booking.start_time, booking.end_time, now)
    const tile = dateTile(booking.start_time)

    return (
        <Box data-testid="next-session-card">
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 2.75, mb: 1.25 }}>
                <Box aria-hidden="true" sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: "primary.main" }} />
                <Typography sx={(t) => ({ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", textTransform: "uppercase", color: accentText(t.palette.mode) })}>
                    Next session
                </Typography>
            </Box>
            <Box sx={(t) => ({
                borderRadius: "14px", bgcolor: "background.paper", p: 2, border: "1px solid",
                borderColor: alpha(t.palette.primary.main, 0.35),
                boxShadow: `0 6px 20px ${alpha(t.palette.common.black, t.palette.mode === "dark" ? 0.45 : 0.1)}`,
            })}>
                <Box sx={{ display: "flex", gap: 2 }}>
                    <Box aria-hidden="true" sx={(t) => ({ flexShrink: 0, width: 60, py: 1, borderRadius: "10px", bgcolor: tint(t), color: accentText(t.palette.mode), textAlign: "center", fontWeight: 700, fontSize: 11, letterSpacing: "0.08em", lineHeight: 1.3 })}>
                        <Box>{tile.weekday}</Box>
                        <Box sx={{ fontFamily: '"Cormorant Garamond", serif', fontSize: 30, fontWeight: 600, lineHeight: 1 }}>{tile.day}</Box>
                        <Box>{tile.month}</Box>
                    </Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                            <Typography sx={{ fontSize: 17, fontWeight: 700 }}>{when.day}</Typography>
                            <Box
                                component="span"
                                sx={(t) => ({
                                    px: 1.25, py: 0.4, borderRadius: 999, whiteSpace: "nowrap", fontSize: 12, fontWeight: 600,
                                    bgcolor: tint(t), color: accentText(t.palette.mode),
                                })}
                            >
                                {started ? "In progress" : startsIn(booking.start_time, now)}
                            </Box>
                        </Box>
                        <Typography sx={{ fontFamily: '"DM Mono", monospace', fontSize: 15 }}>{when.time}</Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
                            {clientName === GENERIC_NAME ? clientName : `${clientName} · ${GENERIC_NAME}`}
                        </Typography>
                    </Box>
                </Box>
                <Box sx={{ mt: 2, display: "grid", gridTemplateColumns: started ? "1fr" : "repeat(2, minmax(0, 1fr))", gap: 1 }}>
                    <Button
                        variant="contained"
                        color="primary"
                        onClick={onOpen}
                        sx={{ minHeight: 44, textTransform: "none", fontWeight: 600 }}
                    >
                        Open booking
                    </Button>
                    {!started && (
                        <Button
                            variant="outlined"
                            color="primary"
                            onClick={onReschedule}
                            sx={{ minHeight: 44, textTransform: "none", fontWeight: 600 }}
                        >
                            Reschedule
                        </Button>
                    )}
                </Box>
            </Box>
        </Box>
    )
}
