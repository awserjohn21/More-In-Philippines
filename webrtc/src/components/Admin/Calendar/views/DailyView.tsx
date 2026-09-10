import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import {
  addDays, asDate, eventsInRange, holidayOn, HOLIDAY_SX, startOfDay, timeLabel, toClickInfo, eventTone,
  type CalendarViewProps,
} from "./viewShared";

/** The brief's rail runs 8am–6pm. Anything outside it is collected above the rail rather
 *  than dropped — a 7am booking still has to be visible. */
const FIRST_HOUR = 8;
const LAST_HOUR = 18;

/**
 * Hour rail for one day: a fixed label column with a hairline, then full-width toned bars
 * carrying the title left and the owner right. Empty hours stay empty — the rail carries
 * the rhythm, per the brief's Daily view.
 */
export default function DailyView({ events, date, holidays, onEventClick, onSelectSlot }: CalendarViewProps) {
  const theme = useTheme();
  const day = startOfDay(date);
  const holiday = holidayOn(day, holidays);
  const dayEvents = eventsInRange(events, day, addDays(day, 1));

  const hourOf = (e: (typeof dayEvents)[number]) => asDate(e.start).getUTCHours();
  const outsideRail = dayEvents.filter(
    (e) => e.allDay || hourOf(e) < FIRST_HOUR || hourOf(e) > LAST_HOUR,
  );
  const hours = Array.from({ length: LAST_HOUR - FIRST_HOUR + 1 }, (_, i) => FIRST_HOUR + i);

  const bar = (e: (typeof dayEvents)[number]) => {
    const tone = eventTone(e, theme.palette.primary.main);
    const owner = (e.extendedProps?.raw as { assignee_user_id?: number } | undefined)?.assignee_user_id;
    return (
      <Box
        key={e.id}
        onClick={(ev) => { ev.stopPropagation(); onEventClick?.(toClickInfo(e)); }}
        sx={{
          display: "flex", alignItems: "center", gap: 1,
          bgcolor: alpha(tone, 0.28),
          border: "1px solid", borderColor: tone,
          borderRadius: "6px", px: 1.25, py: 0.75, mb: 0.5,
          cursor: onEventClick ? "pointer" : "default",
          "&:hover": { bgcolor: alpha(tone, 0.42) },
        }}
      >
        <Typography sx={{ flex: 1, fontSize: "0.76rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {e.title || "Untitled"}
        </Typography>
        {owner != null && (
          <Typography sx={{ fontSize: "0.66rem", opacity: 0.85, flexShrink: 0 }}>
            #{owner}
          </Typography>
        )}
      </Box>
    );
  };

  return (
    <Box
      sx={{
        // Fills the stage and scrolls inside it, so Daily occupies the same footprint as
        // Monthly and Weekly instead of pushing the stage taller than the others.
        height: "100%", minHeight: 0, overflowY: "auto",
        border: "1px solid", borderColor: "divider", borderRadius: 2,
      }}
    >
      {holiday && (
        <Box
          sx={{
            ...HOLIDAY_SX,
            px: 1.5, py: 1,
            borderBottom: "1px solid", borderColor: "divider",
          }}
        >
          {/* Hierarchy comes from size and tracking, not colour: muted text on this band
              measures 3.92:1 in light mode, below AA. */}
          <Typography sx={{ fontSize: "0.55rem", letterSpacing: "0.14em", textTransform: "uppercase", color: "text.primary", opacity: 0.75 }}>
            Public holiday
          </Typography>
          <Typography sx={{ fontSize: "0.82rem" }}>{holiday.localName}</Typography>
        </Box>
      )}
      {outsideRail.length > 0 && (
        <Box sx={{ p: 1.25, bgcolor: "brand.surface2", borderBottom: "1px solid", borderColor: "divider" }}>
          <Typography sx={{ fontSize: "0.55rem", letterSpacing: "0.14em", textTransform: "uppercase", color: "text.secondary", mb: 0.75 }}>
            All day &amp; outside hours
          </Typography>
          {outsideRail.map(bar)}
        </Box>
      )}

      {hours.map((hour) => {
        const slotStart = new Date(day);
        slotStart.setUTCHours(hour, 0, 0, 0);
        const slotEnd = new Date(slotStart);
        slotEnd.setUTCHours(hour + 1);
        const inHour = dayEvents.filter((e) => !outsideRail.includes(e) && hourOf(e) === hour);

        return (
          <Box
            key={hour}
            // The whole row selects the hour, label column included — clicking "9:00 AM"
            // and having nothing happen is a worse target than it looks.
            onClick={onSelectSlot ? () => onSelectSlot(slotStart, slotEnd) : undefined}
            sx={{
              display: "flex", minHeight: 56,
              borderTop: hour === FIRST_HOUR ? "none" : "1px solid", borderColor: "divider",
              cursor: onSelectSlot ? "pointer" : "default",
            }}
          >
            <Box
              sx={{
                width: 104, flexShrink: 0, px: 1.5, py: 1,
                borderRight: "1px solid", borderColor: "divider",
              }}
            >
              <Typography sx={{ fontSize: "0.66rem", color: "text.secondary", whiteSpace: "nowrap" }}>
                {timeLabel(slotStart)}
              </Typography>
            </Box>
            <Box sx={{ flex: 1, minWidth: 0, p: 0.75 }}>
              {inHour.map(bar)}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
