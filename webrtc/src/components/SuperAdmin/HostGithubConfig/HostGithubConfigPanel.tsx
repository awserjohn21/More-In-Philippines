import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Chip, CircularProgress, Stack, TextField, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>
        GitHub Integration
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Operational issues reported by staff and users (e.g. the database or payments being
        down) are filed as GitHub issues to this deployment's own repo — distinct from
        software/security bugs, which always go to the MIL - Online maintainers' repo.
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
        <Stack spacing={2} sx={{ maxWidth: 480 }}>
          <Box>
            <Typography variant="body2" sx={{ mb: 0.5 }}>
              Token status:{" "}
              <Chip
                size="small"
                label={configured ? "Configured" : "Not configured"}
                color={configured ? "success" : "default"}
              />
            </Typography>
          </Box>
          <TextField
            label="Repo URL"
            placeholder="owner/repo or https://github.com/owner/repo"
            value={repoUrl}
            onChange={(e) => setRepoUrl(e.target.value)}
            fullWidth
          />
          <TextField
            label="GitHub API token"
            type="password"
            placeholder="Leave blank to keep the current token"
            value={apiToken}
            onChange={(e) => setApiToken(e.target.value)}
            fullWidth
          />
        </Stack>
      )}
      <Button
        variant="contained"
        sx={{ mt: 2 }}
        onClick={handleSave}
        disabled={saving || !!error}
        startIcon={saving ? <CircularProgress size={18} color="inherit" /> : undefined}
      >
        {saving ? "Saving…" : "Save"}
      </Button>
    </Box>
  );
}

export default HostGithubConfigPanel;