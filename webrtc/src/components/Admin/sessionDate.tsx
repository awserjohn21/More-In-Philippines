// The month, day and weekday tile and the dashed pill that a lawyer sees on a consultation in a
// client's file and on a booking's own page, kept in one place so the two always look alike.
//
// This runs when a lawyer opens the Clients tab or a booking. A tile showing the wrong day or
// "Today" on another date means the session's start time was read wrongly.

import { Box, Typography } from "@mui/material";
import { formatCardDay } from "../Client/consultationCardTime";

const SERIF = '"Cormorant Garamond", Georgia, serif';
const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short" });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });

export const SESSION_PILL_SX = {
  display: "inline-flex", alignItems: "center", gap: 0.75, minHeight: 24, px: 1.25,
  border: "1px dashed", borderColor: "divider", borderRadius: 999,
  fontSize: "0.72rem", fontWeight: 600, color: "text.secondary", whiteSpace: "nowrap", fontFamily: "inherit",
} as const;

/** Month, day and weekday; filled and reading "Today" on the day itself so it stands out in the list. */
export function SessionDate({ start, now }: { start: Date; now: number }) {
  const nowDate = new Date(now);
  const isToday = formatCardDay(start, nowDate).relative === "Today";
  const third = isToday
    ? "Today"
    : start.getFullYear() !== nowDate.getFullYear() ? String(start.getFullYear()) : weekdayFmt.format(start);
  const caption = { display: "block", lineHeight: 1.4, color: isToday ? "inherit" : "text.secondary", opacity: isToday ? 0.8 : 1 } as const;
  return (
    <Box sx={{ width: 52, flexShrink: 0, textAlign: "center", py: 0.75, borderRadius: "12px", ...(isToday && { bgcolor: "primary.main", color: "primary.contrastText" }) }}>
      <Typography variant="caption" sx={{ ...caption, textTransform: "uppercase", letterSpacing: "0.08em" }}>{monthFmt.format(start)}</Typography>
      <Typography sx={{ fontFamily: SERIF, fontSize: "1.5rem", lineHeight: 1 }}>{start.getDate()}</Typography>
      <Typography variant="caption" sx={caption}>{third}</Typography>
    </Box>
  );
}
