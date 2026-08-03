import React, { useEffect, useMemo, useState } from "react";
import api, { extractApiError } from "../Utils/apiClient";
import { showAlert } from "../Utils/AlertContext";
import AppCalendar from "../Calendar/AppCalendar";
import EventDetailModal from "../Calendar/EventDetailModal";
import { detectUserCountry, toRealUtcDate } from "../Calendar/timezone";
import { useHolidays } from "../Calendar/useHolidays";
import type {
  AppCalendarEvent,
  AppCalendarEventClickInfo,
  AppCalendarEventDropInfo,
} from "../Calendar/calendarTypes";

interface TicketItem {
  id: number;
  title: string;
  /** Already returned by GET /api/tickets (see TICKET_COLUMNS) — used as the modal's description. */
  body: string;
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
 * A due date is a single instant, but a zero-duration event is nearly impossible to grab and
 * drag. Each ticket is rendered as a nominal span starting at its deadline, purely so it has a
 * draggable body — resize is deliberately disabled (`durationEditable: false` below), since a
 * ticket has one deadline, not a range: "resize" would just be a second, more confusing way to
 * set the same value a drag already sets, snapping the whole chip to wherever the trailing edge
 * landed rather than actually extending anything.
 */
const NOMINAL_DURATION_MS = 30 * 60 * 1000;

/** Builds the start/end pair a ticket chip renders with, given its deadline. */
function spanForDueDate(due: Date): { start: string; end: string } {
  return {
    start: due.toISOString(),
    end: new Date(due.getTime() + NOMINAL_DURATION_MS).toISOString(),
  };
}

/** What the detail modal is currently showing. Null when closed. */
interface SelectedTicket {
  ticketId: number;
  title: string;
  body: string;
  severity: string;
  status: string;
  needsAttention: boolean;
  dueDate: Date;
}

/**
 * Tech Admin view of ticket due dates, color-coded by severity and flagged red when
 * `needs_attention` (SLA-overdue). Distinct data source from the Super Admin/Paralegal
 * schedule-overview calendar (`GET /db_api/admin/all_unavailable_slots`, lawyer availability)
 * — no leakage risk between the two.
 *
 * Deadlines are draggable: dropping a ticket PATCHes its `due_date`. This is the one path where
 * `due_date` is client-supplied (create/escalate both derive it server-side from severity), so
 * the backend gates it on the same tab pair as the list and writes an audit-log entry.
 */
const TicketDeadlineCalendar: React.FC = () => {
  const [events, setEvents] = useState<AppCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTicket, setSelectedTicket] = useState<SelectedTicket | null>(null);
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

        const calendarEvents: AppCalendarEvent[] = tickets.map((t) => {
          const due = new Date(t.due_date as string);
          return {
            id: `ticket-${t.id}`,
            title: t.title,
            ...spanForDueDate(due),
            allDay: false,
            // Drag is still allowed (inherited from mode="manage"); resize is explicitly off.
            durationEditable: false,
            backgroundColor: t.needs_attention ? "#dc2626" : SEVERITY_COLOR[t.severity] ?? "#3b82f6",
            extendedProps: {
              ticketId: t.id,
              severity: t.severity,
              status: t.status,
              body: t.body,
              needsAttention: t.needs_attention,
            },
          };
        });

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

  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    setSelectedTicket({
      ticketId: info.extendedProps.ticketId as number,
      title: info.title || "Ticket",
      body: (info.extendedProps.body as string) || "",
      severity: (info.extendedProps.severity as string) || "normal",
      status: (info.extendedProps.status as string) || "",
      needsAttention: Boolean(info.extendedProps.needsAttention),
      // Fake-local → real UTC, the same boundary conversion the rest of the calendar does.
      dueDate: toRealUtcDate(info.start),
    });
  };

  /**
   * Persists a new deadline and re-renders the chip from it. On failure the calendar is reverted,
   * so the UI never shows a position that isn't in the database — the bug this whole change fixes.
   */
  const persistDueDate = async (
    ticketId: number,
    newDueDate: Date,
    revert: () => void,
    successMessage: string
  ) => {
    try {
      await api.patch(`/api/tickets/${ticketId}/due-date`, {
        due_date: newDueDate.toISOString(),
      });
      setEvents((prev) =>
        prev.map((e) => (e.id === `ticket-${ticketId}` ? { ...e, ...spanForDueDate(newDueDate) } : e))
      );
      showAlert(successMessage, "success");
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[TicketDeadlineCalendar] failed to update due date:", err);
      revert();
    }
  };

  /** Drag the whole chip → its new START is the new deadline. Resize is disabled — see above. */
  const handleEventDrop = (info: AppCalendarEventDropInfo) =>
    persistDueDate(
      info.extendedProps.ticketId as number,
      // Fake-local → real UTC, the same boundary conversion the rest of the calendar does.
      toRealUtcDate(info.start),
      info.revert,
      "Ticket deadline rescheduled"
    );

  return (
    <div>
      <h1 style={{ fontSize: "1.5rem", fontWeight: 700, marginBottom: "0.5rem" }}>
        Ticket Deadline Calendar
      </h1>
      <p style={{ color: "#6b7280", marginBottom: "1rem", fontSize: "0.875rem" }}>
        Support ticket due dates, color-coded by severity. Red = flagged overdue by the SLA worker.
        Click a ticket for details, or drag it to reschedule its deadline.
      </p>
      {loading ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading…</div>
      ) : (
        <>
          {/*
            "manage" is the only mode that enables dragging. It also turns on `selectable`, but no
            onSelectSlot/onDateClick is passed, so range selection is inert here.
          */}
          <AppCalendar
            mode="manage"
            events={allEvents}
            holidays={holidays}
            initialView="dayGridMonth"
            onVisibleRangeChange={onVisibleRangeChange}
            onEventClick={handleEventClick}
            onEventDrop={handleEventDrop}
          />
          {selectedTicket && (
            <EventDetailModal
              open
              title={selectedTicket.title}
              description={selectedTicket.body}
              start={selectedTicket.dueDate}
              end={selectedTicket.dueDate}
              meta={[
                { label: "Severity", value: selectedTicket.severity },
                { label: "Status", value: selectedTicket.status },
                { label: "SLA", value: selectedTicket.needsAttention ? "Overdue" : "On track" },
              ]}
              onClose={() => setSelectedTicket(null)}
            />
          )}
        </>
      )}
    </div>
  );
};

export default TicketDeadlineCalendar;
