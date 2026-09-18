import React from "react";
import Tooltip from "@mui/material/Tooltip";
import Box from "@mui/material/Box";
import GraphicEqIcon from "@mui/icons-material/GraphicEq";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import ErrorOutlineIcon from "@mui/icons-material/ErrorOutlined";
import { useCallTypes } from "../States/GlobalTypes";
import { AudioDspStatus, isPipelineUnprotected } from "../Utils/AudioDspTypes";

/**
 * Live noise-suppression state, shown beside the mic control.
 *
 * Deliberately driven by `audioDspStatus` — what is *actually* running — rather than by
 * the user's toggle. The whole point of this ticket is that those two could disagree
 * without anyone noticing, so an indicator wired to the toggle would be worse than none.
 *
 * Renders nothing in the healthy case: a badge that is always present stops being read.
 */

interface Presentation {
  icon: React.ReactNode;
  tooltip: string;
  color: string;
}

const describe = (s: AudioDspStatus): Presentation | null => {
  if (isPipelineUnprotected(s)) {
    return {
      icon: <ErrorOutlineIcon fontSize="small" />,
      color: "error.main",
      tooltip:
        "No noise suppression is active — background noise is being sent to the call. " +
        "Try reopening device settings, or rejoin.",
    };
  }

  if (s.rnnoise === "fallback-native") {
    return {
      icon: <WarningAmberIcon fontSize="small" />,
      color: "warning.main",
      tooltip:
        "Enhanced noise suppression stopped; your browser's built-in suppression is " +
        "handling it instead. Audio is still filtered, just less aggressively.",
    };
  }

  if (s.rnnoise === "unsupported") {
    return {
      icon: <GraphicEqIcon fontSize="small" />,
      color: "text.secondary",
      tooltip:
        "This browser can't run enhanced noise suppression, so the built-in one is " +
        "being used.",
    };
  }

  if (s.rnnoise === "failed") {
    return {
      icon: <WarningAmberIcon fontSize="small" />,
      color: "warning.main",
      tooltip:
        "Enhanced noise suppression failed to start; the browser's built-in " +
        "suppression is being used instead.",
    };
  }

  if (s.voiceEnhancement === "failed" || s.voiceEnhancement === "unsupported") {
    return {
      icon: <GraphicEqIcon fontSize="small" />,
      color: "text.secondary",
      tooltip:
        "Noise suppression is active, but voice enhancement (EQ) could not start.",
    };
  }

  // Healthy, or the user turned a stage off on purpose. Nothing to flag.
  return null;
};

const AudioDspStatusIndicator: React.FC = () => {
  const audioDspStatus = useCallTypes((state) => state.audioDspStatus);
  const presentation = describe(audioDspStatus);
  if (!presentation) return null;

  return (
    <Tooltip title={presentation.tooltip}>
      <Box
        role="status"
        aria-label={presentation.tooltip}
        sx={{
          display: "flex",
          alignItems: "center",
          color: presentation.color,
          cursor: "help",
          px: 0.25,
        }}
      >
        {presentation.icon}
      </Box>
    </Tooltip>
  );
};

export default AudioDspStatusIndicator;
