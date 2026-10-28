/**
 * App-owned calendar event and callback types, library-agnostic.
 * This contract is what consumers (LawyerCalendar, calendar.tsx) use,
 * decoupling them from the underlying calendar library (FullCalendar, Event Calendar, etc.).
 * If the library is swapped again, only AppCalendar.tsx needs changes, not consumers.
 */

export interface AppCalendarEvent {
  id: string;
  start: string | Date;
  end: string | Date;
  title?: string;
  allDay?: boolean;
  editable?: boolean;
  /**
   * Per-event override for resize only (drag stays governed by `editable`/mode). The library
   * resolves resizability as `event.durationEditable ?? $eventDurationEditable ?? event.editable
   * ?? $editable`, so this takes precedence over the calendar-wide setting. Use `false` for
   * events that have a single instant, not a range — e.g. a ticket due date — where "resize"
   * has no meaning distinct from a drag and would just be a confusing way to move the same value.
   */
  durationEditable?: boolean;
  /** "hidden" replaces FullCalendar's "none" for cancelled/invisible slots. */
  display?: "auto" | "background" | "hidden";
  backgroundColor?: string;
  /** Fill and text of the library's own chip (month grid, resource lanes) when it should differ
   *  from `backgroundColor`, which the hand-built views read as the event's tone. */
  chipColor?: string;
  chipTextColor?: string;
  resourceId?: string;
  extendedProps?: Record<string, unknown>;
}

export interface AppCalendarEventClickInfo {
  eventId: string;
  /**
   * Title, start and end are forwarded so an event-detail modal can render the event without
   * the consumer re-deriving them from its own state — which would go stale, since the
   * calendar instance is created once and its handlers are ref-indirected, not re-created.
   */
  title?: string;
  start: Date;
  end: Date;
  allDay?: boolean;
  extendedProps: Record<string, unknown>;
}

export interface AppCalendarEventDropInfo {
  eventId: string;
  start: Date;
  end: Date;
  extendedProps: Record<string, unknown>;
  revert: () => void;
}

export type AppCalendarEventResizeInfo = AppCalendarEventDropInfo;
