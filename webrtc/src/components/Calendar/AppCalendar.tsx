import React, { useRef, useEffect, useMemo } from "react";
import { alpha, useTheme } from "@mui/material/styles";
import { createCalendar, destroyCalendar, DayGrid, TimeGrid, List, Interaction, ResourceTimeline, ResourceTimeGrid } from "@event-calendar/core";
import type { Calendar as EventCalendar } from "@event-calendar/core";
import "@event-calendar/core/index.css";
import type { CalendarMode, AvailabilityLevel } from "./types";
import type {
  AppCalendarEvent,
  AppCalendarEventClickInfo,
  AppCalendarEventDropInfo,
  AppCalendarEventResizeInfo,
} from "./calendarTypes";
import { isHoliday, holidaysToBackgroundEvents, type PublicHoliday } from "./holidays";
import styles from "./AppCalendar.module.css";

export interface AppCalendarProps {
  mode: CalendarMode;
  events: AppCalendarEvent[];
  holidays?: PublicHoliday[];
  initialView?: string;
  /** Controlled current date. When supplied the caller owns navigation, so the calendar's
   *  own prev/next/title toolbar is hidden — two navigation controls for one calendar is
   *  worse than none. */
  date?: Date;
  /** Explicit whitelist of view names for the header toolbar's `end` segment (e.g.
   * `["dayGridMonth", "timeGridWeek"]`). When omitted, falls back to today's behavior: the
   * full view set (including every resource view) if `resources` is passed, else the plain
   * day/week/list set. Lets a caller offer a resource-timeline toggle without exposing every
   * resource view, or restrict a role to Day/Week/Month with no resource view at all. */
  availableViews?: string[];
  /** Weekdays (0 = Sunday) left out of the week grid. Read once at mount, like the view itself. */
  hiddenDays?: (0 | 1 | 2 | 3 | 4 | 5 | 6)[];
  /** Where a time grid opens scrolled to (e.g. `"08:00"`). Read once at mount. */
  scrollTime?: string;
  /** `false` drops the all-day row from a time grid. Read once at mount. */
  allDaySlot?: boolean;
  /** `false` leaves the date number out of each day cell, for a week whose header already names
   *  the day; a month grid needs it, so it defaults on. */
  dayNumbers?: boolean;
  resources?: { id: string; title: string }[];
  businessHours?: { daysOfWeek: number[]; startTime: string; endTime: string }[];
  slotDuration?: string;
  /**
   * Definite height for the calendar itself — any CSS length, e.g. `"100%"` or `"544px"`.
   *
   * Omitted, the calendar sizes to its content, and a month grid's rows are `auto`: a month
   * that spills into a sixth week is simply taller than a five-week one, and overflows a
   * caller's fixed-height panel. Passing a height makes the calendar fill exactly that box
   * instead. The wrapper and the library's container below then fill too, so a percentage has
   * a definite ancestor to resolve against (a `%` height against an `auto` parent is
   * indefinite, and would silently behave as `auto`).
   */
  height?: string;
  /**
   * Cap each day cell's events at what actually fits and render the remainder behind a
   * "+N more" link (the library opens its own day popup on click).
   *
   * Only meaningful together with `height` — this is what puts the day grid in the library's
   * `ec-uniform` mode, where rows become equal fractions of the available height instead of
   * `auto`, so five-week and six-week months occupy an identical box. Without a definite
   * height there is no "available height" to divide, and nothing changes.
   */
  dayMaxEvents?: boolean;
  onSelectSlot?: (start: Date, end: Date, allDay?: boolean) => void;
  onDateClick?: (date: Date, allDay?: boolean) => void;
  onEventClick?: (info: AppCalendarEventClickInfo) => void;
  onEventDrop?: (info: AppCalendarEventDropInfo) => void;
  onEventResize?: (info: AppCalendarEventResizeInfo) => void;
  onVisibleRangeChange?: (start: Date, end: Date) => void;
  getDayAvailability?: (date: Date) => AvailabilityLevel | null;
}

/**
 * Availability-dot colours (Stage 4a).
 *
 * These were hardcoded hex (`#22c55e`/`#eab308`/`#ef4444`) written straight into an
 * inline `style` by the `dayCellContent` callback below. That callback lives inside a
 * deliberately mount-once effect, so the obvious fix — reading `theme.palette` in it
 * and adding `theme.palette.mode` to the deps — would rebuild the entire calendar on
 * every theme toggle, for every consumer. That behaviour change is exactly why the
 * plan deferred this.
 *
 * Instead the callback emits `var(--cal-dot-*)`, and the wrapper sets those custom
 * properties from the theme. React re-renders the wrapper on a theme change, CSS
 * repaints the dots, and the calendar instance is never touched. Every other colour
 * the calendar paints now arrives the same way.
 *
 * Kept exported: it was already part of this module's public surface, and it still
 * documents the canonical mapping even though the values now come from the palette.
 */
const DOT_COLOR: Record<AvailabilityLevel, string> = {
  green: "var(--cal-dot-green)",
  yellow: "var(--cal-dot-yellow)",
  red: "var(--cal-dot-red)",
};

/**
 * Escapes text before it goes into an `html` string for the library's content callbacks.
 * Event titles are user-entered (a lawyer's event title, a ticket's title), so interpolating
 * them raw into `eventContent` would be a stored-XSS sink.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Translates app-owned events into the shape @event-calendar/core actually accepts.
 * "hidden" isn't a real `display` value in this library (only "auto"|"background" are) —
 * it's represented instead as a CSS class (`ec-app-hidden`, styled in AppCalendar.module.css)
 * so cancelled slots are visually suppressed without relying on a nonexistent library feature.
 */
function toLibraryEvents(events: AppCalendarEvent[]): EventCalendar.EventInput[] {
  return events.map(({ display, chipColor, chipTextColor, ...rest }) => {
    const chip = {
      ...(chipColor && { backgroundColor: chipColor }),
      ...(chipTextColor && { textColor: chipTextColor }),
    };
    if (display === "hidden") {
      return { ...rest, ...chip, display: "background", classNames: ["ec-app-hidden"] };
    }
    return { ...rest, ...chip, display: display as "auto" | "background" | undefined };
  });
}

/**
 * Thin, role-agnostic wrapper around @event-calendar/core.
 * Uses app-owned types (AppCalendarEvent, AppCalendarEventClickInfo, etc.)
 * so consumers are decoupled from the underlying calendar library.
 */
// businessHours is accepted on AppCalendarProps for API compatibility but not currently
// wired up here — no caller in the codebase passes it, and @event-calendar/core has no
// declarative equivalent (would need a selectConstraint + rendered background events).
const AppCalendar: React.FC<AppCalendarProps> = ({
  mode,
  events,
  holidays = [],
  initialView,
  date,
  availableViews,
  hiddenDays,
  scrollTime,
  allDaySlot,
  dayNumbers = true,
  resources,
  slotDuration = "00:30:00",
  height,
  dayMaxEvents = false,
  onSelectSlot,
  onDateClick,
  onEventClick,
  onEventDrop,
  onEventResize,
  onVisibleRangeChange,
  getDayAvailability,
}) => {
  const theme = useTheme();
  // `brand` is our own palette augmentation — absent from MUI's default theme, which is
  // what a consumer (or a test) rendering outside the app's ThemeProvider receives.
  const brand = theme.palette.brand as typeof theme.palette.brand | undefined;
  const containerRef = useRef<HTMLDivElement>(null);
  const calendarRef = useRef<EventCalendar | null>(null);
  const destroyingRef = useRef<Promise<void> | null>(null);

  // The calendar instance is created once (see the mount effect below), so any callback passed
  // directly into createCalendar would be frozen in that first render's closure and would read
  // stale React state forever. Route every callback through a ref that each render refreshes.
  const callbacksRef = useRef({
    onSelectSlot,
    onDateClick,
    onEventClick,
    onEventDrop,
    onEventResize,
    onVisibleRangeChange,
    getDayAvailability,
  });
  callbacksRef.current = {
    onSelectSlot,
    onDateClick,
    onEventClick,
    onEventDrop,
    onEventResize,
    onVisibleRangeChange,
    getDayAvailability,
  };

  const resolvedInitialView = initialView ?? (mode === "view" ? "dayGridMonth" : "timeGridWeek");
  const resolvedEnd = (
    availableViews?.join(",") ??
    (resources
      ? "dayGridMonth,timeGridWeek,listWeek,resourceTimelineDay,resourceTimelineWeek,resourceTimelineMonth,resourceTimeGridDay,resourceTimeGridWeek"
      : "dayGridMonth,timeGridWeek,listWeek")
  );

  // Read once at mount: whether the caller drives the date decides the toolbar's shape, and
  // flipping that mid-life would leave the calendar with a toolbar it no longer owns.
  const controlledDate = date !== undefined;

  const holidayEvents = useMemo(() => holidaysToBackgroundEvents(holidays), [holidays]);
  const allEvents = useMemo(() => toLibraryEvents([...events, ...holidayEvents]), [events, holidayEvents]);

  const selectConstraint = (selectInfo: { start: Date; end: Date }): boolean => {
    if (mode !== "book" && mode !== "manage") return true;
    if (isHoliday(selectInfo.start, holidays)) return false;
    return true;
  };

  // Mount calendar instance once
  useEffect(() => {
    let cancelled = false;

    (async () => {
      // Guard against StrictMode double-invoke race
      if (destroyingRef.current) {
        await destroyingRef.current;
      }
      if (cancelled || !containerRef.current) return;

      calendarRef.current = createCalendar(containerRef.current, [DayGrid, TimeGrid, List, Interaction, ResourceTimeline, ResourceTimeGrid], {
        view: resolvedInitialView,
        ...(date ? { date } : {}),
        ...(hiddenDays ? { hiddenDays } : {}),
        ...(scrollTime ? { scrollTime } : {}),
        ...(allDaySlot !== undefined ? { allDaySlot } : {}),
        headerToolbar: controlledDate
          ? { start: "", center: "", end: "" }
          : { start: "prev,next today", center: "title", end: resolvedEnd },
        // Passed here too, not just via the `setOption` effects below: this whole mount is
        // wrapped in an async IIFE (the `await destroyingRef.current` above yields a tick even
        // on a totally fresh mount, since a ref starts out `null`, not undefined-and-skipped).
        // That means React can — and on a fresh mount, does — run the `resources`/`events`
        // `setOption` effects before this assignment lands, so `calendarRef.current` is still
        // null and those calls silently no-op. `events` usually gets a harmless second update
        // later (e.g. once holidays resolve) that papers over it, but a `resources` array that's
        // fetched once and never touched again — exactly the resource-timeline case — never
        // gets a second chance, leaving the calendar permanently created with an empty resource
        // list. Seeding both here at construction time makes the first paint correct regardless
        // of that timing.
        resources: resources || [],
        events: allEvents,
        // Spread in only when supplied — the library writes this straight into the root
        // `.ec` element's inline style, and leaving the option absent is what keeps every
        // existing caller content-sized.
        ...(height ? { height } : {}),
        dayMaxEvents,
        timeZone: "UTC",
        selectable: mode === "book" || mode === "manage",
        // `eventStartEditable`/`eventDurationEditable` default to TRUE in @event-calendar/core and
        // are resolved BEFORE `editable` (see plugins/interaction/lib/events.js:
        // `event.startEditable ?? $eventStartEditable ?? event.editable ?? $editable`). Leaving
        // them unset made every non-background event draggable in every mode — including
        // read-only ones, where the drop was silently discarded because no handler was wired.
        // They must be set explicitly for `editable` to mean anything.
        editable: mode === "manage",
        eventStartEditable: mode === "manage",
        eventDurationEditable: mode === "manage",
        selectConstraint,
        select: (info) => {
          callbacksRef.current.onSelectSlot?.(info.start, info.end, info.allDay);
        },
        dateClick: (info) => {
          callbacksRef.current.onDateClick?.(info.date, info.allDay);
        },
        eventClick: (info) => {
          callbacksRef.current.onEventClick?.({
            eventId: String(info.event.id),
            title: typeof info.event.title === "string" ? info.event.title : undefined,
            start: info.event.start,
            end: info.event.end,
            allDay: info.event.allDay,
            extendedProps: info.event.extendedProps ?? {},
          });
        },
        eventDrop: (info) => {
          callbacksRef.current.onEventDrop?.({
            eventId: String(info.event.id),
            start: info.event.start,
            end: info.event.end,
            extendedProps: info.event.extendedProps ?? {},
            revert: info.revert,
          });
        },
        eventResize: (info) => {
          callbacksRef.current.onEventResize?.({
            eventId: String(info.event.id),
            start: info.event.start,
            end: info.event.end,
            extendedProps: info.event.extendedProps ?? {},
            revert: info.revert,
          });
        },
        datesSet: (info) => {
          callbacksRef.current.onVisibleRangeChange?.(info.start, info.end);
        },
        eventContent: (info) => {
          // Titles are user-entered — escape before interpolating into raw HTML.
          const title = escapeHtml(typeof info.event.title === "string" ? info.event.title : "");
          if (info.event.extendedProps?.isHoliday) {
            return { html: `<span class="${styles.holidayLabel}">${title}</span>` };
          }
          return { html: `<span>${title}</span>` };
        },
        // dayCellContent REPLACES the entire cell content (unlike FullCalendar's old
        // dayCellClassNames, which only added a class) — the day-of-month number must
        // be rendered explicitly here, or every day cell would render blank.
        dayCellContent: (info) => {
          if (!dayNumbers) return { html: "" };
          const dayNumber = info.date.getDate();
          const level = callbacksRef.current.getDayAvailability?.(info.date);
          const dot = level
            ? `<div style="position: absolute; bottom: 2px; right: 2px; width: 8px; height: 8px; border-radius: 50%; background-color: ${DOT_COLOR[level]};"></div>`
            : "";
          return {
            html: `<div style="position: relative; height: 100%; width: 100%;"><span>${dayNumber}</span>${dot}</div>`,
          };
        },
      });
    })();

    return () => {
      cancelled = true;
      if (calendarRef.current) {
        destroyingRef.current = destroyCalendar(calendarRef.current).then(() => {
          destroyingRef.current = null;
        });
        calendarRef.current = null;
      }
    };
    // Intentionally mount-once: subsequent prop changes are pushed via calendar.setOption
    // in the effects below, not by re-running this whole create/destroy cycle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update events on change
  useEffect(() => {
    calendarRef.current?.setOption("events", allEvents);
  }, [allEvents]);

  // Update view on change
  useEffect(() => {
    calendarRef.current?.setOption("view", resolvedInitialView);
  }, [resolvedInitialView]);

  // Follow a controlled date.
  useEffect(() => {
    if (date) calendarRef.current?.setOption("date", date);
  }, [date]);

  // Update the offered view set on change — lets a caller flip between e.g. a Host's
  // resource-toggle view set and a plain Day/Week/Month set without remounting the calendar.
  useEffect(() => {
    if (controlledDate) return;
    calendarRef.current?.setOption("headerToolbar", {
      start: "prev,next today",
      center: "title",
      end: resolvedEnd,
    });
  }, [resolvedEnd, controlledDate]);

  // Update editable on mode change — all three editable flags must move together, for the
  // precedence reason documented at the createCalendar call above.
  useEffect(() => {
    calendarRef.current?.setOption("editable", mode === "manage");
    calendarRef.current?.setOption("eventStartEditable", mode === "manage");
    calendarRef.current?.setOption("eventDurationEditable", mode === "manage");
    calendarRef.current?.setOption("selectable", mode === "book" || mode === "manage");
  }, [mode]);

  // Update slotDuration on change
  useEffect(() => {
    calendarRef.current?.setOption("slotDuration", slotDuration);
  }, [slotDuration]);

  // Follow the caller's height/fitting mode. Only pushed when a height is actually supplied:
  // clearing it back to content-sized isn't a transition any caller makes, and `setOption`
  // with undefined would fight the `...(height ? ...)` spread above for no gain.
  useEffect(() => {
    if (height) calendarRef.current?.setOption("height", height);
  }, [height]);

  useEffect(() => {
    calendarRef.current?.setOption("dayMaxEvents", dayMaxEvents);
  }, [dayMaxEvents]);

  // Update resources on change
  useEffect(() => {
    calendarRef.current?.setOption("resources", resources || []);
  }, [resources]);

  return (
    <div
      className={styles.wrapper}
      // Every colour the calendar paints, resolved from the palette on each render.
      // These are deliberately our own `--cal-*` names, not the library's `--ec-*`:
      // the library declares those on `.ec` itself, which shadows anything set on an
      // ancestor. AppCalendar.module.css maps `--cal-*` onto `--ec-*` at a
      // specificity that outranks `.ec` — see the comment at the top of that file.
      style={
        {
          "--cal-bg": theme.palette.background.paper,
          "--cal-text": theme.palette.text.primary,
          "--cal-border": theme.palette.divider,
          "--cal-today": alpha(brand?.gold ?? theme.palette.primary.main, 0.14),
          "--cal-highlight": alpha(theme.palette.primary.main, 0.12),
          "--cal-accent": theme.palette.primary.main,
          "--cal-accent-strong": theme.palette.primary.dark,
          // The library derives button/event text from --ec-text-color unless told
          // otherwise, which would put dark teal ink on a terracotta fill.
          "--cal-on-accent": theme.palette.primary.contrastText,
          "--cal-bg-event": theme.palette.action.selected,
          "--cal-now": theme.palette.error.main,
          "--cal-holiday-color": theme.palette.error.main,
          "--cal-holiday-bg": theme.palette.error.light,
          "--cal-dot-green": theme.palette.success.main,
          "--cal-dot-yellow": theme.palette.warning.main,
          "--cal-dot-red": theme.palette.error.main,
          // A `height` of "100%" on the calendar resolves against its nearest ancestor with a
          // definite height, so these two must fill as well or the percentage is indefinite
          // and the calendar quietly falls back to content-sized — the bug this is here to
          // stop. `minHeight: 0` keeps it from refusing to shrink below its content if a
          // caller's panel is a flex item.
          ...(height ? { height: "100%", minHeight: 0 } : {}),
        } as React.CSSProperties
      }
    >
      <div ref={containerRef} style={{ height: height ? "100%" : "auto" }} />
    </div>
  );
};

export default AppCalendar;
export { DOT_COLOR };
