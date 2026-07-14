import React, { useMemo } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import listPlugin from "@fullcalendar/list";
import type { EventInput, EventClickArg, EventContentArg, DateSelectArg, DatesSetArg } from "@fullcalendar/core";
import type { CalendarMode, AvailabilityLevel } from "./types";
import { isHoliday, holidaysToBackgroundEvents, type PublicHoliday } from "./holidays";
import styles from "./AppCalendar.module.css";

export interface AppCalendarProps {
  mode: CalendarMode;
  /** Any mix of booking/unavailable/Nostr event sources, already mapped to FullCalendar EventInput. */
  events: EventInput[];
  holidays?: PublicHoliday[];
  initialView?: string;
  businessHours?: { daysOfWeek: number[]; startTime: string; endTime: string }[];
  slotDuration?: string;
  onSelectSlot?: (start: Date, end: Date) => void;
  onEventClick?: (info: EventClickArg) => void;
  /** Fires whenever the visible date range changes (e.g. prev/next/today), so callers can
   * fetch data — like public holidays — for newly-visited years. */
  onVisibleRangeChange?: (start: Date, end: Date) => void;
  /** Renders the green/yellow/red day-availability dot, matching the existing indicator convention. */
  getDayAvailability?: (date: Date) => AvailabilityLevel | null;
}

// Matches the existing green/yellow/red availability-indicator palette in Calendar.module.css.
const DOT_COLOR: Record<AvailabilityLevel, string> = {
  green: "#22c55e",
  yellow: "#eab308",
  red: "#ef4444",
};

/**
 * Thin, role-agnostic wrapper around FullCalendar. Styling is overridden via
 * AppCalendar.module.css (FullCalendar CSS custom properties) to match the
 * existing MUI/Bootstrap palette rather than FullCalendar's default skin —
 * this is an engine swap, not a visual redesign, while the new UI is planned
 * separately.
 */
const AppCalendar: React.FC<AppCalendarProps> = ({
  mode,
  events,
  holidays = [],
  initialView,
  businessHours,
  slotDuration = "00:30:00",
  onSelectSlot,
  onEventClick,
  onVisibleRangeChange,
  getDayAvailability,
}) => {
  const resolvedInitialView = initialView ?? (mode === "view" ? "dayGridMonth" : "timeGridWeek");

  const holidayEvents = useMemo(() => holidaysToBackgroundEvents(holidays), [holidays]);
  const allEvents = useMemo(() => [...events, ...holidayEvents], [events, holidayEvents]);

  const selectAllow = (selectInfo: { start: Date; end: Date }): boolean => {
    if (mode !== "book" && mode !== "manage") return true;
    if (isHoliday(selectInfo.start, holidays)) return false;
    return true;
  };

  const handleSelect = (selectInfo: DateSelectArg) => {
    onSelectSlot?.(selectInfo.start, selectInfo.end);
  };

  const handleDatesSet = (arg: DatesSetArg) => {
    onVisibleRangeChange?.(arg.start, arg.end);
  };

  const dayCellClassNames = (arg: { date: Date }): string[] => {
    if (!getDayAvailability) return [];
    const level = getDayAvailability(arg.date);
    return level ? [styles[`day-${level}`]] : [];
  };

  const renderEventContent = (arg: EventContentArg) => {
    if (arg.event.extendedProps?.isHoliday) {
      return <span className={styles.holidayLabel}>{arg.event.title}</span>;
    }
    return <span>{arg.event.title}</span>;
  };

  return (
    <div className={styles.wrapper}>
      <FullCalendar
        plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, listPlugin]}
        initialView={resolvedInitialView}
        headerToolbar={{
          left: "prev,next today",
          center: "title",
          right: "dayGridMonth,timeGridWeek,listWeek",
        }}
        timeZone="local"
        selectable={mode === "book" || mode === "manage"}
        editable={mode === "manage"}
        selectAllow={selectAllow}
        select={handleSelect}
        datesSet={handleDatesSet}
        eventClick={onEventClick}
        events={allEvents}
        businessHours={businessHours}
        slotDuration={slotDuration}
        dayCellClassNames={dayCellClassNames}
        eventContent={renderEventContent}
        height="auto"
      />
    </div>
  );
};

export default AppCalendar;
export { DOT_COLOR };
