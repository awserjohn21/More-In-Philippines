/**
 * The Admin Calendar's view set.
 *
 * `kind: "library"` views are rendered by `@event-calendar` — its month grid and resource
 * lanes already match the design brief, and both need the drag-to-select interaction it
 * provides. `kind: "custom"` views are ours: the brief specifies day-column cards for Weekly
 * and a labelled hour rail for Daily, which are different structures from the library's
 * generic week grid, not a different skin.
 *
 * Gantt and Timeline were offered here and have been removed (2026-08-28). They were mapped
 * onto `resourceTimelineMonth` and `listMonth`, neither of which matches what the brief draws
 * — Gantt needs item rows, not resource lanes, and the list view renders nothing at all for a
 * period with no events, which reads as a broken pane. Half-working views are worse than an
 * honest four, so they are gone rather than left in.
 */

export const VIEWS = {
  monthly: { label: "Monthly", kind: "library", view: "dayGridMonth", period: "month" },
  weekly: { label: "Weekly", kind: "custom", view: "timeGridWeek", period: "week" },
  daily: { label: "Daily", kind: "custom", view: "timeGridDay", period: "day" },
  resource: { label: "Resource", kind: "library", view: "resourceTimelineWeek", period: "week" },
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
