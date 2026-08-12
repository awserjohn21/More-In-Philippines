import React, { useEffect, useState } from "react";
import { toDateTimeLocalValue, fromDateTimeLocalValue } from "./dateTimeLocal";
import styles from "./LawyerCalendar.module.css";

export interface PersonalEventFormValues {
  title: string;
  description: string;
  start: Date;
  end: Date;
}

interface PersonalEventModalProps {
  open: boolean;
  /** Non-null when editing an existing event — changes the title/submit label only. */
  editing: boolean;
  initialTitle?: string;
  initialDescription?: string;
  initialStart: Date;
  initialEnd: Date;
  onSubmit: (values: PersonalEventFormValues) => void;
  onClose: () => void;
}

/**
 * Host's/Paralegal's own personal-event create/edit form on the Admin Calendar. Deliberately
 * simpler than `LawyerCalendar`'s add/edit modal (no event-type toggle, no whole-day/AM-PM
 * inputs, no Nostr mirroring) — those exist there for lawyer-specific booking semantics this
 * calendar doesn't have.
 */
const PersonalEventModal: React.FC<PersonalEventModalProps> = ({
  open,
  editing,
  initialTitle,
  initialDescription,
  initialStart,
  initialEnd,
  onSubmit,
  onClose,
}) => {
  const [title, setTitle] = useState(initialTitle ?? "");
  const [description, setDescription] = useState(initialDescription ?? "");
  const [start, setStart] = useState(toDateTimeLocalValue(initialStart));
  const [end, setEnd] = useState(toDateTimeLocalValue(initialEnd));

  useEffect(() => {
    if (!open) return;
    setTitle(initialTitle ?? "");
    setDescription(initialDescription ?? "");
    setStart(toDateTimeLocalValue(initialStart));
    setEnd(toDateTimeLocalValue(initialEnd));
  }, [open, initialTitle, initialDescription, initialStart, initialEnd]);

  if (!open) return null;

  const handleSubmit = () => {
    if (!title.trim()) return;
    const startDate = fromDateTimeLocalValue(start);
    const endDate = fromDateTimeLocalValue(end);
    if (endDate <= startDate) return;

    onSubmit({ title: title.trim(), description: description.trim(), start: startDate, end: endDate });
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3 className={styles.modalTitle}>{editing ? "Edit Event" : "Create Event"}</h3>

        <div className={styles.formGroup}>
          <label className={styles.label}>Title</label>
          <input
            type="text"
            className={styles.input}
            value={title}
            maxLength={120}
            placeholder="Event title"
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div className={styles.formGroup}>
          <label className={styles.label}>Description</label>
          <textarea
            className={styles.input}
            value={description}
            rows={3}
            maxLength={2000}
            placeholder="Optional details"
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className={styles.formGroup}>
          <label className={styles.label}>Start</label>
          <input
            type="datetime-local"
            className={styles.input}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </div>

        <div className={styles.formGroup}>
          <label className={styles.label}>End</label>
          <input
            type="datetime-local"
            className={styles.input}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </div>

        <div className={styles.modalActions}>
          <button className={styles.cancelButton} onClick={onClose}>
            Cancel
          </button>
          <button className={styles.submitButton} onClick={handleSubmit} disabled={!title.trim()}>
            {editing ? "Save Changes" : "Create Event"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default PersonalEventModal;