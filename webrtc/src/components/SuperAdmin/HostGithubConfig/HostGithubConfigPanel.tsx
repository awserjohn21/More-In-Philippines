import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CircularProgress, Stack, TextField, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader, SoftChip } from "../hostChrome";

interface HostGithubConfigResponse {
  repo_url: string | null;
  configured: boolean;
}

/**
 * Super-Admin-only settings pane for this deployment's own GitHub repo -- where
 * operationally-targeted tickets (DB down, payments failing) get filed, as opposed to the
 * maintainer repo (env-configured, not Host-editable). See `services::host_github_config_cache`
 * and `structs::support_ticket::guess_target_repo` on the backend.
 *
 * The API token is write-only: `GET` never returns it, only whether one is set
 * (`configured`), same convention as the lawyer BTCPay API key in ProfileSettings. Leaving the
 * token field blank on save keeps the stored value unchanged.
 */
function HostGithubConfigPanel() {
  const [repoUrl, setRepoUrl] = useState("");
  const [apiToken, setApiToken] = useState("");
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await api.get<HostGithubConfigResponse>("/api/superadmin/host_github_config");
      setRepoUrl(resp.data.repo_url ?? "");
      setConfigured(resp.data.configured);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await api.put("/api/superadmin/host_github_config", {
        repo_url: repoUrl,
        api_token: apiToken || undefined,
      });
      setApiToken("");
      await load();
      showAlert("GitHub integration settings saved", "success");
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  const fieldSx = { "& .MuiInputBase-root": { height: 42 } };

  return (
    <Box sx={{ maxWidth: 1000 }}>
      <HostPageHeader title="GitHub integration" eyebrow="Integrations" inline={false} />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3, mt: -2 }}>
        Operational issues reported by staff and users — the database or payments being down —
        are filed as GitHub issues to this deployment's own repo. Software and security bugs
        always go to the MIL - Online maintainers' repo instead.
      </Typography>

      {error ? (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={load}>
              Retry
            </Button>
          }
        >
          {error}
        </Alert>
      ) : (
        <Card sx={{ p: 2.5, maxWidth: 560 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
            <Typography sx={{ fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase", color: "text.secondary" }}>
              Token
            </Typography>
            <SoftChip
              label={configured ? "Configured" : "Not configured"}
              tone={configured ? "sage" : "caution"}
            />
          </Box>

          <Stack spacing={2}>
            <TextField
              label="Repo URL"
              size="small"
              placeholder="owner/repo or https://github.com/owner/repo"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              fullWidth
              sx={fieldSx}
            />
            <TextField
              label="GitHub API token"
              size="small"
              type="password"
              placeholder="Leave blank to keep the current token"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              fullWidth
              sx={fieldSx}
              // The token is write-only: GET never returns it, so an empty field means
              // "unchanged", not "clear it".
              helperText="Stored write-only — it is never sent back to this page."
            />
          </Stack>

          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : undefined}
            sx={{ mt: 2.5, textTransform: "none", px: 3 }}
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </Card>
      )}
    </Box>
  );
}

export default HostGithubConfigPanel;