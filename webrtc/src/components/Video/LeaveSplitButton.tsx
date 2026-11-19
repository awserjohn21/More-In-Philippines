// The Leave Call button for the call bar, with a small arrow beside it that lets the host end the session for everyone.
// This runs when the user wants to go. The arrow shows only for the host, so ending a session for
// everyone is one deliberate step away from leaving, never the button next to it. If this is
// wrong, a host could end the call for everyone while only trying to leave.
import React, { useState } from "react";
import { Box, Button, ListItemIcon, ListItemText, Menu, MenuItem } from "@mui/material";
import { alpha, lighten } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import CallEndIcon from "@mui/icons-material/CallEnd";
import GavelIcon from "@mui/icons-material/Gavel";
import KeyboardArrowUpIcon from "@mui/icons-material/KeyboardArrowUp";

interface LeaveSplitButtonProps {
  onLeave: () => void;
  /** Present only for a host; when absent there is no arrow and no way to end the session. */
  onEndSession?: () => void;
}

// A quiet tint, not a solid block. The solid terracotta button was the loudest thing on the bar and
// out-weighed the controls beside it; the tint keeps it findable as the exit without that. Lightened
// in the dark theme so the text keeps its contrast on the tint.
const quietDanger = (theme: Theme) => {
  const text = theme.palette.mode === "dark" ? lighten(theme.palette.error.main, 0.25) : theme.palette.error.main;
  return {
    flexShrink: 0, height: 40, borderRadius: "12px", textTransform: "none", fontSize: 13.5, fontWeight: 500,
    color: text, bgcolor: alpha(theme.palette.error.main, 0.16),
    "&:hover": { bgcolor: alpha(theme.palette.error.main, 0.28) },
  };
};

const LeaveSplitButton: React.FC<LeaveSplitButtonProps> = ({ onLeave, onEndSession }) => {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = Boolean(anchor);

  return (
    <Box sx={{ display: "flex", gap: "1px", flexShrink: 0 }}>
      <Button
        startIcon={<CallEndIcon sx={{ fontSize: 17 }} />}
        onClick={onLeave}
        sx={(theme) => ({ ...quietDanger(theme), px: 1.75, ...(onEndSession ? { borderRadius: "12px 0 0 12px" } : {}) })}
      >
        Leave call
      </Button>
      {onEndSession && (
        <>
          <Button
            aria-label="More ways to leave"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={(e) => setAnchor(e.currentTarget)}
            sx={(theme) => ({ ...quietDanger(theme), minWidth: 0, width: 32, px: 0, borderRadius: "0 12px 12px 0" })}
          >
            <KeyboardArrowUpIcon />
          </Button>
          <Menu
            anchorEl={anchor}
            open={open}
            onClose={() => setAnchor(null)}
            anchorOrigin={{ vertical: "top", horizontal: "right" }}
            transformOrigin={{ vertical: "bottom", horizontal: "right" }}
          >
            <MenuItem onClick={() => { setAnchor(null); onLeave(); }}>
              <ListItemIcon><CallEndIcon fontSize="small" /></ListItemIcon>
              <ListItemText secondary="Everyone else stays and the session keeps running.">Leave call</ListItemText>
            </MenuItem>
            <MenuItem onClick={() => { setAnchor(null); onEndSession(); }} sx={{ color: "error.main" }}>
              <ListItemIcon><GavelIcon fontSize="small" sx={{ color: "error.main" }} /></ListItemIcon>
              <ListItemText secondary="Disconnects everyone and closes the room's documents.">End session for everyone</ListItemText>
            </MenuItem>
          </Menu>
        </>
      )}
    </Box>
  );
};

export default LeaveSplitButton;
