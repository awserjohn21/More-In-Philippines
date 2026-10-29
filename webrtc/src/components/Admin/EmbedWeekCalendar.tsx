// The Calendar half of the lawyer dashboard's Requests / Calendar switch on a phone: a five-day
// week of the lawyer's booked sessions, blocked times and booking requests still waiting on them.
//
// This runs when a lawyer opens the dashboard inside the app and taps Calendar. It goes wrong as: a
// session missing from the week, a booking request not shown as waiting, or a client shown as
// "Client consultation" when their name has not loaded yet.

import { useMemo } from "react";
import { useTheme } from "@mui/material";
import AppCalendar from "../Calendar/AppCalendar";
import type { AppCalendarEvent } from "../Calendar/calendarTypes";
import type { BookingResponse } from "./Calendar/LawyerCalendar";
import { clientLabel, type LawyerBooking } from "./dashboardRequests";

const WEEKDAYS_ONLY: (0 | 6)[] = [0, 6];

export default function EmbedWeekCalendar({
  weekEvents, requests, clientNames,
}: {
  weekEvents: BookingResponse[];
  requests: LawyerBooking[];
  clientNames: Record<number, string>;
}) {
  const { palette } = useTheme();
  const events = useMemo<AppCalendarEvent[]>(() => {
    const nameOf = (id: number | null, npub: string | null) =>
      id != null && clientNames[id] ? clientLabel(clientNames[id], npub) : "Client consultation";
    const tone = (fill: string, text: string) => ({ backgroundColor: fill, chipColor: fill, chipTextColor: text });
    const waiting = new Set(requests.map((r) => r.id));
    return [
      ...weekEvents.filter((e) => !waiting.has(e.id)).map((e): AppCalendarEvent => ({
        id: `slot-${e.id}`, start: e.start_time, end: e.end_time, editable: false,
        title: e.status === "booked" ? nameOf(e.client_id, null) : "Unavailable",
        ...(e.status === "booked"
          ? tone(palette.primary.main, palette.primary.contrastText)
          : tone(palette.text.disabled, palette.background.default)),
      })),
      ...requests.map((r): AppCalendarEvent => ({
        id: `request-${r.id}`, start: r.start_time, end: r.end_time, editable: false,
        title: nameOf(r.client_id, r.client_npub),
        ...tone(palette.warning.main, palette.warning.contrastText),
      })),
    ];
  }, [weekEvents, requests, clientNames, palette]);

  return (
    <AppCalendar
      mode="view"
      events={events}
      initialView="timeGridWeek"
      availableViews={["timeGridWeek"]}
      hiddenDays={WEEKDAYS_ONLY}
      // A fixed height scrolls inside the calendar instead of stretching the page through 24 hours.
      height="480px"
      scrollTime="08:00"
      allDaySlot={false}
      dayNumbers={false}
    />
  );
}
