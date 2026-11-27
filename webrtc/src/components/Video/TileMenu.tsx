// The ⋮ button the host sees on everyone else's video, with "Volume for you" and "Mute for
// everyone". This runs when the host taps or hovers a participant's tile. If it fails the host
// can't find the button, the slider doesn't change how loud that person is, or Mute does nothing.
import { useState } from "react";
import { Box, Drawer, IconButton, ListItemIcon, Menu, MenuItem, Slider, Typography, useMediaQuery } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import MicOffIcon from "@mui/icons-material/MicOff";

interface TileMenuProps {
  name: string;
  /** 0 to 1, what the host hears. */
  volume: number;
  onVolume: (volume: number) => void;
  isMuted: boolean;
  onMute: () => void;
}

export default function TileMenu({ name, volume, onVolume, isMuted, onMute }: TileMenuProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  // Same breakpoint as the call's phone layout. A sheet keeps the slider within thumb reach.
  const isPhone = useMediaQuery("(max-width:640px)");
  const close = () => setAnchor(null);

  const body = (
    <>
      <Box sx={{ px: 2, pt: 1, pb: 0.5, minWidth: 220 }}>
        <Box sx={{ display: "flex", justifyContent: "space-between" }}>
          <Typography id="tile-volume-label" variant="body2" color="text.secondary">Volume for you</Typography>
          <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>{Math.round(volume * 100)}%</Typography>
        </Box>
        <Slider
          aria-labelledby="tile-volume-label"
          value={Math.round(volume * 100)}
          min={0}
          max={100}
          step={5}
          onChange={(_, v) => onVolume((v as number) / 100)}
          sx={{ color: "secondary.main" }}
        />
        <Typography variant="caption" color="text.secondary">Only changes what you hear.</Typography>
      </Box>
      <MenuItem
        disabled={isMuted}
        onClick={() => { close(); onMute(); }}
        sx={{ color: "error.main", minHeight: 48, mt: 0.5 }}
      >
        <ListItemIcon><MicOffIcon fontSize="small" sx={{ color: "inherit" }} /></ListItemIcon>
        {isMuted ? "Muted" : "Mute for everyone"}
      </MenuItem>
    </>
  );

  return (
    <>
      <IconButton
        aria-label={"Options for " + name}
        aria-haspopup="true"
        onClick={(e) => { e.stopPropagation(); setAnchor(e.currentTarget); }}
        sx={{ color: "#fff", width: 44, height: 44, filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.9))" }}
      >
        <MoreVertIcon />
      </IconButton>
      {isPhone ? (
        <Drawer
          anchor="bottom"
          open={Boolean(anchor)}
          onClose={close}
          slotProps={{ paper: { sx: { borderRadius: "18px 18px 0 0", pb: "max(16px, env(safe-area-inset-bottom))" } } }}
        >
          <Typography sx={{ px: 2, pt: 2, fontWeight: 600 }}>{name}</Typography>
          <Box role="menu">{body}</Box>
        </Drawer>
      ) : (
        <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close}>
          {body}
        </Menu>
      )}
    </>
  );
}
