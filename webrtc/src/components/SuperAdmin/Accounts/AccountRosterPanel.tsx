import { useCallback, useEffect, useState } from "react";
import {
  Box, Button, Card, Chip, CircularProgress, Stack, Typography,
} from "@mui/material";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

/** One approved Tech Admin or Paralegal, from the role-agnostic account-admin roster. */
interface AccountRosterItem {
  user_id: number;
  npub: string;
  /** `"tech_admin"` or `"paralegal"` — drives which controls apply (only tech admins can hold Head). */
  persona: "tech_admin" | "paralegal";
  is_head_tech_admin: boolean;
  full_name: string | null;
  department: string | null;
  deactivated_at: string | null;
}

const PERSONA_LABEL: Record<AccountRosterItem["persona"], string> = {
  tech_admin: "Tech Admin",
  paralegal: "Paralegal",
};

/**
 * Super-Admin-only account administration for Tech Admins and Paralegals: deactivate
 * (reversible — signs the account out, blocks login, keeps every record intact), reactivate,
 * and permanently delete (refused for any account with activity history — the backend offers
 * "deactivate instead" via the 409 `ACCOUNT_HAS_HISTORY` code).
 *
 * This used to be tech-admin-only and live inside `TechAdminDashboard.tsx` (a throwaway POC
 * component), which meant paralegals had no removal path at all and a Head Tech Admin — who
 * the backend does authorize for tech-admin removal — saw no controls because the old roster
 * endpoint was Super-Admin-only. Moving it here, generalized across both personas, fixes both:
 * this panel is reachable only via the `accounts` tab, which is Super-Admin-only in the tab
 * eligibility ceiling, so the gate now matches who can actually act on it.
 */
function AccountRosterPanel() {
  const [roster, setRoster] = useState<AccountRosterItem[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchRoster = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.get<AccountRosterItem[]>("/api/superadmin/accounts");
      setRoster(resp.data ?? []);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRoster(); }, [fetchRoster]);

  const setAccountActive = useCallback(async (npub: string, active: boolean) => {
    const verb = active ? "reactivate" : "deactivate";
    if (!active && !window.confirm(
      "Deactivate this account? They will be signed out and unable to log in until reactivated. " +
      "Nothing is deleted."
    )) return;

    try {
      await api.post(`/api/superadmin/accounts/${encodeURIComponent(npub)}/${verb}`);
      showAlert(`Account ${verb}d`, "success");
      fetchRoster();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  }, [fetchRoster]);

  const deleteAccount = useCallback(async (npub: string) => {
    if (!window.confirm(
      "Permanently delete this account? This cannot be undone. " +
      "Accounts with any activity history must be deactivated instead."
    )) return;

    try {
      await api.delete(`/api/superadmin/accounts/${encodeURIComponent(npub)}`);
      showAlert("Account deleted", "success");
      fetchRoster();
    } catch (err) {
      // The backend refuses to erase an account that filed, was assigned, escalated or issued
      // anything — offer the reversible action instead of leaving the user at a dead end.
      if (extractApiErrorCode(err) === "ACCOUNT_HAS_HISTORY") {
        showAlert(extractApiError(err), "warning");
        if (window.confirm(`${extractApiError(err)}\n\nDeactivate this account instead?`)) {
          await setAccountActive(npub, false);
        }
        return;
      }
      showAlert(extractApiError(err), "danger");
    }
  }, [fetchRoster, setAccountActive]);

  return (
    <Card sx={{ p: 2, mt: 3 }}>
      <Typography variant="h6" sx={{ mb: 0.5 }}>Tech Admins &amp; Paralegals</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Deactivating signs the account out and blocks login while keeping every record intact.
        Deletion is permanent and is refused for any account with activity history. The Head
        Tech Admin must be handed off (Tech Admin dashboard) before their account can be removed.
      </Typography>
      {loading && <CircularProgress size={20} />}
      {!loading && roster.length === 0 && (
        <Typography variant="body2" color="text.secondary">No approved Tech Admins or Paralegals.</Typography>
      )}
      <Stack spacing={1}>
        {roster.map((r) => (
          <Box
            key={r.npub}
            sx={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1.5,
            }}
          >
            <Box>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.full_name ?? "(no name)"}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>{r.npub}</Typography>
              <Chip size="small" label={PERSONA_LABEL[r.persona]} sx={{ ml: 1 }} />
              {r.department && <Chip size="small" label={r.department} sx={{ ml: 1 }} />}
              {r.is_head_tech_admin && <Chip size="small" color="primary" label="Head" sx={{ ml: 1 }} />}
              {r.deactivated_at && <Chip size="small" color="warning" label="Deactivated" sx={{ ml: 1 }} />}
            </Box>
            <Stack direction="row" spacing={1}>
              {r.deactivated_at ? (
                <Button size="small" variant="contained" onClick={() => setAccountActive(r.npub, true)}>
                  Reactivate
                </Button>
              ) : (
                <Button
                  size="small"
                  variant="outlined"
                  color="warning"
                  disabled={r.is_head_tech_admin}
                  onClick={() => setAccountActive(r.npub, false)}
                >
                  Deactivate
                </Button>
              )}
              <Button
                size="small"
                variant="text"
                color="error"
                disabled={r.is_head_tech_admin}
                onClick={() => deleteAccount(r.npub)}
              >
                Delete
              </Button>
            </Stack>
          </Box>
        ))}
      </Stack>
    </Card>
  );
}

export default AccountRosterPanel;
