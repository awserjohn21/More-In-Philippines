// The spinner at the top of a page inside the MoreInLaw app while pulling down to reload it. It
// fills as the user pulls, then spins while the page loads again. It floats over the page, so
// nothing moves down. If it stays on screen after a reload or never appears when pulling, look here.

import { Box, CircularProgress } from "@mui/material";
import { PULL_TRIGGER_PX } from "../../hooks/usePullToRefresh";

type Props = { pull: number; dragging: boolean; refreshing: boolean };

const SIZE = 36;

// Takes no room on the page: a zero-height sticky anchor with the spinner drawn over what is under
// it. In MoreInLaw - Offline it first grew and pushed the list down, which moved the rows while pulling.
export default function PullToRefreshIndicator({ pull, dragging, refreshing }: Props) {
  const progress = Math.min(1, pull / PULL_TRIGGER_PX);
  return (
    <Box
      aria-hidden={!refreshing}
      aria-live="polite"
      sx={{ position: "sticky", top: 0, height: 0, zIndex: 3, pointerEvents: "none", overflow: "visible" }}
    >
      <Box
        sx={{
          position: "absolute",
          left: "50%",
          top: 8,
          width: SIZE,
          height: SIZE,
          ml: `${-SIZE / 2}px`,
          borderRadius: "50%",
          display: "grid",
          placeItems: "center",
          bgcolor: "background.paper",
          border: "1px solid",
          borderColor: "divider",
          boxShadow: "0 6px 16px -6px rgba(0,0,0,.8)",
          opacity: pull > 0 ? Math.max(0.35, progress) : 0,
          // Follows the finger exactly while dragging; only the release animates.
          transform: `translateY(${pull > 0 ? Math.min(pull, PULL_TRIGGER_PX) * 0.6 : -SIZE}px) scale(${0.6 + 0.4 * progress})`,
          transition: dragging ? "none" : "transform 180ms ease-out, opacity 180ms ease-out",
        }}
      >
        {pull > 0 && (
          <CircularProgress
            size={22}
            thickness={4.5}
            variant={refreshing ? "indeterminate" : "determinate"}
            value={progress * 100}
            color="secondary"
          />
        )}
      </Box>
    </Box>
  );
}
