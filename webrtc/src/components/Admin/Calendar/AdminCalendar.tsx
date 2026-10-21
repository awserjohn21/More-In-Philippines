import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Box, Button, Chip, Typography, useMediaQuery } from "@mui/material";
import { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import AppCalendar from "../../Calendar/AppCalendar";
import EventDetailModal from "../../Calendar/EventDetailModal";
import { detectUserCountry, toRealUtcDate } from "../../Calendar/timezone";
import { useHolidays } from "../../Calendar/useHolidays";
import { useTheme } from "@mui/material/styles";
import { HostPageHeader } from "../../SuperAdmin/hostChrome";
import { VIEWS, isCustomView, periodRange, stepDate, type ViewKey } from "./views/viewCatalog";
import WeeklyView from "./views/WeeklyView";
import DailyView from "./views/DailyView";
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
  type CalendarWindow,
  type TaskStatus,
} from "./adminCalendarApi";
import { useWindowedRows } from "./useWindowedRows";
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

/** Event fills are handed to the calendar library as colour strings and written into inline
 *  styles, so they cannot be theme tokens or CSS custom properties — they have to be resolved
 *  from the palette at render time and passed down. */
export interface EventPalette {
  pending: string;
  inProgress: string;
  done: string;
  note: string;
  unavailable: string;
  booked: string;
}

export function useEventPalette(): EventPalette {
  const theme = useTheme();
  return useMemo(() => ({
    pending: theme.palette.text.secondary,
    inProgress: theme.palette.warning.main,
    done: theme.palette.success.main,
    note: theme.palette.info.main,
    unavailable: theme.palette.error.main,
    // A booking is not a warning; it was sharing amber with in-progress tasks, which made
    // the two indistinguishable in the lawyer scope.
    booked: theme.palette.primary.main,
  }), [theme]);
}

function adminEventColor(e: AdminCalendarEventResponse, palette: EventPalette): string {
  if (e.event_type === "task") {
    const status = (e.task_status as TaskStatus) || "pending";
    if (status === "in_progress") return palette.inProgress;
    if (status === "done") return palette.done;
    return palette.pending;
  }
  if (e.event_type === "note") return palette.note;
  return palette.unavailable;
}

function adminEventLabel(e: AdminCalendarEventResponse): string {
  if (e.title) return e.title;
  if (e.event_type === "task") return "Task";
  if (e.event_type === "note") return "Note";
  return "Unavailable";
}

function toAppCalendarEvent(e: AdminCalendarEventResponse, withResource: boolean, palette: EventPalette): AppCalendarEvent {
  return {
    id: `event-${e.id}`,
    start: e.start_time,
    end: e.end_time,
    title: adminEventLabel(e),
    backgroundColor: adminEventColor(e, palette),
    resourceId: withResource ? String(e.owner_user_id) : undefined,
    // Edits happen through the detail modal, never by dragging — every event is non-editable
    // at the calendar-interaction level regardless of who owns it.
    editable: false,
    extendedProps: { raw: e },
  };
}

// Module-level, so useWindowedRows gets the same functions on every render and loads only when
// the dates on screen change.
const notCancelled = (rows: AdminCalendarEventResponse[]) => rows.filter((r) => r.status !== "cancelled");
const fetchOwnEvents = (w: CalendarWindow) => fetchAdminCalendarEvents("own", w).then(notCancelled);
const fetchParalegalEvents = (w: CalendarWindow) => fetchAdminCalendarEvents("all", w).then(notCancelled);
const fetchLawyerSlots = async (w: CalendarWindow) => {
  const { data } = await api.get<UnavailableSlot[]>("/db_api/admin/all_unavailable_slots", {
    params: { from: w.start.toISOString(), to: w.end.toISOString() },
  });
  return data.filter((slot) => slot.status !== "cancelled");
};
const ownEventsFailed = (err: unknown) => {
  console.error("[AdminCalendar] Failed to load own calendar:", err);
  showAlert("Could not load your calendar. Please refresh to try again.", "warning");
};
const paralegalEventsFailed = (err: unknown) => {
  console.error("[AdminCalendar] Failed to load paralegal calendar events:", err);
  showAlert("Could not load the paralegals' calendar events. Please refresh to try again.", "warning");
};
const lawyerSlotsFailed = (err: unknown) => {
  console.error("[AdminCalendar] Failed to load lawyers view:", err);
  showAlert("Could not load schedule overview. Please refresh to try again.", "warning");
};

/**
 * Makes the library month grid fit the shell's fixed stage instead of growing past it.
 *
 * A month that starts late enough in the week spills into a sixth row (e.g. March 2026 —
 * 1st on a Sunday, 31 days), and the grid's rows are `auto` by default, so those months
 * rendered taller than the 544px stage and pushed out of the panel. `height: "100%"` fills
 * the stage exactly; `dayMaxEvents` divides it into equal rows and moves whatever no longer
 * fits in a day cell behind a "+N more" link. Five-row and six-row months now occupy the
 * same box, which is the whole point of the stage being fixed.
 *
 * Applied to all three scope panes because only the Monthly view reaches the library at all
 * (Weekly and Daily are our own components — see `viewCatalog`), so this *is* the month grid.
 */
const MONTH_GRID_FIT = { height: "100%", dayMaxEvents: true } as const;

/**
 * Own-calendar pane: personal events (create/edit/delete) plus, for whoever they're assigned
 * to, tasks (status-only). Shared by the Host's "My Calendar" segment and the Paralegal's
 * entire calendar — both are just `GET .../events?scope=own` read through the same lens.
 */
/** Props every scope pane takes so the shell owns the view, the period label and the
 *  item count, instead of each pane growing its own copy of the chrome. */
interface PaneProps {
  viewKey: ViewKey;
  /** Shell-owned current date: navigation lives above the stage, not inside the calendar. */
  date: Date;
  onRange: (start: Date, end: Date) => void;
  onItems: (items: AppCalendarEvent[]) => void;
}

const OwnCalendarPane: React.FC<PaneProps & { myUserId: number | null }> = ({ myUserId, viewKey, date, onRange, onItems }) => {
  const { rows, loaded, reload: load } = useWindowedRows(viewKey, date, fetchOwnEvents, ownEventsFailed);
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

  const palette = useEventPalette();
  const events = useMemo(() => rows.map((r) => toAppCalendarEvent(r, false, palette)), [rows, palette]);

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

  useEffect(() => { onItems(events); }, [events, onItems]);

  const isOwnPersonalEvent = selected?.row.event_type !== "task";
  const isMyTask = selected?.row.event_type === "task" && selected.row.assignee_user_id === myUserId;

  return (
    <div className={styles.calendarCard}>
      {!loaded ? (
        <Box sx={{ p: 4, textAlign: "center", color: "text.secondary" }}>Loading calendar…</Box>
      ) : (
        isCustomView(viewKey) ? (
          viewKey === "weekly" ? (
            <WeeklyView
              events={events}
              date={date}
              holidays={holidays}
              onEventClick={handleEventClick}
              onSelectSlot={handleSelectSlot}
            />
          ) : (
            <DailyView
              events={events}
              date={date}
              holidays={holidays}
              onEventClick={handleEventClick}
              onSelectSlot={handleSelectSlot}
            />
          )
        ) : (
        <AppCalendar
          mode="manage"
          events={events}
          holidays={holidays}
          initialView={VIEWS[viewKey].view}
          date={date}
          availableViews={[]}
          {...MONTH_GRID_FIT}
          onVisibleRangeChange={(start, end) => { onVisibleRangeChange(start, end); onRange(start, end); }}
          onSelectSlot={handleSelectSlot}
          onEventClick={handleEventClick}
        />
        )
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
              <Button
                variant="contained"
                color="error"
                onClick={handleConfirmDelete}
                sx={{ textTransform: "none" }}
              >
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Host's "Paralegals" resource-timeline: assign tasks, track every paralegal's schedule. */
const ParalegalsResourceView: React.FC<PaneProps & { myUserId: number | null }> = ({ myUserId, viewKey, date, onRange, onItems }) => {
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [resourcesLoaded, setResourcesLoaded] = useState(false);
  const { rows, loaded, reload: load } = useWindowedRows(viewKey, date, fetchParalegalEvents, paralegalEventsFailed);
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

  // Fetched independently of the events, not via Promise.all: a failure in one (e.g.
  // calendar_events schema drift on a DB missing migrations 048/049) must not blank out the
  // other — the paralegal roster and the event list are unrelated data sources, and coupling
  // them here previously made "no paralegals found" the visible symptom of an events-fetch 500.
  // The roster loads once; the events follow the dates on screen.
  useEffect(() => {
    fetchParalegalResources()
      .then(setResources)
      .catch((err) => {
        console.error("[AdminCalendar] Failed to load paralegal resources:", err);
        showAlert("Could not load the paralegal roster. Please refresh to try again.", "warning");
        setResources([]);
      })
      .finally(() => setResourcesLoaded(true));
  }, []);

  const palette = useEventPalette();
  // The resource lane used to say whose event this was. Without it the title carries the
  // owner, which is why this pane still loads the roster.
  const events = useMemo(
    () =>
      rows.map((r) => {
        const e = toAppCalendarEvent(r, true, palette);
        const owner = resources.find((res) => res.id === String(r.owner_user_id))?.title;
        return owner ? { ...e, title: `${owner} · ${e.title}` } : e;
      }),
    [rows, palette, resources],
  );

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

  useEffect(() => { onItems(events); }, [events, onItems]);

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
      {!loaded || !resourcesLoaded ? (
        <Box sx={{ p: 4, textAlign: "center", color: "text.secondary" }}>Loading paralegals schedule…</Box>
      ) : resources.length === 0 ? (
        <Box sx={{ p: 4, textAlign: "center", color: "text.secondary" }}>No paralegals found</Box>
      ) : (
        isCustomView(viewKey) ? (
          viewKey === "weekly" ? (
            <WeeklyView
              events={events}
              date={date}
              holidays={holidays}
              onEventClick={handleEventClick}
              onSelectSlot={handleSelectSlot}
            />
          ) : (
            <DailyView
              events={events}
              date={date}
              holidays={holidays}
              onEventClick={handleEventClick}
              onSelectSlot={handleSelectSlot}
            />
          )
        ) : (
        <AppCalendar
          mode="manage"
          events={events}
          holidays={holidays}
          resources={resources}
          initialView={VIEWS[viewKey].view}
          date={date}
          availableViews={[]}
          {...MONTH_GRID_FIT}
          onVisibleRangeChange={(start, end) => { onVisibleRangeChange(start, end); onRange(start, end); }}
          onSelectSlot={handleSelectSlot}
          onEventClick={handleEventClick}
        />
        )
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
              <Button
                variant="contained"
                color="error"
                onClick={handleConfirmDelete}
                sx={{ textTransform: "none" }}
              >
                Delete
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** Host's "Lawyers" resource-timeline — byte-for-byte the old LawyerScheduleOverview code path. */
const LawyersResourceView: React.FC<PaneProps> = ({ viewKey, date, onRange, onItems }) => {
  const palette = useEventPalette();
  const [resources, setResources] = useState<{ id: string; title: string }[]>([]);
  const [resourcesLoaded, setResourcesLoaded] = useState(false);
  const { rows: slots, loaded } = useWindowedRows(viewKey, date, fetchLawyerSlots, lawyerSlotsFailed);
  const [selectedSlot, setSelectedSlot] = useState<SelectedLawyerSlot | null>(null);
  const { holidays, onVisibleRangeChange } = useHolidays(detectUserCountry() ?? "PH");

  // The roster loads once; the slots follow the dates on screen.
  useEffect(() => {
    fetchLawyerResources()
      .then(setResources)
      .catch((err) => {
        lawyerSlotsFailed(err);
        setResources([]);
      })
      .finally(() => setResourcesLoaded(true));
  }, []);

  const events = useMemo<AppCalendarEvent[]>(
    () =>
      slots.map((slot) => ({
        id: `slot-${slot.id}`,
        start: slot.start_time,
        end: slot.end_time,
        // Prefixed with the lawyer, for the same reason as the paralegal pane: the
        // resource lane that used to identify the owner is gone.
        title: `${resources.find((r) => r.id === String(slot.lawyer_id))?.title ?? `Lawyer #${slot.lawyer_id}`} · ${
          slot.title || slot.reason || (slot.status === "booked" ? "Booked" : "Unavailable")
        }`,
        backgroundColor: slot.status === "booked" ? palette.booked : palette.unavailable,
        resourceId: String(slot.lawyer_id),
        editable: false,
        extendedProps: {
          slotId: slot.id,
          lawyerId: slot.lawyer_id,
          status: slot.status,
          reason: slot.reason,
          description: slot.description ?? null,
        },
      })),
    [slots, resources, palette],
  );

  useEffect(() => { onItems(events); }, [events, onItems]);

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
      {!loaded || !resourcesLoaded ? (
        <Box sx={{ p: 4, textAlign: "center", color: "text.secondary" }}>Loading schedule overview…</Box>
      ) : resources.length === 0 ? (
        <Box sx={{ p: 4, textAlign: "center", color: "text.secondary" }}>No approved lawyers found</Box>
      ) : (
        isCustomView(viewKey) ? (
          viewKey === "weekly" ? (
            <WeeklyView events={events} date={date} holidays={holidays} onEventClick={handleEventClick} />
          ) : (
            <DailyView events={events} date={date} holidays={holidays} onEventClick={handleEventClick} />
          )
        ) : (
        <AppCalendar
          mode="view"
          events={events}
          holidays={holidays}
          resources={resources}
          initialView={VIEWS[viewKey].view}
          date={date}
          availableViews={[]}
          {...MONTH_GRID_FIT}
          onVisibleRangeChange={(start, end) => { onVisibleRangeChange(start, end); onRange(start, end); }}
          onEventClick={handleEventClick}
        />
        )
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

type Scope = "mine" | "paralegals" | "lawyers";


/** `views` is the order the segments render in (per the reference); `defaultView` is where
 *  the scope lands when you switch to it — a roster scope opens on its lanes, which is the
 *  reason to go there at all. */
const SCOPES: Record<Scope, { label: string; views: ViewKey[]; defaultView: ViewKey }> = {
  mine: {
    label: "My Calendar",
    views: ["monthly", "weekly", "daily"],
    defaultView: "monthly",
  },
  paralegals: {
    label: "Paralegal",
    views: ["monthly", "weekly", "daily"],
    defaultView: "monthly",
  },
  lawyers: {
    label: "Lawyer",
    views: ["monthly", "weekly", "daily"],
    defaultView: "monthly",
  },
};

/** The period label shown at the right of the page header. `end` from the calendar's
 *  `datesSet` is exclusive, so the inclusive last day is one millisecond earlier. */
/** The period indicator in the page header — which month, week or day is on screen. */
function periodLabel(period: "day" | "week" | "month", cursor: Date): string {
  // UTC, like the grid it labels — a local label would name a different day than the one
  // on screen for anyone east of UTC.
  const UTC = { timeZone: "UTC" } as const;
  if (period === "day") {
    return cursor.toLocaleDateString(undefined, { ...UTC, weekday: "long", month: "short", day: "numeric" });
  }
  if (period === "month") {
    return cursor.toLocaleDateString(undefined, { ...UTC, month: "long", year: "numeric" });
  }
  const monday = new Date(cursor);
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  const sameMonth = monday.getUTCMonth() === sunday.getUTCMonth();
  const from = monday.toLocaleDateString(undefined, { ...UTC, month: "short", day: "numeric" });
  const to = sunday.toLocaleDateString(undefined, sameMonth ? { ...UTC, day: "numeric" } : { ...UTC, month: "short", day: "numeric" });
  return `${from} – ${to}, ${sunday.getUTCFullYear()}`;
}

/** Fixed-height control row. Both rows keep the same height for every scope, so the stage
 *  below never shifts when the scope offers fewer views. */
const controlRowSx = {
  display: "flex", alignItems: "center", gap: 1,
  height: 34, flexWrap: "nowrap", overflowX: "auto",
  "&::-webkit-scrollbar": { display: "none" },
  scrollbarWidth: "none",
} as const;

const AdminCalendarShell: React.FC<{ myUserId: number | null; scopes: Scope[]; title: string }> = ({ myUserId, scopes, title }) => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  // A seven-column month grid is unreadable on a phone, and resource lanes need a
  // horizontal scroll to mean anything. Both stay OFFERED — this only changes where a
  // scope lands by default.
  const defaultFor = (s: Scope): ViewKey => {
    const preferred = SCOPES[s].defaultView;
    if (!isMobile) return preferred;
    const mobileOrder: ViewKey[] = ["daily", "weekly"];
    return mobileOrder.find((v) => SCOPES[s].views.includes(v)) ?? preferred;
  };

  const [scope, setScope] = useState<Scope>(scopes[0]);
  const [viewKey, setViewKey] = useState<ViewKey>(() => defaultFor(scopes[0]));
  const [range, setRange] = useState<{ start: Date; end: Date } | null>(null);
  const [cursor, setCursor] = useState(() => new Date());
  const [items, setItems] = useState<AppCalendarEvent[]>([]);

  const config = SCOPES[scope];
  // Falling back keeps the control honest when a scope doesn't offer the current view —
  // Lawyer has no Monthly, so arriving there from My Calendar must land somewhere real.
  const activeViewKey = config.views.includes(viewKey) ? viewKey : defaultFor(scope);
  const active = VIEWS[activeViewKey];

  const onRange = useCallback((start: Date, end: Date) => setRange({ start, end }), []);
  const onItems = useCallback((next: AppCalendarEvent[]) => setItems(next), []);

  const visibleCount = useMemo(() => {
    // Our views report no visible range, so derive one rather than falling back to the whole
    // list: the label says "this week", and it used to count every event ever loaded.
    const span = isCustomView(activeViewKey) || !range
      ? periodRange(active.period, cursor)
      : range;
    return items.filter((e) => {
      const s = new Date(e.start).getTime();
      const en = e.end ? new Date(e.end).getTime() : s;
      return en > span.start.getTime() && s < span.end.getTime();
    }).length;
  }, [items, range, activeViewKey, active.period, cursor]);

  const paneProps = { viewKey: activeViewKey, date: cursor, onRange, onItems };

  return (
    <Box sx={{ minWidth: 0 }}>
      <HostPageHeader
        title={title}
        eyebrow="Deadlines"
        right={
          <Typography
            sx={{
              fontFamily: '"Cormorant Garamond", Georgia, serif',
              fontSize: "1.2rem", color: "text.primary", whiteSpace: "nowrap",
            }}
          >
            {periodLabel(active.period, cursor)}
          </Typography>
        }
      />

      {scopes.length > 1 && (
        <Box sx={{ ...controlRowSx, justifyContent: "space-between", mb: 1 }}>
          <Box sx={{ display: "flex", gap: 1, flexShrink: 0 }}>
            {scopes.map((key) => {
              const isActive = scope === key;
              return (
                <Chip
                  key={key}
                  label={SCOPES[key].label}
                  onClick={() => { setScope(key); setViewKey(defaultFor(key)); }}
                  sx={{
                    flex: "none", borderRadius: "40px", fontSize: "0.72rem", height: 30,
                    border: "1px solid",
                    borderColor: isActive ? "primary.main" : "divider",
                    bgcolor: isActive ? "primary.main" : "background.paper",
                    color: isActive ? "primary.contrastText" : "text.primary",
                    "&:hover": { bgcolor: isActive ? "primary.dark" : "action.hover" },
                  }}
                />
              );
            })}
          </Box>
        </Box>
      )}

      <Box sx={{ ...controlRowSx, justifyContent: "space-between", mb: 0.5 }}>
        <Box
          sx={{
            display: "flex", gap: 0.5, p: 0.5, borderRadius: "40px",
            bgcolor: "brand.surface2", flexShrink: 0,
          }}
        >
          {config.views.map((key) => {
            const isActive = activeViewKey === key;
            return (
              <Box
                key={key}
                component="button"
                type="button"
                onClick={() => setViewKey(key)}
                sx={{
                  flex: "none", cursor: "pointer", px: 1.75, py: 0.4, borderRadius: "40px",
                  fontSize: "0.72rem", fontWeight: isActive ? 600 : 400,
                  fontFamily: "inherit",
                  border: "1px solid",
                  borderColor: isActive ? "primary.main" : "transparent",
                  bgcolor: isActive ? "background.paper" : "transparent",
                  color: "text.primary",
                }}
              >
                {VIEWS[key].label}
              </Box>
            );
          })}
        </Box>

        {/* The shell owns the date for every view, custom or library, so navigation lives
            here rather than in two different places depending on which one is showing. */}
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexShrink: 0 }}>
            <Button
              size="small"
              aria-label="Previous period"
              onClick={() => setCursor((c) => stepDate(c, active.period, -1))}
              sx={{ minWidth: 32, px: 0, textTransform: "none" }}
            >
              ‹
            </Button>
            <Button
              size="small"
              onClick={() => setCursor(new Date())}
              sx={{ textTransform: "none", fontSize: "0.7rem" }}
            >
              Today
            </Button>
            <Button
              size="small"
              aria-label="Next period"
              onClick={() => setCursor((c) => stepDate(c, active.period, 1))}
              sx={{ minWidth: 32, px: 0, textTransform: "none" }}
            >
              ›
            </Button>
        </Box>
      </Box>

      <Typography sx={{ minHeight: 18, fontSize: "0.66rem", color: "text.secondary", mb: 1 }}>
        {`${visibleCount} item${visibleCount === 1 ? "" : "s"} this ${active.period}, scoped to ${config.label}.`}
      </Typography>

      {/* One fixed stage for every view and scope, so nothing below it moves. */}
      <Box
        sx={{
          height: { xs: "clamp(320px, 60vh, 544px)", sm: 544 }, overflow: "auto", borderRadius: 2,
          border: "1px solid", borderColor: "divider", bgcolor: "background.paper",
        }}
      >
        {scope === "mine" && <OwnCalendarPane myUserId={myUserId} {...paneProps} />}
        {scope === "paralegals" && <ParalegalsResourceView myUserId={myUserId} {...paneProps} />}
        {scope === "lawyers" && <LawyersResourceView {...paneProps} />}
      </Box>
    </Box>
  );
};

/**
 * The `schedule` tab's Admin Calendar — shared by Super Admin (Host) and Paralegal.
 * Host scopes across their own calendar, the paralegal roster and the lawyer roster;
 * a Paralegal sees only their own (a single person's calendar has no resource axis).
 */
const AdminCalendar: React.FC = () => {
  const accessToken = useTokenState((state) => state.accessToken);
  const myUserId = useMemo(() => getCurrentUserId(accessToken), [accessToken]);
  const role = getActiveAuthContext();

  return (
    <AdminCalendarShell
      myUserId={myUserId}
      scopes={role === "paralegal" ? ["mine"] : ["mine", "paralegals", "lawyers"]}
      // A paralegal only ever sees their own calendar, so calling it the admin calendar
      // would misdescribe it.
      title={role === "paralegal" ? "My calendar" : "Admin calendar"}
    />
  );
};

export default AdminCalendar;