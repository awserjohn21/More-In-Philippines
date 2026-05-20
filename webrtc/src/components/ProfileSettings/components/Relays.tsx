import { useState } from "react";
import {
  Box,
  Typography,
  TextField,
  Button,
  List,
  ListItem,
  ListItemText,
  IconButton,
  Divider,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { useNostrState } from "../../States/NostrStates";

function RelaySettings() {
  const { relays, addRelay, removeRelay } = useNostrState();
  const [relayInput, setRelayInput] = useState("");

  const handleAddRelay = (e: React.FormEvent) => {
    e.preventDefault();
    if (!relayInput.trim()) return;
    addRelay(relayInput.trim());
    setRelayInput("");
  };

  return (
    <Box>
      {/* Relay list section */}
      <Typography
        variant="caption"
        sx={{
          fontWeight: 600,
          textTransform: "uppercase",
          letterSpacing: 0.5,
          color: "text.secondary",
          display: "block",
          mb: 1,
        }}
      >
        Your Relays
      </Typography>

      <Box
        sx={{
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "grey.50",
          borderRadius: "0 4px 4px 0",
          mb: 2,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          These relays are pre-configured for stable access to the Auto Drafter network.
          No changes are required for the platform to work.
        </Typography>
      </Box>

      {relays.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 2 }}>
          No relays added yet.
        </Typography>
      ) : (
        <List disablePadding sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
          {relays.map((relay, index) => (
            <ListItem
              key={relay}
              divider={index < relays.length - 1}
              secondaryAction={
                <IconButton
                  edge="end"
                  size="small"
                  onClick={() => removeRelay(relay)}
                  sx={{ color: "error.main" }}
                >
                  <DeleteIcon fontSize="small" />
                </IconButton>
              }
            >
              <ListItemText
                primary={relay}
                slotProps={{
                  primary: {
                    style: { fontFamily: "monospace", fontSize: "0.82rem", wordBreak: "break-all" },
                  },
                }}
              />
            </ListItem>
          ))}
        </List>
      )}

      <Divider sx={{ my: 3 }} />

      {/* Add relay section */}
      <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mb: 1 }}>
        <Typography
          variant="caption"
          sx={{
            fontWeight: 600,
            textTransform: "uppercase",
            letterSpacing: 0.5,
            color: "text.secondary",
          }}
        >
          Add Custom Relay
        </Typography>
        <WarningAmberIcon sx={{ fontSize: 14, color: "warning.main" }} />
      </Box>

      <Box
        component="form"
        onSubmit={handleAddRelay}
        sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
      >
        <TextField
          value={relayInput}
          onChange={(e) => setRelayInput(e.target.value)}
          placeholder="wss://example.com"
          size="small"
          fullWidth
          helperText="Custom relays are not monitored by Auto Drafter and may affect connectivity. Only add if reliable."
        />
        <Button
          type="submit"
          variant="contained"
          sx={{ textTransform: "none", flexShrink: 0, fontWeight: 600, mt: 0.25 }}
        >
          Add
        </Button>
      </Box>
    </Box>
  );
}

export default RelaySettings;
