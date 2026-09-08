import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Switch, Typography, Tooltip,
} from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useTabPermissionState } from "../../States/TabPermissionStates";
import {
  CONFIGURABLE_TAB_KEYS, TAB_ELIGIBILITY, TAB_META, TabKey,
} from "../tabCatalog";
import { AuthContextRole } from "../../Utils/AuthContext";
import { HostPageHeader } from "../hostChrome";

interface TabPermissionRow {
  role: string;
  tab_key: string;
  enabled: boolean;
  eligible: boolean;
}

/** The two roles this editor can actually configure. `super_admin` is rendered as a read-only
 * "Always" indicator (see CONFIGURABLE_ROLES's absence of it) -- it's eligible for every tab
 * and the server rejects disabling it, so a checkbox there would be permanently dead. */
const CONFIGURABLE_ROLES: readonly AuthContextRole[] = ["paralegal"];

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

  const roleCards = [
    {
      role: null as AuthContextRole | null,
      label: "Host",
      scope: "Every tab, always — cannot be revoked",
      accent: "primary.main",
    },
    {
      role: "paralegal" as AuthContextRole,
      label: "Paralegal",
      scope: "Client-facing screening and scheduling",
      accent: "success.main",
    },
  ];

  return (
    <Box sx={{ maxWidth: 1000 }}>
      <HostPageHeader title="Tab permissions" eyebrow="Access control" inline={false} />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3, mt: -2 }}>
        Grants or revokes real backend access, not just sidebar visibility. Account Invites and
        Tab Permissions themselves always stay Host-only.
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
        <>
          <Box
            sx={{
              display: "grid",
              // `min(300px, 100%)`, not a bare 300px: a bare minimum still applies when the
              // container is narrower than it, so on a 320px phone the track would be wider
              // than the space available and the cards would overflow sideways.
              gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))",
              gap: 2,
            }}
          >
            {roleCards.map(({ role, label, scope, accent }) => {
              const granted = role === null
                ? CONFIGURABLE_TAB_KEYS.length
                : CONFIGURABLE_TAB_KEYS.filter((t) => isEligible(t, role) && matrix[t]?.[role]).length;

              return (
                <Card
                  key={label}
                  elevation={0}
                  sx={{
                    border: "1px solid", borderColor: "divider", borderRadius: 2,
                    borderTop: "4px solid", borderTopColor: accent, overflow: "hidden",
                  }}
                >
                  <Box
                    sx={{
                      display: "flex", alignItems: "flex-start", justifyContent: "space-between",
                      gap: 1, p: 2, bgcolor: "brand.surface2",
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography
                        sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.3rem" }}
                      >
                        {label}
                      </Typography>
                      <Typography sx={{ fontSize: "0.66rem", color: "text.secondary" }}>
                        {scope}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      label={`${granted} / ${CONFIGURABLE_TAB_KEYS.length}`}
                      variant="outlined"
                      sx={{ flexShrink: 0, fontSize: "0.62rem", height: 22, borderColor: accent, color: accent }}
                    />
                  </Box>

                  {CONFIGURABLE_TAB_KEYS.map((tabKey) => {
                    const cellEligible = role !== null && isEligible(tabKey, role);
                    const on = role === null || !!matrix[tabKey]?.[role];
                    return (
                      <Box
                        key={tabKey}
                        sx={{
                          display: "flex", alignItems: "center", justifyContent: "space-between",
                          gap: 1, px: 2, minHeight: 44,
                          borderTop: "1px solid", borderColor: "divider",
                        }}
                      >
                        <Typography
                          sx={{
                            fontSize: "0.76rem",
                            color: on ? "text.primary" : "text.disabled",
                          }}
                        >
                          {TAB_META[tabKey].label}
                        </Typography>

                        {role === null ? (
                          <Tooltip title="The Host always has access to every tab" arrow>
                            <Typography
                              sx={{
                                fontSize: "0.55rem", letterSpacing: "0.14em",
                                textTransform: "uppercase", color: "text.secondary",
                              }}
                            >
                              Always on
                            </Typography>
                          </Tooltip>
                        ) : cellEligible ? (
                          <Switch
                            size="small"
                            checked={!!matrix[tabKey]?.[role]}
                            onChange={() => toggle(tabKey, role)}
                            slotProps={{ input: { "aria-label": `${TAB_META[tabKey].label} for ${label}` } }}
                          />
                        ) : (
                          <Tooltip
                            title={`${TAB_META[tabKey].label} is not available to this role. This is fixed in code, not a setting.`}
                            arrow
                          >
                            <Box component="span" sx={{ display: "inline-flex", alignItems: "center" }}>
                              <Switch size="small" checked={false} disabled />
                              <LockIcon fontSize="small" color="disabled" sx={{ ml: -0.5 }} />
                            </Box>
                          </Tooltip>
                        )}
                      </Box>
                    );
                  })}
                </Card>
              );
            })}
          </Box>

          <Box sx={{ display: "flex", alignItems: "center", gap: 2, mt: 3, flexWrap: "wrap" }}>
            <Button
              variant="contained"
              onClick={handleSave}
              disabled={saving}
              startIcon={saving ? <CircularProgress size={18} color="inherit" /> : undefined}
              sx={{ textTransform: "none", px: 3 }}
            >
              {saving ? "Saving…" : "Save changes"}
            </Button>
            <Typography sx={{ fontSize: "0.66rem", color: "text.secondary" }}>
              {CONFIGURABLE_ROLES.map((role) => {
                const n = CONFIGURABLE_TAB_KEYS.filter((t) => isEligible(t, role) && matrix[t]?.[role]).length;
                return `Paralegal has ${n} of ${CONFIGURABLE_TAB_KEYS.length} tabs`;
              }).join(" · ")}
            </Typography>
          </Box>
        </>
      )}
    </Box>
  );
}

export default TabPermissionsEditor;
