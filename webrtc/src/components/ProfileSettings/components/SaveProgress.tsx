// The "Saving your changes" box over the profile form: each save step with a tick when done, so a
// slow upload or publish shows where it is. This runs when the user presses Update Profile. They
// would report the box stuck on one step, the form not unlocking, or the box out of view.
import { Box, CircularProgress, LinearProgress, Typography, alpha } from "@mui/material";
import CheckIcon from "@mui/icons-material/Check";
import { stepLabel, type SaveStep, type StepState } from "./saveSteps";

export default function SaveProgress({ steps, current }: { steps: SaveStep[]; current: number }) {
  const allDone = current >= steps.length;
  const progress = (Math.min(current + 0.5, steps.length) / steps.length) * 100;

  return (
    <Box
      sx={(theme) => ({
        position: "absolute",
        inset: 0,
        zIndex: 2,
        bgcolor: alpha(theme.palette.background.paper, 0.8),
        display: "flex",
        justifyContent: "center",
        alignItems: "flex-start",
      })}
    >
      {/* Sticky, not centred in the veil: the user pressed the button at the bottom of a long form,
          and a box placed by the form's height would sit off screen. */}
      <Box
        role="status"
        aria-live="polite"
        sx={{
          position: "sticky",
          top: "calc(50vh - 140px)",
          mt: 6,
          width: 340,
          maxWidth: "calc(100% - 32px)",
          boxSizing: "border-box",
          bgcolor: "background.paper",
          border: "1px solid",
          borderColor: "divider",
          borderRadius: "14px",
          boxShadow: "0 1px 2px rgba(16,45,55,.04), 0 18px 48px rgba(16,45,55,.09)",
          px: 4,
          pt: 4,
          pb: 3.5,
        }}
      >
        <Typography variant="h5" sx={{ fontSize: 28, lineHeight: 1.1 }}>
          {allDone ? "All saved" : "Saving your changes"}
        </Typography>
        <LinearProgress
          variant="determinate"
          value={progress}
          aria-hidden
          sx={{ height: 2, my: "18px", mb: "22px", borderRadius: 0, bgcolor: "divider" }}
        />
        <Box component="ol" sx={{ listStyle: "none", m: 0, p: 0, display: "flex", flexDirection: "column", gap: "13px" }}>
          {steps.map((step, i) => {
            const state: StepState = i < current ? "done" : i === current ? "now" : "todo";
            return (
              <Box
                component="li"
                key={step.id}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1.5,
                  fontSize: 14,
                  lineHeight: "20px",
                  color: state === "now" ? "text.primary" : "text.secondary",
                  fontWeight: state === "now" ? 500 : 400,
                }}
              >
                <Box sx={{ width: 14, height: 14, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  {state === "done" && <CheckIcon sx={{ fontSize: 16, color: "success.main" }} />}
                  {state === "now" && <CircularProgress size={13} thickness={4} />}
                  {state === "todo" && <Box sx={{ width: 5, height: 5, borderRadius: "50%", bgcolor: "text.disabled" }} />}
                </Box>
                {stepLabel(step, state)}
              </Box>
            );
          })}
        </Box>
        <Typography sx={{ mt: "26px", fontSize: 12.5, color: "text.secondary" }}>
          {allDone ? "Your profile is up to date." : "Keep this page open."}
        </Typography>
      </Box>
    </Box>
  );
}
