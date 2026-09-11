import React from "react";
import { Box, Button, Typography } from "@mui/material";
import type { TaskStatus } from "./adminCalendarApi";

interface TaskStatusControlProps {
  status: TaskStatus;
  onChange: (status: TaskStatus) => void;
  disabled?: boolean;
}

/** `tone` names a palette entry rather than a hex, so the control follows the active theme. */
const OPTIONS: { value: TaskStatus; label: string; tone: "info" | "warning" | "success" }[] = [
  { value: "pending", label: "Pending", tone: "info" },
  { value: "in_progress", label: "In Progress", tone: "warning" },
  { value: "done", label: "Done", tone: "success" },
];

/** Segmented pending/in_progress/done control, rendered inside `EventDetailModal`'s `extra` slot for task events. */
const TaskStatusControl: React.FC<TaskStatusControlProps> = ({ status, onChange, disabled }) => {
  return (
    <Box sx={{ my: 2 }}>
      <Typography
        sx={{
          display: "block", fontSize: "0.55rem", fontWeight: 600, letterSpacing: "0.16em",
          textTransform: "uppercase", color: "text.secondary", mb: 1,
        }}
      >
        Task status
      </Typography>
      <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
        {OPTIONS.map((option) => {
          const selected = status === option.value;
          return (
            <Button
              key={option.value}
              type="button"
              size="small"
              disabled={disabled}
              onClick={() => onChange(option.value)}
              variant={selected ? "contained" : "outlined"}
              color={selected ? option.tone : "inherit"}
              sx={{
                textTransform: "none",
                fontWeight: selected ? 600 : 400,
                borderColor: selected ? undefined : "divider",
                color: selected ? undefined : "text.primary",
              }}
            >
              {option.label}
            </Button>
          );
        })}
      </Box>
    </Box>
  );
};

export default TaskStatusControl;
