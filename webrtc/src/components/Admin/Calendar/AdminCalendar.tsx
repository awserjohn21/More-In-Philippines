import React, { useEffect, useMemo, useState } from "react";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import AppCalendar from "../../Calendar/AppCalendar";
import EventDetailModal from "../../Calendar/EventDetailModal";
import { detectUserCountry, toRealUtcDate } from "../../Calendar/timezone";
import { useHolidays } from "../../Calendar/useHolidays";
import { fetchLawyerResources } from "./lawyerResources";
import { fetchParalegalResources } from "./paralegalResources";
import {
  fetchAdminCalendarEvents,
  createOwnEvent,
  assignTask,
  updateAdminCalendarEvent,
  deleteAdminCalendarEvent,
  updateTaskStatus,
  type AdminCalendarEventResponse,
  type TaskStatus,
} from "./adminCalendarApi";
import TaskAssignModal from "./TaskAssignModal";
import TaskStatusControl from "./TaskStatusControl";
import PersonalEventModal, { type PersonalEventFormValues } from "./PersonalEventModal";
import { getActiveAuthContext, getCurrentUserId } from "../../Utils/AuthContext";
import { useTokenState } from "../../States/AuthStates";
import api from "../../Utils/apiClient";
import type { AppCalendarEvent, AppCalendarEventClickInfo } from "../../Calendar/calendarTypes";
import styles from "./LawyerCalendar.module.css";

// ---- Lawyers resource-view types — byte-for-byte the old LawyerScheduleOverview code path ----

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

interface SelectedLawyerSlot {
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  status: string;
  lawyerName: string;
}

// ---- Shared helpers for the Admin Calendar's own event model ----

const TASK_STATUS_COLOR: Record<TaskStatus, string> = {
  pending: "#e5e7eb",
  in_progress: "#fef9c3",
  done: "#d1fae5",
};

function adminEventColor(e: AdminCalendarEventResponse): string {
  if (e.event_type === "task") return TASK_STATUS_COLOR[(e.task_status as TaskStatus) || "pending"];
  if (e.event_type === "note") return "#e0e7ff";
  return "#f8d7da";
}

function adminEventLabel(e: AdminCalendarEventResponse): string {
  if (e.title) return e.title;
  if (e.event_type === "task") return "Task";
  if (e.event_type === "note") return "Note";
  return "Unavailable";
}

function toAppCalendarEvent(e: AdminCalendarEventResponse, withResource: boolean): AppCalendarEvent {
  return {
    id: `event-${e.id}`,
    start: e.start_time,
    end: e.end_time,
    title: adminEventLabel(e),
    backgroundColor: adminEventColor(e),
    resourceId: withResource ? String(e.owner_user_id) : undefined,
    // Edits happen through the detail modal, never by dragging — every event is non-editable
    // at the calendar-interaction level regardless of who owns it.
    editable: false,
    extendedProps: { raw: e },
  };
}

/**
 * Own-calendar pane: personal events (create/edit/delete) plus, for whoever they're assigned
 * to, tasks (status-only). Shared by the Host's "My Calendar" segment and the Paralegal's
 * entire calendar — both are just `GET .../events?scope=own` read through the same lens.
 */
const OwnCalendarPane: React.FC<{ myUserId: number | null }> = ({ myUserId }) => {
  const [rows, setRows] = useState<AdminCalendarEventResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  const [selected, setSelected] = useState<{
    row: AdminCalendarEventResponse;
    start: Date;
    end: Date;
  } | null>(null);
  const [showEventModal, setShowEventModal] = useState(false);
  const [editingRow, setEditingRow] = useState<AdminCalendarEventResponse | null>(null);
  const [pendingRange, setPendingRange] = useState<{ start: Date; end: Date } | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState<number | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      const data = await fetchAdminCalendarEvents("own");
      setRows(data.filter((r) => r.status !== "cancelled"));
    } catch (err) {
      console.error("[AdminCalendar] Failed to load own calendar:", err);
      showAlert("Could not load your calendar. Please refresh to try again.", "warning");
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const events = useMemo(() => rows.map((r) => toAppCalendarEvent(r, false)), [rows]);

  const handleSelectSlot = (start: Date, end: Date) => {
    setEditingRow(null);
    setPendingRange({ start: toRealUtcDate(start), end: toRealUtcDate(end) });
    setShowEventModal(true);
  };

  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    const row = info.extendedProps.raw as AdminCalendarEventResponse;
    setSelected({ row, start: toRealUtcDate(info.start), end: toRealUtcDate(info.end) });
  };

  const handleCreateOrEditSubmit = async (values: PersonalEventFormValues) => {
    try {
      if (editingRow) {
        await updateAdminCalendarEvent(editingRow.id, {
          start_time: values.start.toISOString(),
          end_time: values.end.toISOString(),
          title: values.title,
          description: values.description,
        });
        showAlert("Event updated successfully", "success");
      } else {
        await createOwnEvent({
          start_time: values.start.toISOString(),
          end_time: values.end.toISOString(),
          title: values.title,
          description: values.description || undefined,
        });
        showAlert("Event created successfully", "success");
      }
      setShowEventModal(false);
      setEditingRow(null);
      setPendingRange(null);
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to save own event:", err);
    }
  };

  const handleEditFromDetail = () => {
    if (!selected) return;
    setEditingRow(selected.row);
    setPendingRange({ start: selected.start, end: selected.end });
    setSelected(null);
    setShowEventModal(true);
  };

  const handleDeleteFromDetail = () => {
    if (!selected) return;
    setDeleteTargetId(selected.row.id);
    setSelected(null);
    setShowDeleteModal(true);
  };

  const handleConfirmDelete = async () => {
    if (deleteTargetId === null) return;
    try {
      await deleteAdminCalendarEvent(deleteTargetId);
      showAlert("Event deleted successfully", "success");
      setShowDeleteModal(false);
      setDeleteTargetId(null);
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to delete event:", err);
    }
  };

  const handleStatusChange = async (status: TaskStatus) => {
    if (!selected) return;
    try {
      await updateTaskStatus(selected.row.id, status);
      setSelected({ ...selected, row: { ...selected.row, task_status: status } });
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to update task status:", err);
    }
  };

  const isOwnPersonalEvent = selected?.row.event_type !== "task";
  const isMyTask = selected?.row.event_type === "task" && selected.row.assignee_user_id === myUserId;

  return (
    <div className={styles.calendarCard}>
      {loading ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading calendar...</div>
      ) : (
        <AppCalendar
          mode="manage"
          events={events}
          holidays={holidays}
          availableViews={["dayGridMonth", "timeGridWeek", "timeGridDay"]}
          onVisibleRangeChange={onVisibleRangeChange}
          onSelectSlot={handleSelectSlot}
          onEventClick={handleEventClick}
        />
      )}

      {selected && (
        <EventDetailModal
          open
          title={adminEventLabel(selected.row)}
          description={selected.row.description}
          start={selected.start}
          end={selected.end}
          meta={[
            { label: "Type", value: selected.row.event_type === "task" ? "Task" : "Personal Event" },
            ...(selected.row.event_type === "task"
              ? [{ label: "Status", value: (selected.row.task_status ?? "pending").replace("_", " ") }]
              : []),
          ]}
          extra={
            isMyTask ? (
              <TaskStatusControl
                status={(selected.row.task_status as TaskStatus) ?? "pending"}
                onChange={handleStatusChange}
              />
            ) : undefined
          }
          onEdit={isOwnPersonalEvent ? handleEditFromDetail : undefined}
          onDelete={isOwnPersonalEvent ? handleDeleteFromDetail : undefined}
          onClose={() => setSelected(null)}
        />
      )}

      <PersonalEventModal
        open={showEventModal}
        editing={editingRow !== null}
        initialTitle={editingRow?.title ?? ""}
        initialDescription={editingRow?.description ?? ""}
        initialStart={pendingRange?.start ?? new Date()}
        initialEnd={pendingRange?.end ?? new Date()}
        onSubmit={handleCreateOrEditSubmit}
        onClose={() => {
          setShowEventModal(false);
          setEditingRow(null);
          setPendingRange(null);
        }}
      />

      {showDeleteModal && (
        <div className={styles.modalOverlay} onClick={() => setShowDeleteModal(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Delete Event</h3>
            <p style={{ marginBottom: "20px" }}>Are you sure you want to delete this event?</p>
            <div className={styles.modalActions}>
              <button className={styles.cancelButton} onClick={() => setShowDeleteModal(false)}>
                Keep
              </button>
              <button
                className={styles.submitButton}
                onClick={handleConfirmDelete}
                style={{ backgroundColor: "#dc3545" }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Host's "Paralegals" resource-timeline: assign tasks, track every paralegal's schedule. */
const ParalegalsResourceView: React.FC<{ myUserId: number | null }> = ({ myUserId }) => {
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [rows, setRows] = useState<AdminCalendarEventResponse[]>([]);
  const [loading, setLoading] = useState(true);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  const [showAssignModal, setShowAssignModal] = useState(false);
  const [assignRange, setAssignRange] = useState<{ start: Date; end: Date } | null>(null);

  const [selected, setSelected] = useState<{
    row: AdminCalendarEventResponse;
    start: Date;
    end: Date;
    ownerName: string;
  } | null>(null);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  const load = async () => {
    // Fetched independently, not via Promise.all: a failure in one (e.g. calendar_events
    // schema drift on a DB missing migrations 048/049) must not blank out the other — the
    // paralegal roster and the event list are unrelated data sources, and coupling them here
    // previously made "no paralegals found" the visible symptom of an events-fetch 500.
    setLoading(true);
    try {
      setResources(await fetchParalegalResources());
    } catch (err) {
      console.error("[AdminCalendar] Failed to load paralegal resources:", err);
      showAlert("Could not load the paralegal roster. Please refresh to try again.", "warning");
      setResources([]);
    }
    try {
      const data = await fetchAdminCalendarEvents("all");
      setRows(data.filter((r) => r.status !== "cancelled"));
    } catch (err) {
      console.error("[AdminCalendar] Failed to load paralegal calendar events:", err);
      showAlert("Could not load the paralegals' calendar events. Please refresh to try again.", "warning");
      setRows([]);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const events = useMemo(() => rows.map((r) => toAppCalendarEvent(r, true)), [rows]);

  const resourceName = (ownerUserId: number) =>
    resources.find((r) => r.id === String(ownerUserId))?.title ?? `User #${ownerUserId}`;

  // The underlying calendar library's select callback doesn't forward which resource row was
  // clicked (see AppCalendar's `select` handler), so the assignee is always chosen explicitly
  // in TaskAssignModal's dropdown rather than inferred from the click location.
  const handleSelectSlot = (start: Date, end: Date) => {
    setAssignRange({ start: toRealUtcDate(start), end: toRealUtcDate(end) });
    setShowAssignModal(true);
  };

  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    const row = info.extendedProps.raw as AdminCalendarEventResponse;
    setSelected({
      row,
      start: toRealUtcDate(info.start),
      end: toRealUtcDate(info.end),
      ownerName: resourceName(row.owner_user_id),
    });
  };

  const handleAssignSubmit = async (body: Parameters<typeof assignTask>[0]) => {
    try {
      await assignTask(body);
      showAlert("Task assigned successfully", "success");
      setShowAssignModal(false);
      setAssignRange(null);
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to assign task:", err);
    }
  };

  const canManage = selected?.row.event_type === "task" && selected.row.created_by_user_id === myUserId;

  const handleEditSubmit = async (values: PersonalEventFormValues) => {
    if (!selected) return;
    try {
      await updateAdminCalendarEvent(selected.row.id, {
        start_time: values.start.toISOString(),
        end_time: values.end.toISOString(),
        title: values.title,
        description: values.description,
      });
      showAlert("Task updated successfully", "success");
      setShowEditModal(false);
      setSelected(null);
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to update task:", err);
    }
  };

  const handleConfirmDelete = async () => {
    if (!selected) return;
    try {
      await deleteAdminCalendarEvent(selected.row.id);
      showAlert("Task deleted successfully", "success");
      setShowDeleteModal(false);
      setSelected(null);
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[AdminCalendar] Failed to delete task:", err);
    }
  };

  return (
    <div className={styles.calendarCard}>
      {loading ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading paralegals schedule...</div>
      ) : resources.length === 0 ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>No paralegals found</div>
      ) : (
        <AppCalendar
          mode="manage"
          events={events}
          holidays={holidays}
          resources={resources}
          initialView="resourceTimelineWeek"
          availableViews={[
            "dayGridMonth",
            "timeGridWeek",
            "resourceTimelineDay",
            "resourceTimelineWeek",
            "resourceTimelineMonth",
          ]}
          onVisibleRangeChange={onVisibleRangeChange}
          onSelectSlot={handleSelectSlot}
          onEventClick={handleEventClick}
        />
      )}

      {selected && !showEditModal && (
        <EventDetailModal
          open
          title={adminEventLabel(selected.row)}
          description={selected.row.description}
          start={selected.start}
          end={selected.end}
          meta={[
            { label: "Paralegal", value: selected.ownerName },
            { label: "Type", value: selected.row.event_type === "task" ? "Task" : "Personal Event" },
            ...(selected.row.event_type === "task"
              ? [{ label: "Status", value: (selected.row.task_status ?? "pending").replace("_", " ") }]
              : []),
          ]}
          onEdit={canManage ? () => setShowEditModal(true) : undefined}
          onDelete={canManage ? () => setShowDeleteModal(true) : undefined}
          onClose={() => setSelected(null)}
        />
      )}

      {selected && showEditModal && (
        <PersonalEventModal
          open
          editing
          initialTitle={selected.row.title ?? ""}
          initialDescription={selected.row.description ?? ""}
          initialStart={selected.start}
          initialEnd={selected.end}
          onSubmit={handleEditSubmit}
          onClose={() => setShowEditModal(false)}
        />
      )}

      <TaskAssignModal
        open={showAssignModal}
        paralegals={resources}
        initialStart={assignRange?.start ?? new Date()}
        initialEnd={assignRange?.end ?? new Date()}
        onSubmit={handleAssignSubmit}
        onClose={() => {
          setShowAssignModal(false);
          setAssignRange(null);
        }}
      />

      {showDeleteModal && (
        <div className={styles.modalOverlay} onClick={() => setShowDeleteModal(false)}>
          <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
            <h3 className={styles.modalTitle}>Delete Task</h3>
            <p style={{ marginBottom: "20px" }}>Are you sure you want to delete this task?</p>
            <div className={styles.modalActions}>
              <button className={styles.cancelButton} onClick={() => setShowDeleteModal(false)}>
                Keep
              </button>
              <button
                className={styles.submitButton}
                onClick={handleConfirmDelete}
                style={{ backgroundColor: "#dc3545" }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Host's "Lawyers" resource-timeline — byte-for-byte the old LawyerScheduleOverview code path. */
const LawyersResourceView: React.FC = () => {
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [events, setEvents] = useState<AppCalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSlot, setSelectedSlot] = useState<SelectedLawyerSlot | null>(null);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);

        const lawyerResources = await fetchLawyerResources();
        setResources(lawyerResources);

        const { data: slots } = await api.get<UnavailableSlot[]>("/db_api/admin/all_unavailable_slots");

        const appEvents: AppCalendarEvent[] = slots
          .filter((slot) => slot.status !== "cancelled")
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
        console.error("[AdminCalendar] Failed to load lawyers view:", err);
        showAlert("Could not load schedule overview. Please refresh to try again.", "warning");
        setResources([]);
        setEvents([]);
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, []);

  const handleEventClick = (info: AppCalendarEventClickInfo) => {
    const lawyerId = String(info.extendedProps.lawyerId);
    const status = (info.extendedProps.status as string) || "unavailable";

    setSelectedSlot({
      title: info.title || (status === "booked" ? "Booked" : "Unavailable"),
      description:
        (info.extendedProps.description as string | null) ||
        (info.extendedProps.reason as string | null) ||
        null,
      start: toRealUtcDate(info.start),
      end: toRealUtcDate(info.end),
      status: status === "booked" ? "Booked" : "Unavailable",
      lawyerName: resources.find((r) => r.id === lawyerId)?.title ?? `Lawyer #${lawyerId}`,
    });
  };

  return (
    <div className={styles.calendarCard}>
      {loading ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>Loading schedule overview...</div>
      ) : resources.length === 0 ? (
        <div style={{ padding: "2rem", textAlign: "center", color: "#6b7280" }}>No approved lawyers found</div>
      ) : (
        <AppCalendar
          mode="view"
          events={events}
          holidays={holidays}
          resources={resources}
          initialView="resourceTimelineWeek"
          availableViews={[
            "dayGridMonth",
            "timeGridWeek",
            "resourceTimelineDay",
            "resourceTimelineWeek",
            "resourceTimelineMonth",
          ]}
          onVisibleRangeChange={onVisibleRangeChange}
          onEventClick={handleEventClick}
        />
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
  );
};

type HostSegment = "mine" | "paralegals" | "lawyers";

const SEGMENTS: { key: HostSegment; label: string }[] = [
  { key: "mine", label: "My Calendar" },
  { key: "paralegals", label: "Paralegals" },
  { key: "lawyers", label: "Lawyers" },
];

const HostCalendarView: React.FC<{ myUserId: number | null }> = ({ myUserId }) => {
  const [segment, setSegment] = useState<HostSegment>("mine");

  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>Admin Calendar</h1>
          {/* Wraps: .addButton's 1.5rem side padding is fixed, so the three segments
              cannot shrink below ~355px, and the module's 768px block restyles .header
              and .addButton but never this inner row. */}
          <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
            {SEGMENTS.map((s) => (
              <button
                key={s.key}
                onClick={() => setSegment(s.key)}
                className={styles.addButton}
                style={{
                  backgroundColor: segment === s.key ? undefined : "#e5e7eb",
                  color: segment === s.key ? undefined : "#374151",
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {segment === "mine" && <OwnCalendarPane myUserId={myUserId} />}
        {segment === "paralegals" && <ParalegalsResourceView myUserId={myUserId} />}
        {segment === "lawyers" && <LawyersResourceView />}
      </div>
    </div>
  );
};

const ParalegalCalendarView: React.FC<{ myUserId: number | null }> = ({ myUserId }) => {
  return (
    <div className={styles.wrapper}>
      <div className={styles.container}>
        <div className={styles.header}>
          <h1 className={styles.title}>My Calendar</h1>
        </div>
        <OwnCalendarPane myUserId={myUserId} />
      </div>
    </div>
  );
};

/**
 * The `schedule` tab's Admin Calendar — shared by Super Admin (Host) and Paralegal, branching
 * on role. Host: personal events, task assignment, and a Lawyers/Paralegals resource-timeline
 * toggle. Paralegal: personal events and status updates on tasks assigned to them, no resource
 * view (a single person's calendar has no resource axis to show).
 */
const AdminCalendar: React.FC = () => {
  const accessToken = useTokenState((state) => state.accessToken);
  const myUserId = useMemo(() => getCurrentUserId(accessToken), [accessToken]);
  const role = getActiveAuthContext();

  if (role === "paralegal") return <ParalegalCalendarView myUserId={myUserId} />;
  return <HostCalendarView myUserId={myUserId} />;
};

export default AdminCalendar;