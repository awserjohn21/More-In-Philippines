import type { UnavailableSlot } from "../Client/Calendar/NostrCalendar";
import type { CalendarEvent } from "../Admin/Calendar/NostrCalendar";
import type { AppCalendarEvent } from "./calendarTypes";

/**
 * `book`   — client booking view: select an open slot to start a payment flow.
 * `manage` — lawyer availability view: drag/select to mark unavailable, see bookings read-only.
 * `view`   — read-only overview (e.g. embedding the calendar somewhere informational).
 */
export type CalendarMode = "book" | "manage" | "view";

/** Availability indicator shown per day, matching the existing green/yellow/red convention. */
export type AvailabilityLevel = "green" | "yellow" | "red";

/** Maps a client-side UnavailableSlot (booked/unavailable/cancelled) to an app calendar event. */
export function unavailableSlotToEvent(slot: UnavailableSlot): AppCalendarEvent {
  return {
    id: `slot-${slot.id}`,
    start: slot.start_time,
    end: slot.end_time,
    display: slot.status === "cancelled" ? "hidden" : "background",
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

/** Maps an admin-side CalendarEvent (booked/unavailable/note) to an app calendar event. */
export function calendarEventToEvent(event: CalendarEvent): AppCalendarEvent {
  // Determine color and title based on status and event_type.
  // Label precedence is `title` → `reason` → a per-type default: `title` only exists on API
  // events created after migration 025, so pre-025 rows and Nostr-sourced events still render
  // via the original `reason || "Unavailable"` chain rather than falling back to the default.
  let backgroundColor: string;
  let title: string;

  if (event.status === "booked") {
    backgroundColor = "#fff3cd"; // yellow
    title = "Booked";
  } else if (event.event_type === "note") {
    backgroundColor = "#d6e8f7"; // light blue
    title = event.title || event.reason || "Personal Note";
  } else {
    backgroundColor = "#f8d7da"; // light red
    title = event.title || event.reason || "Unavailable";
  }

  return {
    id: `event-${event.id}`,
    start: event.start_time,
    end: event.end_time,
    title,
    backgroundColor,
    editable: event.status === "unavailable" && event.source === "api",
    extendedProps: {
      eventId: event.id,
      clientId: event.client_id,
      status: event.status,
      source: event.source || "api",
      reason: event.reason,
      description: event.description ?? null,
      event_type: event.event_type || "unavailable",
      selectable: false,
    },
  };
}

export interface SlotSelection {
  start: Date;
  end: Date;
}
