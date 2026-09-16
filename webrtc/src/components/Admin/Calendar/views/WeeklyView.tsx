import { Box, Typography } from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import {
  addDays, asDate, eventsInRange, holidayOn, HOLIDAY_SX, isSameDay, microLabelSx, startOfDay,
  startOfWeek, timeLabel, toClickInfo, eventTone, type CalendarViewProps,
} from "./viewShared";

/**
 * Seven equal day columns, each a `--surface-2` head over a stack of two-line cards
 * (time above title). Today tints its whole column. Per the brief's Weekly view.
 */
export default function WeeklyView({ events, date, holidays, onEventClick, onSelectSlot }: CalendarViewProps) {
  const theme = useTheme();
  const weekStart = startOfWeek(date);
  const today = startOfDay(new Date());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

  return (
    <Box
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "repeat(7, minmax(132px, 1fr))", md: "repeat(7, 1fr)" },
        minWidth: { xs: 924, md: 0 },
        height: "100%", minHeight: 0,
        borderRadius: 2,
        overflow: "hidden",
        border: "1px solid",
        borderColor: "divider",
      }}
    >
      {days.map((day, i) => {
        const dayEnd = addDays(day, 1);
        const dayEvents = eventsInRange(events, day, dayEnd);
        const isToday = isSameDay(day, today);
        const holiday = holidayOn(day, holidays);
        return (
          <Box
            key={day.toISOString()}
            sx={{
              borderLeft: i === 0 ? "none" : "1px solid",
              borderColor: "divider",
              bgcolor: isToday ? "primary.light" : "transparent",
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
            }}
          >
            <Box sx={{ bgcolor: isToday ? "transparent" : "brand.surface2", px: 1.25, py: 1 }}>
              <Typography sx={microLabelSx}>
                {day.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })}
              </Typography>
              <Typography
                sx={{
                  fontFamily: '"Cormorant Garamond", Georgia, serif',
                  fontSize: "1.35rem", lineHeight: 1.1,
                  color: isToday ? "primary.main" : "text.primary",
                }}
              >
                {day.getUTCDate()}
              </Typography>
            </Box>

            {holiday && (
              <Box
                title={holiday.localName}
                sx={{
                  ...HOLIDAY_SX,
                  px: 1.25, py: 0.5,
                  borderTop: "1px solid", borderBottom: "1px solid", borderColor: "divider",
                }}
              >
                <Typography
                  sx={{
                    // `text.secondary` on this band is 3.92:1 in light mode — under AA, and
                    // 0.66rem does not qualify for the large-text allowance. The gold is
                    // worse still (2.97:1), so it stays the border and the text is primary.
                    fontSize: "0.66rem", color: "text.primary",
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}
                >
                  {holiday.localName}
                </Typography>
              </Box>
            )}

            {/* Clicking the empty part of a column proposes that whole day. */}
            <Box
              onClick={onSelectSlot ? () => onSelectSlot(day, dayEnd, true) : undefined}
              sx={{
                flex: 1, minHeight: 0, overflowY: "auto", p: 0.75,
                display: "flex", flexDirection: "column", gap: 0.75,
                cursor: onSelectSlot ? "pointer" : "default",
              }}
            >
              {dayEvents.map((e) => {
                const tone = eventTone(e, theme.palette.primary.main);
                return (
                  <Box
                    key={e.id}
                    onClick={(ev) => { ev.stopPropagation(); onEventClick?.(toClickInfo(e)); }}
                    sx={{
                      bgcolor: alpha(tone, 0.28),
                      borderLeft: "3px solid", borderLeftColor: tone,
                      borderRadius: "6px", px: 1, py: 0.75,
                      cursor: onEventClick ? "pointer" : "default",
                      "&:hover": { bgcolor: alpha(tone, 0.42) },
                    }}
                  >
                    {!e.allDay && (
                      <Typography sx={{ fontSize: "0.62rem", opacity: 0.8 }}>
                        {timeLabel(asDate(e.start))}
                      </Typography>
                    )}
                    <Typography sx={{ fontSize: "0.72rem", lineHeight: 1.35 }}>
                      {e.title || "Untitled"}
                    </Typography>
                  </Box>
                );
              })}
            </Box>
          </Box>
        );
      })}
    </Box>
  );
}
