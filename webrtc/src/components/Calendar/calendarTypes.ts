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
  /** "hidden" replaces FullCalendar's "none" for cancelled/invisible slots. */
  display?: "auto" | "background" | "hidden";
  backgroundColor?: string;
  resourceId?: string;
  extendedProps?: Record<string, unknown>;
}

export interface AppCalendarSelectInfo {
  start: Date;
  end: Date;
}

export interface AppCalendarEventClickInfo {
  eventId: string;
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
