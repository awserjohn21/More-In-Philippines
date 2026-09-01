import type { AppCalendarEvent, AppCalendarEventClickInfo } from "../../../Calendar/calendarTypes";
import type { PublicHoliday } from "../../../Calendar/holidays";

/**
 * Shared helpers for the Admin Calendar's hand-built Weekly and Daily views.
 *
 * Those two are ours rather than the library's because the brief specifies day-column cards
 * and a labelled hour rail — different structures from the library's generic week grid, not a
 * different skin, so no amount of `--ec-*` theming reaches them. Monthly and Resource stay on
 * the library, whose month grid and resource lanes already match the brief and which carry
 * the drag-to-select interaction those two need.
 */

export interface CalendarViewProps {
  events: AppCalendarEvent[];
  /** Firm-wide holidays. The library paints these as background events; ours draw them as a
   *  named band on the day, so a closed office reads the same in every view. */
  holidays?: PublicHoliday[];
  /** Anchor for the period being shown. Views derive their own range from it. */
  date: Date;
  onEventClick?: (info: AppCalendarEventClickInfo) => void;
  /** Clicking empty space, where a view offers it. */
  onSelectSlot?: (start: Date, end: Date, allDay?: boolean) => void;
}

export const asDate = (v: string | Date): Date => (v instanceof Date ? v : new Date(v));

/** Events overlapping [from, to), earliest first. */
export function eventsInRange(events: AppCalendarEvent[], from: Date, to: Date): AppCalendarEvent[] {
  return events
    .filter((e) => {
      const s = asDate(e.start).getTime();
      const en = e.end ? asDate(e.end).getTime() : s;
      return en > from.getTime() && s < to.getTime();
    })
    .sort((a, b) => asDate(a.start).getTime() - asDate(b.start).getTime());
}

export const startOfDay = (d: Date) => {
  const n = new Date(d);
  n.setHours(0, 0, 0, 0);
  return n;
};

export const addDays = (d: Date, n: number) => {
  const next = new Date(d);
  next.setDate(next.getDate() + n);
  return next;
};

/** Monday-first week containing `d`, matching the brief's Mon–Sun columns. */
export const startOfWeek = (d: Date) => {
  const n = startOfDay(d);
  // getDay() is Sunday-based; shift so Monday is 0.
  return addDays(n, -((n.getDay() + 6) % 7));
};

export const isSameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const timeLabel = (d: Date) =>
  d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * The event's own colour, or `fallback`.
 *
 * `fallback` must be a real colour, not a CSS custom property: these tones are fed to MUI's
 * `alpha()`, which parses the string and throws on `var(...)`. Every event AdminCalendar
 * builds carries a colour, so this only fires for one that arrives without.
 */
export const eventTone = (e: AppCalendarEvent, fallback: string) => e.backgroundColor || fallback;

export function toClickInfo(e: AppCalendarEvent): AppCalendarEventClickInfo {
  return {
    eventId: e.id,
    title: e.title,
    start: asDate(e.start),
    end: asDate(e.end ?? e.start),
    allDay: e.allDay,
    extendedProps: e.extendedProps ?? {},
  };
}

/**
 * Holidays are not events and must not look like one. Every event fill is now a solid
 * palette hue (warning/success/info/error/primary), so the holiday band takes the brand's
 * gold — used nowhere else in the calendar — over a raised surface.
 */
export const HOLIDAY_SX = {
  bgcolor: "brand.surfaceRaise",
  borderLeft: "3px solid",
  borderLeftColor: "brand.gold",
} as const;

/** `YYYY-MM-DD` in LOCAL time. `toISOString` would shift the date across the day boundary
 *  for anyone behind UTC, which is how a holiday lands on the wrong day. */
export const dateKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The holiday falling on `d`, if any. */
export const holidayOn = (d: Date, holidays: PublicHoliday[] = []) =>
  holidays.find((h) => h.date === dateKey(d));

/** Small uppercase label used for column and row headings across these views. */
export const microLabelSx = {
  fontSize: "0.55rem",
  letterSpacing: "0.14em",
  textTransform: "uppercase" as const,
  color: "text.secondary",
};
