// What a video tile shows when someone's camera is off: their initials in a disc, and the words Camera off on a large tile.
// This runs when a participant, or the user, has the camera off. Without it the tile is an empty box
// with one small grey icon, which looks like a failure rather than a choice.
import React from "react";
import { Box, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import VideocamOffIcon from "@mui/icons-material/VideocamOff";
import { getInitials } from "./participantVisuals";

interface CameraOffAvatarProps {
  name: string;
  /** Spotlight and gallery tiles; the filmstrip thumbnail shows the disc alone. */
  large?: boolean;
}

const CameraOffAvatar: React.FC<CameraOffAvatarProps> = ({ name, large }) => {
  const initials = getInitials(name) || "?";
  const disc = large ? 72 : 32;
  return (
    <Box sx={{
      position: "absolute", inset: 0, bgcolor: "brand.surface2",
      display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 1,
    }}>
      <Box sx={(theme) => ({
        position: "relative", width: disc, height: disc, borderRadius: "50%",
        display: "grid", placeItems: "center",
        bgcolor: "brand.surfaceRaise",
        color: "text.primary", fontFamily: "inherit", fontWeight: 600, fontSize: large ? 26 : 12,
        // Two soft halos instead of a ring line, so the disc reads as an avatar without any
        // outline on the tile.
        boxShadow: `0 0 0 ${large ? 10 : 5}px ${alpha(theme.palette.text.primary, 0.035)}, 0 0 0 ${large ? 20 : 10}px ${alpha(theme.palette.text.primary, 0.018)}`,
      })}>
        {initials}
      </Box>
      {large && (
        <Typography variant="caption" sx={{ color: "text.secondary", display: "inline-flex", alignItems: "center", gap: 0.5 }}>
          <VideocamOffIcon sx={{ fontSize: 14 }} />
          Camera off
        </Typography>
      )}
    </Box>
  );
};

export default CameraOffAvatar;
