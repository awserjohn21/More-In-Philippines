import React from "react";
import type { TaskStatus } from "./adminCalendarApi";

interface TaskStatusControlProps {
  status: TaskStatus;
  onChange: (status: TaskStatus) => void;
  disabled?: boolean;
}

const OPTIONS: { value: TaskStatus; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "in_progress", label: "In Progress" },
  { value: "done", label: "Done" },
];

const STATUS_COLOR: Record<TaskStatus, string> = {
  pending: "#6b7280",
  in_progress: "#eab308",
  done: "#22c55e",
};

/** Segmented pending/in_progress/done control, rendered inside `EventDetailModal`'s `extra` slot for task events. */
const TaskStatusControl: React.FC<TaskStatusControlProps> = ({ status, onChange, disabled }) => {
  return (
    <div style={{ margin: "1rem 0" }}>
      <span style={{ display: "block", fontSize: "0.8rem", fontWeight: 600, color: "#6b7280", marginBottom: "0.5rem" }}>
        Task Status
      </span>
      <div style={{ display: "flex", gap: "0.5rem" }}>
        {OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(option.value)}
            style={{
              padding: "0.4rem 0.8rem",
              fontSize: "0.85rem",
              borderRadius: "6px",
              border: `1px solid ${status === option.value ? STATUS_COLOR[option.value] : "#ddd"}`,
              backgroundColor: status === option.value ? STATUS_COLOR[option.value] : "#fff",
              color: status === option.value ? "#fff" : "#333",
              cursor: disabled ? "not-allowed" : "pointer",
              fontWeight: status === option.value ? 600 : 400,
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
};

export default TaskStatusControl;