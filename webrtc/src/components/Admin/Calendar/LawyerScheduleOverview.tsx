import React, { useState, useEffect, useMemo } from "react";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import AppCalendar from "../../Calendar/AppCalendar";
import { detectUserCountry } from "../../Calendar/timezone";
import { useHolidays } from "../../Calendar/useHolidays";
import { fetchLawyerResources } from "./lawyerResources";
import type { AppCalendarEvent } from "../../Calendar/calendarTypes";
import styles from "./LawyerCalendar.module.css";

interface UnavailableSlot {
  id: number;
  lawyer_id: number;
  client_id: number | null;
  start_time: string;
  end_time: string;
  status: "booked" | "unavailable" | "cancelled";
  reason: string | null;
}

/**
 * SuperAdmin resource-timeline view showing all approved lawyers' schedules side-by-side.
 * Each lawyer is a resource (row), with their unavailable slots displayed across a time axis.
 * Read-only: no drag/resize/edit capabilities in this initial version.
 */
const LawyerScheduleOverview: React.FC = () => {
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [events, setEvents] = useState<AppCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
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
          .map((slot) => ({
            id: `slot-${slot.id}`,
            start: slot.start_time,
            end: slot.end_time,
            display: "background",
            backgroundColor: slot.status === "booked" ? "#fff3cd" : "#f8d7da",
            resourceId: String(slot.lawyer_id),
            editable: false,
            extendedProps: {
              slotId: slot.id,
              lawyerId: slot.lawyer_id,
              status: slot.status,
              reason: slot.reason,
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
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default LawyerScheduleOverview;
