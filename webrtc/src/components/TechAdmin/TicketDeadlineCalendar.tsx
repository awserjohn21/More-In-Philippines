import React, { useEffect, useMemo, useState } from "react";
import api from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import AppCalendar from "../Calendar/AppCalendar";
import { detectUserCountry } from "../Calendar/timezone";
import { useHolidays } from "../Calendar/useHolidays";
import type { AppCalendarEvent } from "../Calendar/calendarTypes";

interface TicketItem {
  id: number;
  title: string;
  severity: string;
  needs_attention: boolean;
  due_date: string | null;
  status: string;
}

const SEVERITY_COLOR: Record<string, string> = {
  critical: "#dc2626",
  grave: "#ea580c",
  serious: "#f59e0b",
  normal: "#3b82f6",
  minor: "#94a3b8",
  wishlist: "#94a3b8",
};

const NON_RESOLVED_BUCKETS = ["free", "ongoing", "escalated"] as const;

/**
 * Tech Admin (read-only) view of ticket due dates, color-coded by severity and flagged
 * red when `needs_attention` (SLA-overdue). Distinct data source from the Super
 * Admin/Paralegal schedule-overview calendar (`GET /db_api/admin/all_unavailable_slots`,
 * lawyer availability) — no leakage risk between the two.
 */
const TicketDeadlineCalendar: React.FC = () => {
  const [events, setEvents] = useState<AppCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  useEffect(() => {
    const fetchTickets = async () => {
      try {
        setLoading(true);
        const results = await Promise.all(
          NON_RESOLVED_BUCKETS.map((bucket) =>
            api.get<TicketItem[]>(`/api/tickets?bucket=${bucket}`).then((r) => r.data)
          )
        );
        const tickets = results.flat().filter((t) => t.due_date);

        const calendarEvents: AppCalendarEvent[] = tickets.map((t) => ({
          id: `ticket-${t.id}`,
          title: t.title,
          start: t.due_date as string,
          end: t.due_date as string,
          allDay: false,
          backgroundColor: t.needs_attention ? "#dc2626" : SEVERITY_COLOR[t.severity] ?? "#3b82f6",
          extendedProps: { ticketId: t.id, severity: t.severity, status: t.status },
        }));

        setEvents(calendarEvents);
      } catch (err) {
        console.error("[TicketDeadlineCalendar] failed to load tickets:", err);
        showAlert("Could not load ticket deadlines. Please refresh to try again.", "warning");
        setEvents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchTickets();
  }, []);

  const allEvents = useMemo(() => [...events], [events]);

  return (
    <div>
      <h1 style={{ fontSize: "1.5rem", fontWeight: 700, marginBottom: "0.5rem" }}>
        Ticket Deadline Calendar
      </h1>
      <p style={{ color: "#6b7280", marginBottom: "1rem", fontSize: "0.875rem" }}>
        Support ticket due dates, color-coded by severity. Red = flagged overdue by the SLA worker.
      </p>
      {loading ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading…</div>
      ) : (
        <AppCalendar
          mode="view"
          events={allEvents}
          holidays={holidays}
          initialView="dayGridMonth"
          onVisibleRangeChange={onVisibleRangeChange}
        />
      )}
    </div>
  );
};

export default TicketDeadlineCalendar;
