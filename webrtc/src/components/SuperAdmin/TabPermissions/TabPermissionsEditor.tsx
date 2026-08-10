import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Checkbox, CircularProgress, Table, TableBody,
  TableCell, TableHead, TableRow, Typography, Tooltip,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useTabPermissionState } from "../../States/TabPermissionStates";
import {
  CONFIGURABLE_TAB_KEYS, TAB_ELIGIBILITY, TAB_META, TabKey,
} from "../tabCatalog";
import { AuthContextRole } from "../../Utils/AuthContext";

interface TabPermissionRow {
  role: string;
  tab_key: string;
  enabled: boolean;
  eligible: boolean;
}

/** The two roles this editor can actually configure. `super_admin` is rendered as a read-only
 * "Always" indicator (see CONFIGURABLE_ROLES's absence of it) -- it's eligible for every tab
 * and the server rejects disabling it, so a checkbox there would be permanently dead. */
const CONFIGURABLE_ROLES: readonly AuthContextRole[] = ["tech_admin", "paralegal"];

type Matrix = Record<TabKey, Partial<Record<AuthContextRole, boolean>>>;
type EligibleMap = Record<TabKey, Partial<Record<AuthContextRole, boolean>>>;

/**
 * Host-only matrix editor: checkboxes per (tab, role), bounded by the `TAB_ELIGIBILITY`
 * ceiling. `accounts` and `tab_permissions` are Super-Admin-only under the ceiling, so they're
 * excluded from this grid entirely (see `CONFIGURABLE_TAB_KEYS`) rather than shown as
 * permanently-disabled dead rows. The Super Admin column is likewise not a column of checkboxes
 * -- every tab is unconditionally granted to Super Admin, so it renders as a plain "Always"
 * label instead of implying it's a setting.
 */
function TabPermissionsEditor() {
  const [matrix, setMatrix] = useState<Matrix>({} as Matrix);
  const [eligible, setEligible] = useState<EligibleMap>({} as EligibleMap);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reloadTabPermissions = useTabPermissionState((state) => state.load);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await api.get<TabPermissionRow[]>("/api/superadmin/tab_permissions");
      const nextMatrix = {} as Matrix;
      const nextEligible = {} as EligibleMap;
      for (const row of resp.data) {
        const tabKey = row.tab_key as TabKey;
        const role = row.role as AuthContextRole;
        nextMatrix[tabKey] = { ...nextMatrix[tabKey], [role]: row.enabled };
        nextEligible[tabKey] = { ...nextEligible[tabKey], [role]: row.eligible };
      }
      setMatrix(nextMatrix);
      setEligible(nextEligible);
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

  const isEligible = (tabKey: TabKey, role: AuthContextRole) =>
    eligible[tabKey]?.[role] ?? TAB_ELIGIBILITY[tabKey].includes(role);

  const toggle = (tabKey: TabKey, role: AuthContextRole) => {
    if (!isEligible(tabKey, role)) return;
    setMatrix((prev) => ({
      ...prev,
      [tabKey]: { ...prev[tabKey], [role]: !prev[tabKey]?.[role] },
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      // Submit exactly the toggleable cells -- never a super_admin row (the server forces
      // those true and rejects disabling them) and never accounts/tab_permissions (excluded
      // from the grid entirely). 7 configurable tabs x 2 roles = 14 rows.
      const updates = CONFIGURABLE_TAB_KEYS.flatMap((tabKey) =>
        CONFIGURABLE_ROLES.map((role) => ({
          role,
          tab_key: tabKey,
          enabled: !!matrix[tabKey]?.[role],
        }))
      );
      await api.put("/api/superadmin/tab_permissions", { updates });
      await load();
      await reloadTabPermissions({ force: true });
      showAlert("Tab permissions saved", "success");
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
        Tab Permissions
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Grants or revokes real backend access, not just sidebar visibility. Account Invites and
        Tab Permissions itself always stay Super Admin only.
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
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Tab</TableCell>
              <TableCell align="center">Super Admin</TableCell>
              <TableCell align="center">Tech Admin</TableCell>
              <TableCell align="center">Paralegal</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {CONFIGURABLE_TAB_KEYS.map((tabKey) => (
              <TableRow key={tabKey}>
                <TableCell>{TAB_META[tabKey].label}</TableCell>
                <TableCell align="center">
                  <Tooltip title="Super Admin always has access to every tab" arrow>
                    <Typography variant="body2" color="text.secondary">
                      Always
                    </Typography>
                  </Tooltip>
                </TableCell>
                {CONFIGURABLE_ROLES.map((role) => {
                  const cellEligible = isEligible(tabKey, role);
                  if (cellEligible) {
                    return (
                      <TableCell key={role} align="center">
                        <Checkbox
                          checked={!!matrix[tabKey]?.[role]}
                          onChange={() => toggle(tabKey, role)}
                        />
                      </TableCell>
                    );
                  }
                  return (
                    <TableCell key={role} align="center">
                      <Tooltip
                        title={`${TAB_META[tabKey].label} is not available to this role. This is fixed in code, not a setting.`}
                        arrow
                      >
                        <Box component="span" sx={{ display: "inline-flex", alignItems: "center" }}>
                          <Checkbox checked={false} disabled />
                          <LockIcon fontSize="small" color="disabled" sx={{ ml: -0.5 }} />
                        </Box>
                      </Tooltip>
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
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

export default TabPermissionsEditor;
