import React from "react";
import styles from "./EventDetailModal.module.css";

/** One label/value line in the modal's metadata section (status, severity, lawyer, …). */
export interface EventDetailMetaRow {
  label: string;
  value: string;
}

export interface EventDetailModalProps {
  open: boolean;
  /** Event title. Rendered as a text node — never as HTML. */
  title: string;
  /** Free-text description. Line breaks are preserved; omit or pass null for "no description". */
  description?: string | null;
  /**
   * Start/end as REAL UTC Dates. The calendar library hands consumers fake-local Dates, so
   * callers must run them through `toRealUtcDate()` (timezone.ts) first — the same boundary
   * conversion the rest of the calendar code does. Times are rendered with UTC getters to
   * match the calendar's own `timeZone: "UTC"` display.
   */
  start: Date;
  end: Date;
  allDay?: boolean;
  meta?: EventDetailMetaRow[];
  /**
   * Optional extra content rendered after the meta list and before the action buttons —
   * e.g. a task-status control. Keeps this modal role/domain-agnostic: it renders whatever
   * it's handed rather than knowing what a "task" is.
   */
  extra?: React.ReactNode;
  /** Omit to hide the Edit button (read-only views). */
  onEdit?: () => void;
  /** Omit to hide the Delete button (read-only views). */
  onDelete?: () => void;
  onClose: () => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

function formatUtcDate(date: Date): string {
  return `${WEEKDAYS[date.getUTCDay()]}, ${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

function formatUtcTime(date: Date): string {
  const hours24 = date.getUTCHours();
  const period = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(date.getUTCMinutes()).padStart(2, "0")} ${period}`;
}

/** Renders "Mon, Aug 3, 2026 · 9:00 AM – 10:00 AM", collapsing the date when both ends share one. */
function formatRange(start: Date, end: Date, allDay?: boolean): string {
  const sameDay =
    start.getUTCFullYear() === end.getUTCFullYear() &&
    start.getUTCMonth() === end.getUTCMonth() &&
    start.getUTCDate() === end.getUTCDate();

  if (allDay) {
    return sameDay
      ? `${formatUtcDate(start)} · All day`
      : `${formatUtcDate(start)} – ${formatUtcDate(end)} · All day`;
  }

  // Zero-duration events (e.g. a ticket due date) read better as a single instant than as
  // "9:00 AM – 9:00 AM".
  if (start.getTime() === end.getTime()) {
    return `${formatUtcDate(start)} · ${formatUtcTime(start)}`;
  }

  return sameDay
    ? `${formatUtcDate(start)} · ${formatUtcTime(start)} – ${formatUtcTime(end)}`
    : `${formatUtcDate(start)} ${formatUtcTime(start)} – ${formatUtcDate(end)} ${formatUtcTime(end)}`;
}

/**
 * Shared, role-agnostic detail view for a clicked calendar event.
 *
 * Replaces the old behaviour where clicking an event on the lawyer calendar jumped straight to a
 * delete confirmation, and where every other calendar swallowed the click entirely. Purely
 * presentational: it owns no data fetching, so read-only consumers simply omit `onEdit`/`onDelete`.
 */
const EventDetailModal: React.FC<EventDetailModalProps> = ({
  open,
  title,
  description,
  start,
  end,
  allDay,
  meta,
  extra,
  onEdit,
  onDelete,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className={styles.overlay} onClick={onClose} role="presentation">
      <div
        className={styles.modal}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <h3 className={styles.title}>{title}</h3>
        <div className={styles.time}>{formatRange(start, end, allDay)}</div>

        <span className={styles.sectionLabel}>Description</span>
        {description ? (
          <p className={styles.description}>{description}</p>
        ) : (
          <p className={styles.descriptionEmpty}>No description provided.</p>
        )}

        {meta && meta.length > 0 && (
          <div className={styles.metaList}>
            {meta.map((row) => (
              <div className={styles.metaRow} key={row.label}>
                <span className={styles.metaLabel}>{row.label}</span>
                <span className={styles.metaValue}>{row.value}</span>
              </div>
            ))}
          </div>
        )}

        {extra}

        <div className={styles.actions}>
          <button type="button" className={styles.closeButton} onClick={onClose}>
            Close
          </button>
          {onEdit && (
            <button type="button" className={styles.editButton} onClick={onEdit}>
              Edit
            </button>
          )}
          {onDelete && (
            <button type="button" className={styles.deleteButton} onClick={onDelete}>
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default EventDetailModal;
