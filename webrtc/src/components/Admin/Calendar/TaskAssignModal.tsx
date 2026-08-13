import React, { useEffect, useState } from "react";
import type { AssignTaskBody } from "./adminCalendarApi";
import { toDateTimeLocalValue, fromDateTimeLocalValue } from "./dateTimeLocal";
import styles from "./LawyerCalendar.module.css";

interface TaskAssignModalProps {
  open: boolean;
  paralegals: { id: string; title: string }[];
  initialAssigneeId?: string | null;
  initialStart: Date;
  initialEnd: Date;
  onSubmit: (body: AssignTaskBody) => void;
  onClose: () => void;
}

/** Host's "assign a task to a paralegal" form, opened from a resource-timeline slot selection. */
const TaskAssignModal: React.FC<TaskAssignModalProps> = ({
  open,
  paralegals,
  initialAssigneeId,
  initialStart,
  initialEnd,
  onSubmit,
  onClose,
}) => {
  const [assigneeId, setAssigneeId] = useState(initialAssigneeId ?? paralegals[0]?.id ?? "");
  const [start, setStart] = useState(toDateTimeLocalValue(initialStart));
  const [end, setEnd] = useState(toDateTimeLocalValue(initialEnd));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (!open) return;
    setAssigneeId(initialAssigneeId ?? paralegals[0]?.id ?? "");
    setStart(toDateTimeLocalValue(initialStart));
    setEnd(toDateTimeLocalValue(initialEnd));
    setTitle("");
    setDescription("");
  }, [open, initialAssigneeId, initialStart, initialEnd, paralegals]);

  if (!open) return null;

  const handleSubmit = () => {
    if (!assigneeId || !title.trim()) return;
    const startDate = fromDateTimeLocalValue(start);
    const endDate = fromDateTimeLocalValue(end);
    if (endDate <= startDate) return;

    onSubmit({
      assignee_user_id: Number(assigneeId),
      start_time: startDate.toISOString(),
      end_time: endDate.toISOString(),
      title: title.trim(),
      description: description.trim() || undefined,
    });
  };

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <h3 className={styles.modalTitle}>Assign Task</h3>

        <div className={styles.formGroup}>
          <label className={styles.label}>Paralegal</label>
          <select className={styles.input} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            {paralegals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.formGroup}>
          <label className={styles.label}>Title</label>
          <input
            type="text"
            className={styles.input}
            value={title}
            maxLength={120}
            placeholder="Task title"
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
          <button
            className={styles.submitButton}
            onClick={handleSubmit}
            disabled={!assigneeId || !title.trim()}
          >
            Assign Task
          </button>
        </div>
      </div>
    </div>
  );
};

export default TaskAssignModal;