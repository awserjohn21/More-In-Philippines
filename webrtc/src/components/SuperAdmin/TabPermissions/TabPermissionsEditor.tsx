// Tab Permissions: the Host chooses which dashboard tabs paralegals may open. This is real
// backend access, not just the sidebar. When it goes wrong the Host sees "Couldn't load",
// a switch that doesn't stick after Save, or a paralegal still seeing a tab that was turned off.
import { useEffect, useState } from "react";
import { Alert, Box, Button, Card, CircularProgress, Switch, Tooltip, Typography } from "@mui/material";
import LockIcon from "@mui/icons-material/Lock";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { useTabPermissionState } from "../../States/TabPermissionStates";
import {
  CONFIGURABLE_TAB_KEYS, TAB_ELIGIBILITY, TAB_META, TAB_ORDER, TabKey,
} from "../tabCatalog";
import { AuthContextRole } from "../../Utils/AuthContext";
import { HostPageHeader, SaveBar, StatusPill } from "../hostChrome";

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

/** What each switch gives a paralegal, in their terms rather than the tab's. */
const PARALEGAL_ACCESS: Partial<Record<TabKey, string>> = {
  lawyers: "Review lawyer applications and approve or reject them.",
  schedule: "Their own calendar and the tasks you assign them.",
  logs: "Read the audit trail: sign-ins, invites, permission changes.",
  badge: "See and download their own staff badge.",
};

/** Why a tab never reaches a paralegal; the ceiling itself lives in `TAB_ELIGIBILITY`. */
const HOST_ONLY_REASON: Partial<Record<TabKey, string>> = {
  accounts: "Creates accounts, so it stays with the Host.",
  tab_permissions: "This page: who can open what.",
  github_config: "Where issue reports are filed.",
  branding: "Changes the look for everyone.",
};

const HOST_ONLY_TABS = TAB_ORDER.filter((key) => !CONFIGURABLE_TAB_KEYS.includes(key));

/**
 * Host-only editor for what paralegals may open, bounded by the `TAB_ELIGIBILITY` ceiling.
 * Host-only tabs are listed, locked, rather than drawn as dead switches, and the Host
 * column is a fixed "Always" pill: the server rejects disabling the Host anywhere.
 */
function TabPermissionsEditor() {
  const [matrix, setMatrix] = useState<Matrix>({} as Matrix);
  const [saved, setSaved] = useState<Matrix>({} as Matrix);
  const [eligible, setEligible] = useState<EligibleMap>({} as EligibleMap);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reloadTabPermissions = useTabPermissionState((state) => state.load);

  const load = async () => {
    setError(null);
    try {
      const resp = await api.get<TabPermissionRow[]>("/api/host/tab_permissions");
      const nextMatrix = {} as Matrix;
      const nextEligible = {} as EligibleMap;
      for (const row of resp.data) {
        const tabKey = row.tab_key as TabKey;
        const role = row.role as AuthContextRole;
        nextMatrix[tabKey] = { ...nextMatrix[tabKey], [role]: row.enabled };
        nextEligible[tabKey] = { ...nextEligible[tabKey], [role]: row.eligible };
      }
      setMatrix(nextMatrix);
      setSaved(nextMatrix);
      setEligible(nextEligible);
      setLoaded(true);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  useEffect(() => {
    load();
  }, []);

  const isEligible = (tabKey: TabKey, role: AuthContextRole) =>
    eligible[tabKey]?.[role] ?? TAB_ELIGIBILITY[tabKey].includes(role);

  const changedTabs = CONFIGURABLE_TAB_KEYS.filter((tabKey) =>
    CONFIGURABLE_ROLES.some((role) => !!matrix[tabKey]?.[role] !== !!saved[tabKey]?.[role])
  );

  const toggle = (tabKey: TabKey, role: AuthContextRole) => {
    if (!isEligible(tabKey, role)) return;
    setSavedNote(false);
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
      // those true and rejects disabling them) and never a Host-only tab.
      const updates = CONFIGURABLE_TAB_KEYS.flatMap((tabKey) =>
        CONFIGURABLE_ROLES.map((role) => ({
          role,
          tab_key: tabKey,
          enabled: !!matrix[tabKey]?.[role],
        }))
      );
      await api.put("/api/host/tab_permissions", { updates });
      await load();
      await reloadTabPermissions({ force: true });
      setSavedNote(true);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setSaving(false);
    }
  };

  const preview = CONFIGURABLE_TAB_KEYS.filter((tabKey) => !!matrix[tabKey]?.paralegal);

  return (
    <Box sx={{ maxWidth: 1100 }}>
      <HostPageHeader title="Tab permissions" eyebrow="Access control" inline={false} />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 3, mt: -2, maxWidth: 760 }}>
        Choose what paralegals can open. This is real access, not just what the sidebar shows;
        the Host always has every tab.
      </Typography>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} action={<Button color="inherit" size="small" onClick={load}>Retry</Button>}>
          {error}
        </Alert>
      )}
      {savedNote && (
        <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSavedNote(false)}>
          Saved. Paralegals get the change the next time they open the dashboard.
        </Alert>
      )}

      {!loaded && !error && (
        <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}>
          <CircularProgress size={24} />
        </Box>
      )}

      {loaded && (
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2.5, alignItems: "flex-start" }}>
          <Box sx={{ flex: "999 1 560px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <Card elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
              <Box sx={rowGridSx({ head: true })}>
                <span>Tab</span>
                <Box component="span" sx={{ textAlign: "center" }}>Host</Box>
                <Box component="span" sx={{ textAlign: "right" }}>Paralegal</Box>
              </Box>
              {CONFIGURABLE_TAB_KEYS.map((tabKey) => {
                const label = TAB_META[tabKey].label;
                const canGrant = isEligible(tabKey, "paralegal");
                return (
                  <Box key={tabKey} sx={rowGridSx({ head: false })}>
                    <Box sx={{ display: "flex", flexDirection: "column", gap: 0.4, minWidth: 0 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography sx={{ fontSize: "0.86rem" }}>{label}</Typography>
                        {changedTabs.includes(tabKey) && <StatusPill halves={[{ text: "Unsaved", tone: "warning" }]} />}
                      </Box>
                      <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
                        {PARALEGAL_ACCESS[tabKey] ?? ""}
                      </Typography>
                    </Box>
                    <Box sx={{ textAlign: "center" }}>
                      <StatusPill halves={[{ text: "Always", tone: "plain", icon: "shield" }]} />
                    </Box>
                    <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                      {canGrant ? (
                        <Switch
                          color="success"
                          checked={!!matrix[tabKey]?.paralegal}
                          onChange={() => toggle(tabKey, "paralegal")}
                          slotProps={{ input: { role: "switch", "aria-label": `${label} for paralegals` } }}
                        />
                      ) : (
                        <Tooltip title={`${label} is not available to paralegals. This is fixed in code, not a setting.`} arrow>
                          <LockIcon fontSize="small" color="disabled" aria-label="Locked" />
                        </Tooltip>
                      )}
                    </Box>
                  </Box>
                );
              })}
            </Card>

            <Card component="section" aria-label="Host only" elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
              <Box sx={headStripSx}>Host only</Box>
              {HOST_ONLY_TABS.map((tabKey) => (
                <Box
                  key={tabKey}
                  sx={{
                    display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5,
                    minHeight: 52, px: 2.25, borderTop: "1px solid", borderColor: "divider",
                  }}
                >
                  <Box sx={{ display: "flex", flexDirection: "column", gap: 0.25 }}>
                    <Typography sx={{ fontSize: "0.86rem" }}>{TAB_META[tabKey].label}</Typography>
                    <Typography sx={{ fontSize: "0.74rem", color: "text.secondary" }}>
                      {HOST_ONLY_REASON[tabKey] ?? "Only the Host can open this tab."}
                    </Typography>
                  </Box>
                  <LockIcon fontSize="small" sx={{ color: "text.secondary" }} aria-label="Locked" />
                </Box>
              ))}
            </Card>
          </Box>

          <Box
            component="section"
            aria-label="What a paralegal sees"
            sx={{
              flex: "1 1 260px", minWidth: 0, display: "flex", flexDirection: "column", gap: 1.25,
              p: 2.25, borderRadius: "12px", bgcolor: "brand.sidebar", color: "brand.onDark",
            }}
          >
            <Typography sx={{ fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", opacity: 0.8 }}>
              What a paralegal sees
            </Typography>
            {preview.length === 0 ? (
              <Typography sx={{ fontSize: "0.8rem", opacity: 0.85 }}>
                Nothing yet: a paralegal would see an empty dashboard.
              </Typography>
            ) : (
              preview.map((tabKey) => (
                <Box
                  key={tabKey}
                  sx={{
                    display: "flex", alignItems: "center", gap: 1.25, minHeight: 36, px: 1.5,
                    borderRadius: "8px", bgcolor: "rgba(255,255,255,0.08)", fontSize: "0.86rem",
                    "& svg": { fontSize: 18 },
                  }}
                >
                  {TAB_META[tabKey].icon}
                  <span>{TAB_META[tabKey].label}</span>
                </Box>
              ))
            )}
          </Box>
        </Box>
      )}

      <SaveBar
        open={changedTabs.length > 0}
        message={`${changedTabs.length} unsaved change${changedTabs.length === 1 ? "" : "s"}`}
        saving={saving}
        onDiscard={() => setMatrix(saved)}
        onSave={handleSave}
      />
    </Box>
  );
}

const headStripSx = {
  px: 2.25, py: 1.5, bgcolor: "brand.thead", color: "brand.onDark",
  fontSize: "0.6rem", letterSpacing: "0.16em", textTransform: "uppercase", fontWeight: 500,
} as const;

/** Tab | Host | Paralegal, the same three tracks for the head and every row. */
function rowGridSx({ head }: { head: boolean }) {
  const grid = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) 96px 110px", alignItems: "center", gap: 1 } as const;
  return head
    ? { ...grid, ...headStripSx }
    : { ...grid, px: 2.25, py: 1, minHeight: 64, borderTop: "1px solid", borderColor: "divider" };
}

export default TabPermissionsEditor;
