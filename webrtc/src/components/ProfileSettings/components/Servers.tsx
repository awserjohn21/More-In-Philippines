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
  CircularProgress,
  Alert,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { useNostrState } from "../../States/NostrStates";
import api, { extractApiError } from "../../Utils/apiClient";

/**
 * Add-time verification for a nominated server (AD-101 M8) -- run server-side, not as a
 * client-side ping, since the network path that actually matters (our backend's later
 * `PUT /media/mirror` pull) is a different one than whatever the adding browser can reach.
 * Rejects outright on non-HTTPS before ever hitting the network, matching the plan's "reject
 * non-HTTPS addresses outright" rule.
 */
async function verifyNominatedServer(server: string): Promise<{ ok: boolean; reason?: string }> {
  const trimmed = server.trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "That doesn't look like a valid URL." };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Server address must use HTTPS." };
  }
  try {
    await api.post("/api/blossom/verify_server", { server: trimmed });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: extractApiError(err) };
  }
}

function ServerSettings() {
  const {
    servers,
    addServer,
    removeServer,
    makeServerPreferred,
    serverType,
    setServerType,
  } = useNostrState();

  const [serverInput, setServerInput] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = serverInput.trim().replace(/\/+$/, "");
    if (!normalized) return;

    setVerifying(true);
    setVerifyError(null);
    const result = await verifyNominatedServer(normalized);
    setVerifying(false);

    if (!result.ok) {
      setVerifyError(result.reason ?? "That server could not be verified.");
      return;
    }

    addServer(normalized);
    setServerInput("");
  };

  const makePreferred = async (server: string) => {
    try {
      await makeServerPreferred(server);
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
          default; you may switch to private servers if you prefer. This applies to your
          profile picture and banner, and to <strong>attachments you send in encrypted
          chat</strong> — Auto Drafter still keeps its own copy of every chat attachment for
          you and your conversation partner either way, but the file also passes through
          whichever server is preferred below. It does not affect other file submissions
          (certificates, affidavits, payment proof).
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
              onChange={(e) => {
                setServerInput(e.target.value);
                if (verifyError) setVerifyError(null);
              }}
              placeholder="https://example.com"
              size="small"
              fullWidth
              disabled={verifying}
              error={!!verifyError}
              helperText="Blossom servers are not monitored by Auto Drafter. Only add if you control and maintain the server."
            />
            <Button
              type="submit"
              variant="contained"
              disabled={verifying || !serverInput.trim()}
              sx={{ textTransform: "none", flexShrink: 0, fontWeight: 600, mt: 0.25, minWidth: 96 }}
            >
              {verifying ? <CircularProgress size={18} color="inherit" /> : "Add"}
            </Button>
          </Box>
          {verifyError && (
            <Alert severity="error" sx={{ mt: 1.5 }} onClose={() => setVerifyError(null)}>
              {verifyError}
            </Alert>
          )}
        </>
      )}
    </Box>
  );
}

export default ServerSettings;
