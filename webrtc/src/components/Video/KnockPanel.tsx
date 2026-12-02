// The lawyer's list of people waiting to enter the video room, each with Admit and Deny. If it fails,
// a client stays stuck outside or the card covers the call. This runs when a client asks to join the
// lawyer's session. They would report "my client is waiting but I can't let them in", "the waiting
// card covers the screen" or "I hid the waiting list and can't get it back".
import { Avatar, Box, Button, Chip, IconButton, Typography } from "@mui/material";
import { alpha } from "@mui/material/styles";
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import MeetingRoomIcon from "@mui/icons-material/MeetingRoom";

import type { KnockRequest } from "./knockRequests";
import { getInitials } from "./participantVisuals";

interface KnockPanelProps {
  requests: KnockRequest[];
  hidden: boolean;
  isPhone: boolean;
  onAdmit: (peerId: string) => void;
  onDeny: (peerId: string) => void;
  onHide: () => void;
  onShow: () => void;
}

// Desktop sits under the room header band; the phone has no band but a row of chips over the video
// (top 12, 28 tall), so the card starts below those. Starting at the very top covered both.
const DESKTOP_TOP = "calc(var(--session-header-h) + 12px)";
const PHONE_TOP = 52;

export default function KnockPanel({ requests, hidden, isPhone, onAdmit, onDeny, onHide, onShow }: KnockPanelProps) {
  if (hidden) {
    // On a phone the "N waiting" chip joins the chips row over the video, rendered by VideoConference.
    if (isPhone) return null;
    return (
      <Chip
        className="knock-panel"
        icon={<MeetingRoomIcon />}
        label={`${requests.length} waiting`}
        color="warning"
        onClick={onShow}
        sx={{ position: "fixed", top: DESKTOP_TOP, right: 20, zIndex: 2100, fontWeight: 700 }}
      />
    );
  }

  return (
    <Box
      component="section"
      aria-label="Waiting to join"
      // The class lets Chat.css slide the card left of the side panel when it opens.
      className="knock-panel"
      sx={{
        position: "fixed", zIndex: 2100,
        ...(isPhone ? { top: PHONE_TOP, left: 8, right: 8 } : { top: DESKTOP_TOP, right: 20, width: 340 }),
        bgcolor: "brand.surfaceRaise",
        border: "1px solid",
        borderColor: "divider",
        borderRadius: "14px",
        boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
        overflow: "hidden",
        animation: "knock-slide-in 0.25s ease-out",
        "@keyframes knock-slide-in": {
          from: { opacity: 0, transform: "translateY(-8px)" },
          to: { opacity: 1, transform: "translateY(0)" },
        },
        "@media (prefers-reduced-motion: reduce)": { animation: "none" },
      }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, pl: 2, pr: 0.5, py: 0.25 }}>
        <MeetingRoomIcon sx={{ fontSize: 16, color: "warning.main" }} />
        <Typography variant="body2" sx={{ flex: 1, fontWeight: 600, color: "text.secondary" }}>
          Waiting to join · {requests.length}
        </Typography>
        <IconButton aria-label="Hide waiting list" onClick={onHide} sx={{ width: 44, height: 44, color: "text.secondary" }}>
          <ExpandLessIcon fontSize="small" />
        </IconButton>
      </Box>

      <Box sx={{ maxHeight: "calc(100vh - 160px)", overflowY: "auto" }}>
        {requests.map((req) => (
          <Box
            key={req.peerId}
            sx={{
              display: "flex", alignItems: "center", gap: 1.25,
              py: 1.25, pl: 2, pr: 1.25,
              borderTop: "1px solid", borderColor: "divider",
            }}
          >
            <Avatar
              sx={{
                width: 36, height: 36, fontSize: 14, fontWeight: 600,
                bgcolor: (t) => alpha(t.palette.warning.main, 0.18), color: "warning.main",
              }}
            >
              {getInitials(req.displayName)}
            </Avatar>
            <Typography noWrap sx={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: isPhone ? 16 : 15 }}>
              {req.displayName}
            </Typography>
            <Button
              onClick={() => onDeny(req.peerId)}
              sx={{ minHeight: 44, px: 1.5, textTransform: "none", fontWeight: 500, color: "text.secondary" }}
            >
              Deny
            </Button>
            <Button
              variant="contained" color="success" disableElevation
              onClick={() => onAdmit(req.peerId)}
              sx={{ minHeight: 44, px: 2.25, textTransform: "none", fontWeight: 600 }}
            >
              Admit
            </Button>
          </Box>
        ))}
      </Box>
    </Box>
  );
}
