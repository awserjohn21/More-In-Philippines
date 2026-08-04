import { Box, Divider, Typography } from "@mui/material";
import RelaySettings from "./Relays";
import ServerSettings from "./Servers";

/**
 * Combined "Nostr Settings" tab: relay list + media-server config.
 * Both children are self-contained against the Zustand store (no props), so this is
 * just a layout wrapper that groups the two related panels under a single tab.
 */
export default function NostrSettings() {
  return (
    <Box>
      <Typography variant="caption"
      sx={{
          fontWeight: 800,
          fontSize: 20,
          letterSpacing: 0.5,
          color: "text.primary",
          display: "block",
        }}>Nostr Relays</Typography>
      <RelaySettings />
      <Divider sx={{ my: 3 }} />
      <Typography variant="caption"
      sx={{
          fontWeight: 800,
          fontSize: 20,
          letterSpacing: 0.5,
          color: "text.primary",
          display: "block",
        }}>Servers</Typography>
      <ServerSettings />
    </Box>
  );
}
