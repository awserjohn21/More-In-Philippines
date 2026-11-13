// A strip under a client's chat header showing their booking with the lawyer: the day, time and
// whether it is confirmed, with an "Open booking" button. It turns amber when the client asked to
// move the session. This runs when the lawyer opens a client's chat. When it goes wrong they
// report no booking shown in a chat, "Open booking" opening the wrong booking, or a reschedule
// request they did not notice.
import { Link as RouterLink } from "react-router-dom";
import { alpha, Box, Button, Typography } from "@mui/material";
import EventOutlinedIcon from "@mui/icons-material/EventOutlined";
import { slotWhen, startsIn } from "../dashboardRequests";
import { compactTimeRange, timeStart, type BannerBooking } from "./chatBookingBanner";

interface BookingBannerProps {
  banner: BannerBooking;
  now: Date;
}

// Text stays the page's own ink in both states: a coloured accent on the tint did not reach the
// contrast needed for small text, so the colour lives in the tint, border and icon only.
export default function BookingBanner({ banner, now }: BookingBannerProps) {
  const { request } = banner;
  const when = slotWhen(banner.start, banner.end, now);
  const wanted = request ? slotWhen(request.requested_start_time, request.requested_end_time, now) : null;

  return (
    <Box
      component="section"
      aria-label="Booking"
      sx={(t) => ({
        display: "flex", alignItems: "center", flexWrap: "wrap", columnGap: 1.25, px: { xs: 2, sm: 2.5 }, py: 0.5,
        borderBottom: "1px solid",
        borderColor: request ? "warning.main" : "divider",
        bgcolor: alpha(request ? t.palette.warning.main : t.palette.primary.main, request ? 0.12 : 0.08),
      })}
    >
      <EventOutlinedIcon aria-hidden="true" sx={{ fontSize: 18, color: request ? "warning.main" : "primary.main" }} />
      <Typography variant="body2" component="div" sx={{ flex: 1, minWidth: 180, fontSize: "0.8125rem", py: 0.5 }}>
        {request && wanted ? (
          <>
            <Box component="span" sx={{ fontWeight: 600 }}>Reschedule requested</Box>
            <Box component="span" sx={{ ml: 1, color: "text.secondary" }}>
              {when.day}, {timeStart(when.time)} → {wanted.day}, {timeStart(wanted.time)}
            </Box>
          </>
        ) : (
          <>
            <Box component="span" sx={{ fontWeight: 600 }}>
              {when.day} · {compactTimeRange(when.time)}
            </Box>
            <Box component="span" sx={{ ml: 1, color: "text.secondary" }}>
              Confirmed · {startsIn(banner.start, now)}
            </Box>
          </>
        )}
      </Typography>
      <Button
        component={RouterLink}
        to={`/admin/bookings/${banner.bookingId}`}
        size="small"
        variant={request ? "contained" : "text"}
        color={request ? "warning" : "primary"}
        sx={{ textTransform: "none", minHeight: { xs: 44, sm: 32 }, fontWeight: 600 }}
      >
        Open booking
      </Button>
    </Box>
  );
}
