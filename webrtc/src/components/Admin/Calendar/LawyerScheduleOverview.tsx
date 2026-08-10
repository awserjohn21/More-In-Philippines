import React, { useState, useEffect, useMemo } from "react";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import AppCalendar from "../../Calendar/AppCalendar";
import EventDetailModal from "../../Calendar/EventDetailModal";
import { detectUserCountry, toRealUtcDate } from "../../Calendar/timezone";
import { useHolidays } from "../../Calendar/useHolidays";
import { fetchLawyerResources } from "./lawyerResources";
import type { AppCalendarEvent, AppCalendarEventClickInfo } from "../../Calendar/calendarTypes";
import styles from "./LawyerCalendar.module.css";

interface UnavailableSlot {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: "booked" | "unavailable" | "cancelled";
  reason: string | null;
  title?: string | null;
  description?: string | null;
}

/** What the read-only detail modal is currently showing. Null when closed. */
interface SelectedSlot {
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  status: string;
  lawyerName: string;
}

/**
 * SuperAdmin/Paralegal resource-timeline view showing all approved lawyers' schedules
 * side-by-side. Each lawyer is a resource (row), with their unavailable slots displayed across a
 * time axis.
 *
 * Read-only: clicking a slot opens a detail modal, but there is no edit or delete — this is a
 * firm-wide view of someone else's calendar.
 */
const LawyerScheduleOverview: React.FC = () => {
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [events, setEvents] = useState<AppCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<SelectedSlot | null>(null);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  // Fetch approved lawyers and their unavailable slots
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        // Fetch approved lawyers
        const lawyerResources = await fetchLawyerResources();
        setResources(lawyerResources);

        // Fetch all unavailable slots
        const { data: slots } = await api.get<UnavailableSlot[]>("/db_api/admin/all_unavailable_slots");

        // Map slots to app calendar events with resourceId
        const appEvents: AppCalendarEvent[] = slots
          .filter((slot) => slot.status !== "cancelled")
          // Rendered as normal chips rather than `display: "background"`: the library never
          // fires eventClick on background events (BaseEvent.svelte guards with !bgEvent), so
          // shading them would leave them unclickable and the detail modal unreachable.
          .map((slot) => ({
            id: `slot-${slot.id}`,
            start: slot.start_time,
            end: slot.end_time,
            title: slot.title || slot.reason || (slot.status === "booked" ? "Booked" : "Unavailable"),
            backgroundColor: slot.status === "booked" ? "#fff3cd" : "#f8d7da",
            resourceId: String(slot.lawyer_id),
            editable: false,
            extendedProps: {
              slotId: slot.id,
              lawyerId: slot.lawyer_id,
              status: slot.status,
              reason: slot.reason,
              description: slot.description ?? null,
            },
          }));

        setEvents(appEvents);
      } catch (err) {
        console.error("[LawyerScheduleOverview] Failed to load data:", err);
        showAlert("Could not load schedule overview. Please refresh to try again.", "warning");
        setResources([]);
        setEvents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, []);

  const allEvents = useMemo(() => [...events], [events]);

  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    const lawyerId = String(info.extendedProps.lawyerId);
    const status = (info.extendedProps.status as string) || "unavailable";

    setSelectedSlot({
      title: info.title || (status === "booked" ? "Booked" : "Unavailable"),
      description:
        (info.extendedProps.description as string | null) ||
        (info.extendedProps.reason as string | null) ||
        null,
      // Fake-local → real UTC, the same boundary conversion the rest of the calendar does.
      start: toRealUtcDate(info.start),
      end: toRealUtcDate(info.end),
      status: status === "booked" ? "Booked" : "Unavailable",
      lawyerName: resources.find((r) => r.id === lawyerId)?.title ?? `Lawyer #${lawyerId}`,
    });
  };

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Lawyer Schedule Overview</h1>
          <p style={{ color: "#6b7280", marginTop: "0.5rem", fontSize: "0.875rem" }}>
            View approved lawyers' availability across multiple time views
          </p>
        </div>

        {loading ? (
          <div className={styles.calendarCard}>
            <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading schedule overview...</div>
          </div>
        ) : resources.length === 0 ? (
          <div className={styles.calendarCard}>
            <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>No approved lawyers found</div>
          </div>
        ) : (
          <div className={styles.calendarCard}>
            <AppCalendar
              mode="view"
              events={allEvents}
              holidays={holidays}
              resources={resources}
              initialView="resourceTimelineWeek"
              onVisibleRangeChange={onVisibleRangeChange}
              onEventClick={handleEventClick}
            />
          </div>
        )}

        {/* Read-only detail modal — no Edit/Delete: this is another lawyer's calendar. */}
        {selectedSlot && (
          <EventDetailModal
            open
            title={selectedSlot.title}
            description={selectedSlot.description}
            start={selectedSlot.start}
            end={selectedSlot.end}
            meta={[
              { label: "Lawyer", value: selectedSlot.lawyerName },
              { label: "Status", value: selectedSlot.status },
            ]}
            onClose={() => setSelectedSlot(null)}
          />
        )}
      </div>
    </div>
  );
};

export default LawyerScheduleOverview;
