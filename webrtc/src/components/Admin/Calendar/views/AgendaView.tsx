import { Box, Typography, useTheme } from "@mui/material";
import {
  type CalendarViewProps, addDays, asDate, eventTone, eventsInRange, holidayOn, isSameDay,
  startOfDay, startOfWeek, timeLabel, toClickInfo,
} from "./viewShared";

const dayLabel = (d: Date) =>
  d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });

/**
 * The phone's calendar: each day of the week, or the one day, as a list of its events. A seven
 * column grid or an hour rail has no room on a phone; a list of what is on reads at any width.
 * Creating happens from the shell's button, so empty days take no taps.
 */
export default function AgendaView({
  events, date, holidays, onEventClick, period,
}: CalendarViewProps & { period: "week" | "day" }) {
  const theme = useTheme();
  const first = period === "week" ? startOfWeek(date) : startOfDay(date);
  const days = Array.from({ length: period === "week" ? 7 : 1 }, (_, i) => addDays(first, i));
  const now = new Date();

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.25, p: 1.25 }}>
      {days.map((day) => {
        const isToday = isSameDay(day, now);
        const list = eventsInRange(events, day, addDays(day, 1));
        const holiday = holidayOn(day, holidays);
        return (
          <Box
            key={day.toISOString()}
            component="section"
            aria-label={dayLabel(day)}
            sx={{
              display: "flex", flexDirection: "column", gap: 0.75, px: 1.75, py: 1.5,
              borderRadius: 2, border: "1px solid", borderColor: "divider",
              bgcolor: isToday ? "action.selected" : "background.paper",
            }}
          >
            <Typography sx={{ fontSize: "0.8rem", fontWeight: 600, color: isToday ? "primary.main" : "text.primary" }}>
              {isToday ? `Today · ${dayLabel(day)}` : dayLabel(day)}
            </Typography>
            {holiday && (
              <Typography sx={{ fontSize: "0.75rem", color: "text.secondary" }}>{holiday.name}</Typography>
            )}
            {list.length === 0 ? (
              <Typography sx={{ fontSize: "0.8rem", color: "text.secondary" }}>Nothing scheduled</Typography>
            ) : (
              list.map((e) => {
                const start = asDate(e.start);
                const end = asDate(e.end ?? e.start);
                return (
                  <Box
                    key={e.id}
                    component="button"
                    type="button"
                    onClick={() => onEventClick?.(toClickInfo(e))}
                    sx={{
                      display: "flex", alignItems: "center", gap: 1.25, minHeight: 44, width: "100%",
                      p: 0, border: 0, bgcolor: "transparent", color: "text.primary", font: "inherit",
                      textAlign: "left", cursor: onEventClick ? "pointer" : "default",
                    }}
                  >
                    <Box
                      aria-hidden
                      sx={{ width: 12, height: 12, borderRadius: "50%", flex: "none", bgcolor: eventTone(e, theme.palette.text.secondary) }}
                    />
                    <Box sx={{ minWidth: 0, display: "flex", flexDirection: "column" }}>
                      <Typography noWrap sx={{ fontSize: "0.88rem" }}>{e.title}</Typography>
                      <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
                        {e.allDay ? "All day" : `${timeLabel(start)} – ${timeLabel(end)}`}
                      </Typography>
                    </Box>
                  </Box>
                );
              })
            )}
          </Box>
        );
      })}
    </Box>
  );
}
