// The Calendar half of the lawyer dashboard's Requests / Calendar switch on a phone: a month
// calendar with a dot on each day that has a session, a blocked time or a booking request, and the
// chosen day's list underneath ("Booked", "Waiting on you", or a blocked "Unavailable" hour).
//
// This runs when a lawyer opens the dashboard inside the app and taps Calendar. It goes wrong as: a
// session missing from its day, a booking request not shown as waiting, or a client shown as
// "Client consultation" when their name has not loaded yet.
//
// A month grid, not the desktop week view: squeezed onto a phone that week's toolbar and hour rows
// took the screen and showed five narrow columns of nothing. Past days are greyed out because the
// dashboard loads bookings from today on only.

import { useMemo, useState } from "react";
import { Box, Stack, Typography } from "@mui/material";
import { format, isSameDay, max, startOfDay, startOfMonth } from "date-fns";
import { EmbedMonthGrid } from "../Client/Calendar/EmbedMonthGrid";
import type { BookingResponse } from "./Calendar/LawyerCalendar";
import { clientLabel, type LawyerBooking } from "./dashboardRequests";

type Kind = "booked" | "waiting" | "unavailable";
type Item = { id: string; start: Date; end: Date; title: string; kind: Kind };

const PILL: Record<Kind, { label: string; color: string } | null> = {
  booked: { label: "Booked", color: "success.main" },
  waiting: { label: "Waiting on you", color: "warning.main" },
  unavailable: null,
};

export default function EmbedWeekCalendar({
  weekEvents, requests, clientNames,
}: {
  weekEvents: BookingResponse[];
  requests: LawyerBooking[];
  clientNames: Record<number, string>;
}) {
  const items = useMemo<Item[]>(() => {
    const nameOf = (id: number | null, npub: string | null) =>
      id != null && clientNames[id] ? clientLabel(clientNames[id], npub) : "Client consultation";
    const waiting = new Set(requests.map((r) => r.id));
    return [
      ...weekEvents.filter((e) => !waiting.has(e.id)).map((e): Item => ({
        id: `slot-${e.id}`, start: new Date(e.start_time), end: new Date(e.end_time),
        title: e.status === "booked" ? nameOf(e.client_id, null) : "Unavailable",
        kind: e.status === "booked" ? "booked" : "unavailable",
      })),
      ...requests.map((r): Item => ({
        id: `request-${r.id}`, start: new Date(r.start_time), end: new Date(r.end_time),
        title: nameOf(r.client_id, r.client_npub), kind: "waiting",
      })),
    ].sort((a, b) => a.start.getTime() - b.start.getTime());
  }, [weekEvents, requests, clientNames]);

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
          <Stack key={i.id} direction="row" spacing={1.5} sx={{ alignItems: "center", p: 1.5, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 2 }}>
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
        ))
      )}
    </Box>
  );
}
