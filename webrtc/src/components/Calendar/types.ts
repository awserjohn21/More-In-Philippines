import type { EventInput } from "@fullcalendar/core";
import type { UnavailableSlot } from "../Client/Calendar/NostrCalendar";
import type { CalendarEvent } from "../Admin/Calendar/NostrCalendar";

/**
 * `book`   — client booking view: select an open slot to start a payment flow.
 * `manage` — lawyer availability view: drag/select to mark unavailable, see bookings read-only.
 * `view`   — read-only overview (e.g. embedding the calendar somewhere informational).
 */
export type CalendarMode = "book" | "manage" | "view";

/** Availability indicator shown per day, matching the existing green/yellow/red convention. */
export type AvailabilityLevel = "green" | "yellow" | "red";

/** Maps a client-side UnavailableSlot (booked/unavailable/cancelled) to a FullCalendar EventInput. */
export function unavailableSlotToEvent(slot: UnavailableSlot): EventInput {
  return {
    id: `slot-${slot.id}`,
    start: slot.start_time,
    end: slot.end_time,
    display: slot.status === "cancelled" ? "none" : "background",
    backgroundColor: slot.status === "booked" ? "#fff3cd" : "#f8d7da",
    editable: false,
    extendedProps: {
      slotId: slot.id,
      lawyerId: slot.lawyer_id,
      clientId: slot.client_id,
      status: slot.status,
      reason: slot.reason,
      selectable: false,
    },
  };
}

/** Maps an admin-side CalendarEvent (booked/unavailable) to a FullCalendar EventInput. */
export function calendarEventToEvent(event: CalendarEvent): EventInput {
  return {
    id: `event-${event.id}`,
    start: event.start_time,
    end: event.end_time,
    title: event.status === "booked" ? "Booked" : event.reason || "Unavailable",
    backgroundColor: event.status === "booked" ? "#fff3cd" : "#f8d7da",
    editable: false,
    extendedProps: {
      eventId: event.id,
      clientId: event.client_id,
      status: event.status,
      reason: event.reason,
      selectable: false,
    },
  };
}

export interface SlotSelection {
  start: Date;
  end: Date;
}
