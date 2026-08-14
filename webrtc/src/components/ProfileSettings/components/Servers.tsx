import { useState } from "react";
import {
  Box,
  Typography,
  TextField,
  Button,
  FormControl,
  FormHelperText,
  InputLabel,
  Select,
  MenuItem,
  List,
  ListItem,
  ListItemText,
  IconButton,
  Chip,
  Divider,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { useNostrState } from "../../States/NostrStates";
import { publishServerListExt } from "../../Utils/NostrUtilsExt";

function ServerSettings() {
  const {
    servers,
    addServer,
    removeServer,
    setServers,
    serverType,
    setServerType,
  } = useNostrState();

  const [serverInput, setServerInput] = useState("");

  const handleAddServer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverInput.trim()) return;
    addServer(serverInput.trim());
    setServerInput("");
  };

  const makePreferred = async (server: string) => {
    const newList = [server, ...servers.filter((s) => s !== server)];
    setServers(newList);
    try {
      await publishServerListExt(newList);
    } catch (error) {
      console.error("Failed to publish server list:", error);
    }
  };

  return (
    <Box>
      <Box
        sx={{
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "grey.50",
          borderRadius: "0 4px 4px 0",
          mb: 3,
        }}
      >
        <Typography variant="body2" color="text.secondary">
          Controls where your files are stored. Auto Drafter uses Blossom servers by
          default; you may switch to private servers if you prefer. This only applies to
          storage of profile and banners and does not affect file submissions.
        </Typography>
      </Box>

      <FormControl fullWidth size="small" sx={{ mb: 3 }}>
        <InputLabel>Media Server Type</InputLabel>
        <Select
          value={serverType}
          label="Media Server Type"
          onChange={(e) => setServerType(e.target.value as "s3" | "blossom")}
        >
          <MenuItem value="blossom">Blossom Server</MenuItem>
          <MenuItem value="s3">AWS S3</MenuItem>
        </Select>
        <FormHelperText>
          Blossom is the default going forward. Switch to AWS S3 only if you need the legacy behavior.
        </FormHelperText>
      </FormControl>

      {serverType === "blossom" && (
        <>
          {/* Blossom server list */}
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
            Your Blossom Servers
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
              Blossom servers store your media files. The first server in the list is used by default.
            </Typography>
          </Box>

          {servers.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ textAlign: "center", py: 2, mb: 0 }}>
              No Blossom servers added yet.
            </Typography>
          ) : (
            <List disablePadding sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
              {servers.map((server, index) => (
                <ListItem
                  key={server}
                  divider={index < servers.length - 1}
                  secondaryAction={
                    <Box sx={{ display: "flex", gap: 0.5 }}>
                      {index > 0 && (
                        <IconButton
                          size="small"
                          onClick={() => makePreferred(server)}
                          title="Make preferred"
                          sx={{ color: "primary.main" }}
                        >
                          <ArrowUpwardIcon fontSize="small" />
                        </IconButton>
                      )}
                      <IconButton
                        size="small"
                        onClick={() => removeServer(server)}
                        sx={{ color: "error.main" }}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  }
                >
                  <ListItemText
                    primary={
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography
                          variant="body2"
                          sx={{ fontFamily: "monospace", fontSize: "0.82rem", wordBreak: "break-all" }}
                        >
                          {server}
                        </Typography>
                        {index === 0 && (
                          <Chip label="Preferred" color="success" size="small" />
                        )}
                      </Box>
                    }
                  />
                </ListItem>
              ))}
            </List>
          )}

          <Divider sx={{ my: 3 }} />

          {/* Add server section */}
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
              Add Blossom Server
            </Typography>
            <WarningAmberIcon sx={{ fontSize: 14, color: "warning.main" }} />
          </Box>
          <Box
            component="form"
            onSubmit={handleAddServer}
            sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}
          >
            <TextField
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              placeholder="https://example.com/upload"
              size="small"
              fullWidth
              helperText="Blossom servers are not monitored by Auto Drafter. Only add if you control and maintain the server."
            />
            <Button
              type="submit"
              variant="contained"
              sx={{ textTransform: "none", flexShrink: 0, fontWeight: 600, mt: 0.25 }}
            >
              Add
            </Button>
          </Box>
        </>
      )}
    </Box>
  );
}

export default ServerSettings;
