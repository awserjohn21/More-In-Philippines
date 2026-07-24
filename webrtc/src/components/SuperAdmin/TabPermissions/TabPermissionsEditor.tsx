import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Checkbox, CircularProgress, Table, TableBody,
  TableCell, TableHead, TableRow, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

interface TabPermissionRow {
  role: string;
  tab_key: string;
  enabled: boolean;
}

const ROLES = ["super_admin", "tech_admin", "paralegal"];
const TAB_KEYS = [
  "lawyers", "certifications", "tickets", "schedule",
  "techadmin_calendar", "accounts", "logs", "tab_permissions", "badge",
];

/**
 * Host-only matrix editor: checkboxes per role x tab_key. `super_admin` x `tab_permissions`
 * is always disabled/checked in the UI (mirrors the server-enforced anti-lockout guard —
 * Host can never toggle off their own access to this editor).
 */
function TabPermissionsEditor() {
  const [matrix, setMatrix] = useState<Record<string, Record<string, boolean>>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const resp = await api.get<TabPermissionRow[]>("/api/superadmin/tab_permissions");
      const next: Record<string, Record<string, boolean>> = {};
      for (const role of ROLES) next[role] = {};
      for (const row of resp.data) {
        next[row.role] = { ...(next[row.role] ?? {}), [row.tab_key]: row.enabled };
      }
      setMatrix(next);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const toggle = (role: string, tabKey: string) => {
    if (role === "super_admin" && tabKey === "tab_permissions") return; // anti-lockout, UI-side mirror
    setMatrix((prev) => ({
      ...prev,
      [role]: { ...prev[role], [tabKey]: !prev[role]?.[tabKey] },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updates = ROLES.flatMap((role) =>
        TAB_KEYS.map((tabKey) => ({ role, tab_key: tabKey, enabled: !!matrix[role]?.[tabKey] }))
      );
      await api.put("/api/superadmin/tab_permissions", { updates });
      showAlert("Tab permissions saved", "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <CircularProgress size={24} />;

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>
        Tab Permissions
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Controls sidebar visibility only — data access is always enforced server-side
        regardless of these toggles.
      </Typography>
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>Tab</TableCell>
            {ROLES.map((role) => (
              <TableCell key={role} align="center">{role}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {TAB_KEYS.map((tabKey) => (
            <TableRow key={tabKey}>
              <TableCell>{tabKey}</TableCell>
              {ROLES.map((role) => (
                <TableCell key={role} align="center">
                  <Checkbox
                    checked={!!matrix[role]?.[tabKey]}
                    disabled={role === "super_admin" && tabKey === "tab_permissions"}
                    onChange={() => toggle(role, tabKey)}
                  />
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Button
        variant="contained"
        sx={{ mt: 2 }}
        onClick={handleSave}
        disabled={saving}
        startIcon={saving ? <CircularProgress size={18} color="inherit" /> : undefined}
      >
        {saving ? "Saving…" : "Save"}
      </Button>
    </Box>
  );
}

export default TabPermissionsEditor;
