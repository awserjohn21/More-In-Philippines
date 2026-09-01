/**
 * The Admin Calendar's view set.
 *
 * Three views, one period each: month, week, day.
 *
 * `kind: "library"` is rendered by `@event-calendar`, whose month grid matches the brief and
 * carries drag-to-select. `kind: "custom"` views are ours: the brief specifies day-column
 * cards for Weekly and a labelled hour rail for Daily, which are different structures from
 * the library's generic week grid, not a different skin.
 *
 * Removed (2026-08-28), all for the same reason — they were library views standing in for
 * designs they did not match, and a half-working view is worse than none:
 *   - Gantt (`resourceTimelineMonth`) keys rows by resource; the brief draws item rows.
 *   - Timeline (`listMonth`) renders nothing at all for an empty period.
 *   - Resource (`resourceTimelineWeek`) put every scope on a different footprint from the
 *     other views and needed a horizontal scroll to read. Whose event it is now rides in the
 *     event's own title, which the roster scopes already had the names to build.
 */

export const VIEWS = {
  monthly: { label: "Monthly", kind: "library", view: "dayGridMonth", period: "month" },
  weekly: { label: "Weekly", kind: "custom", view: "timeGridWeek", period: "week" },
  daily: { label: "Daily", kind: "custom", view: "timeGridDay", period: "day" },
} as const;

export type ViewKey = keyof typeof VIEWS;

export const isCustomView = (key: ViewKey) => VIEWS[key].kind === "custom";

/** Step `date` by one `period` in `direction`. Drives the shell's prev/next. */
export function stepDate(date: Date, period: "day" | "week" | "month", direction: 1 | -1): Date {
  const next = new Date(date);
  if (period === "day") next.setDate(next.getDate() + direction);
  else if (period === "week") next.setDate(next.getDate() + 7 * direction);
  else next.setMonth(next.getMonth() + direction);
  return next;
}
