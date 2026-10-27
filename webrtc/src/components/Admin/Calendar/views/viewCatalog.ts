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

/**
 * Step `date` by one `period` in `direction`. Drives the shell's prev/next.
 *
 * UTC throughout, because the calendar renders in UTC (`timeZone: "UTC"` in AppCalendar) and
 * a local-time cursor would land on a different day than the grid it is paging.
 *
 * The month case clamps rather than letting `setUTCMonth` overflow. `setUTCMonth(+1)` on the
 * 31st rolls into the month after next — stepping forward from 31 August produced 1 October,
 * skipping September entirely, and the cursor starts at today, so any 29th–31st hit it.
 */
export function stepDate(date: Date, period: "day" | "week" | "month", direction: 1 | -1): Date {
  const next = new Date(date);
  if (period === "day") {
    next.setUTCDate(next.getUTCDate() + direction);
    return next;
  }
  if (period === "week") {
    next.setUTCDate(next.getUTCDate() + 7 * direction);
    return next;
  }
  const day = next.getUTCDate();
  // Move off the day-of-month first so the month change cannot overflow, then clamp.
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + direction);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/**
 * The UTC half-open range a view covers, derived from the cursor.
 *
 * The library reports its own visible range through `datesSet`, but our views cannot — so
 * the shell needs this to count what is actually on screen. Without it the count fell back
 * to every event loaded while the label still said "this week".
 */
export function periodRange(period: "day" | "week" | "month", cursor: Date): { start: Date; end: Date } {
  const start = new Date(cursor);
  start.setUTCHours(0, 0, 0, 0);

  if (period === "day") {
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    return { start, end };
  }
  if (period === "week") {
    // Monday-first, matching the Weekly view's columns.
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 7);
    return { start, end };
  }
  start.setUTCDate(1);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  return { start, end };
}

/** Days the month grid draws around the month itself: up to six from the month before, and up
 *  to two weeks from the month after when it fills six rows. */
const MONTH_GRID_LEAD_DAYS = 7;
const MONTH_GRID_TRAIL_DAYS = 14;

/**
 * The UTC half-open range a pane loads from the server: the period on screen, widened for
 * Monthly by the neighbouring days the grid also draws. A day the grid shows but this range
 * missed would look empty while holding an event. At most 52 days, inside the server's 62.
 */
export function fetchWindow(period: "day" | "week" | "month", cursor: Date): { start: Date; end: Date } {
  const { start, end } = periodRange(period, cursor);
  if (period === "month") {
    start.setUTCDate(start.getUTCDate() - MONTH_GRID_LEAD_DAYS);
    end.setUTCDate(end.getUTCDate() + MONTH_GRID_TRAIL_DAYS);
  }
  return { start, end };
}
