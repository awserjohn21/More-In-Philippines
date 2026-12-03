// The Calendar half of the lawyer dashboard's Requests / Calendar switch on a phone: a month
// calendar with a dot on each day that has a session or a blocked time, and the chosen day's list
// underneath ("Booked" or a blocked "Unavailable" hour). A booked row offers Open, and Reschedule
// until it starts; both open the booking over the dashboard, Reschedule with the picker up.
//
// This runs when a lawyer opens the dashboard inside the app and taps Calendar. It goes wrong as: a
// session missing from its day, or a client shown as
// "Client consultation" when their name has not loaded yet.
//
// A month grid, not the desktop week view: squeezed onto a phone that week's toolbar and hour rows
// took the screen and showed five narrow columns of nothing. Past days are greyed out because the
// dashboard loads bookings from today on only.

import { useMemo, useState } from "react";
import { Box, Button, Stack, Typography } from "@mui/material";
import { format, isSameDay, max, startOfDay, startOfMonth } from "date-fns";
import { EmbedMonthGrid } from "../Client/Calendar/EmbedMonthGrid";
import type { BookingResponse } from "./Calendar/LawyerCalendar";
import { clientLabel } from "./dashboardRequests";

type Kind = "booked" | "unavailable";
type Item = { id: string; slotId: number; start: Date; end: Date; title: string; kind: Kind };

const PILL: Record<Kind, { label: string; color: string } | null> = {
  booked: { label: "Booked", color: "success.main" },
  unavailable: null,
};

const actionSx = { flex: 1, minHeight: 44, borderRadius: 0, textTransform: "none", fontWeight: 600, fontSize: 14 } as const;

export default function EmbedWeekCalendar({
  weekEvents, clientNames, onOpenBooking,
}: {
  weekEvents: BookingResponse[];
  clientNames: Record<number, string>;
  /** Opens booking `slotId`; `reschedule` asks for the picker to be up when it opens. */
  onOpenBooking: (slotId: number, reschedule: boolean) => void;
}) {
  const items = useMemo<Item[]>(() => {
    const nameOf = (id: number | null, npub: string | null) =>
      id != null && clientNames[id] ? clientLabel(clientNames[id], npub) : "Client consultation";
    return weekEvents.map((e): Item => ({
      id: `slot-${e.id}`, slotId: e.id, start: new Date(e.start_time), end: new Date(e.end_time),
      title: e.status === "booked" ? nameOf(e.client_id, null) : "Unavailable",
      kind: e.status === "booked" ? "booked" : "unavailable",
    })).sort((a, b) => a.start.getTime() - b.start.getTime());
  }, [weekEvents, clientNames]);

  const today = startOfDay(new Date());
  const upcoming = items.filter((i) => i.start >= today);
  const [day, setDay] = useState<Date>(() => startOfDay(upcoming[0]?.start ?? today));
  const [month, setMonth] = useState<Date>(() => startOfMonth(day));
  const onDay = items.filter((i) => isSameDay(i.start, day));
  const lastMonth = max([today, ...items.map((i) => i.start)]);

  return (
    <Box sx={{ display: "grid", gap: 2 }}>
      <EmbedMonthGrid
        label="Your calendar"
        month={month}
        onMonthChange={setMonth}
        firstMonth={today}
        lastMonth={lastMonth}
        selected={day}
        onSelect={setDay}
        marked={(d) => items.some((i) => isSameDay(i.start, d))}
        disabled={(d) => d < today}
      />
      <Typography sx={{ fontFamily: '"DM Mono", monospace', fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "text.secondary" }}>
        {format(day, "EEEE d MMMM")}
      </Typography>
      {onDay.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", p: 2, border: "1px dashed", borderColor: "divider", borderRadius: 1 }}>
          Nothing on this day.
        </Typography>
      ) : (
        onDay.map((i) => (
          <Box key={i.id} sx={{ bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 2, overflow: "hidden" }}>
            <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", p: 1.5 }}>
              <Typography sx={{ fontFamily: '"DM Mono", monospace', fontSize: 13, flex: "none", width: 72 }}>
                {format(i.start, "h:mm a")}
              </Typography>
              <Typography noWrap sx={{ flex: 1, minWidth: 0, color: i.kind === "unavailable" ? "text.secondary" : "text.primary" }}>
                {i.title}
              </Typography>
              {PILL[i.kind] && (
                <Box component="span" sx={{ flex: "none", px: 1, py: "2px", borderRadius: 999, backgroundColor: "color-mix(in srgb, currentColor 16%, transparent)", color: PILL[i.kind]!.color, fontSize: 11, whiteSpace: "nowrap" }}>
                  {PILL[i.kind]!.label}
                </Box>
              )}
            </Stack>
            {i.kind === "booked" && (
              <Box sx={{ display: "flex", borderTop: 1, borderColor: "divider" }}>
                <Button onClick={() => onOpenBooking(i.slotId, false)} sx={actionSx}>Open</Button>
                {i.start > new Date() && (
                  <Button onClick={() => onOpenBooking(i.slotId, true)} sx={[actionSx, { borderLeft: 1, borderColor: "divider" }]}>Reschedule</Button>
                )}
              </Box>
            )}
          </Box>
        ))
      )}
    </Box>
  );
}
