// Shows a reschedule request as the current slot, an arrow, then the requested slot, each with its day and time.
//
// This runs when the lawyer opens the dashboard or a client's file with a request waiting. A wrong
// day or time, or the old and new slots swapped, means the request's times were read wrongly.

import { Box, Typography, alpha } from "@mui/material";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import { formatTimeRange } from "../Client/consultationCardTime";

const SERIF = '"Cormorant Garamond", Georgia, serif';

interface Slot { start: string; end: string }

const monthFmt = new Intl.DateTimeFormat(undefined, { month: "short" });
const weekdayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const spokenDayFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" });
const clock = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** The start-to-end range, or the start alone when the end is missing or not after it. */
function timeText({ start, end }: Slot) {
  const from = new Date(start);
  const minutes = Math.round((new Date(end).getTime() - from.getTime()) / 60_000);
  return minutes > 0 ? formatTimeRange(from, minutes) : clock(from);
}

function spoken({ start }: Slot) {
  const d = new Date(start);
  return `${spokenDayFmt.format(d)}, ${clock(d)}`;
}

function SlotCard({ slot, requested = false }: { slot: Slot; requested?: boolean }) {
  const d = new Date(slot.start);
  return (
    <Box
      sx={(t) => ({
        display: "grid",
        justifyItems: "center",
        gap: 0.25,
        px: 2.5,
        py: 0.875,
        borderRadius: "12px",
        ...(requested
          ? { bgcolor: alpha(t.palette.primary.main, 0.09), border: "1px solid", borderColor: alpha(t.palette.primary.main, 0.45) }
          : { border: "1px dashed", borderColor: alpha(t.palette.text.primary, 0.4) }),
      })}
    >
      <Box sx={{ display: "flex", alignItems: "baseline", gap: 1.25 }}>
        <Typography component="span" sx={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.16em", textTransform: "uppercase" }}>
          {monthFmt.format(d)}
        </Typography>
        <Typography component="span" sx={{ fontFamily: SERIF, fontSize: "1.9rem", fontWeight: 700, lineHeight: 1 }}>
          {d.getDate()}
        </Typography>
        <Typography component="span" sx={{ fontSize: 14, fontWeight: 600 }}>{weekdayFmt.format(d)}</Typography>
      </Box>
      <Typography
        component="span"
        sx={{
          fontSize: 12.5,
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
          fontWeight: requested ? 700 : 500,
          color: requested ? "text.primary" : "text.secondary",
        }}
      >
        {timeText(slot)}
      </Typography>
    </Box>
  );
}

export default function SlotMove({ from, to }: { from: Slot; to: Slot }) {
  return (
    <Box
      role="group"
      aria-label={`From ${spoken(from)} to ${spoken(to)}`}
      sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}
    >
      <SlotCard slot={from} />
      <ArrowForwardIcon aria-hidden sx={{ fontSize: 16, color: "text.secondary" }} />
      <SlotCard slot={to} requested />
    </Box>
  );
}
