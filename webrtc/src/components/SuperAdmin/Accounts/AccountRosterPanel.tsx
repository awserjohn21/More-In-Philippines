import { useCallback, useEffect, useState } from "react";
import {
  Box, Button, Card, CircularProgress, Stack, Typography,
} from "@mui/material";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { Pager, SectionRule, SoftChip } from "../hostChrome";

/** One approved Paralegal, from the account-admin roster. */
interface AccountRosterItem {
  user_id: number;
  npub: string;
  /** Always `"paralegal"` -- kept as a field (rather than a boolean) so this component needs
   * no shape change if a second invite-created persona is ever added back. */
  persona: "paralegal";
  full_name: string | null;
  department: string | null;
  deactivated_at: string | null;
}

/** Matches the invite list and the lawyer queue, so the accounts tab pages uniformly. */
const PAGE_SIZE = 6;

const PERSONA_LABEL: Record<AccountRosterItem["persona"], string> = {
  paralegal: "Paralegal",
};

/**
 * Super-Admin-only account administration for Paralegals: deactivate (reversible — signs the
 * account out, blocks login, keeps every record intact), reactivate, and permanently delete
 * (refused for any account with activity history — the backend offers "deactivate instead" via
 * the 409 `ACCOUNT_HAS_HISTORY` code).
 *
 * This used to also cover Tech Admins, including a Head-handoff requirement before removal;
 * that role and its Head concept were removed entirely (issue #272 / AD-100). This panel is
 * reachable only via the `accounts` tab, which is Super-Admin-only in the tab eligibility
 * ceiling.
 */
/**
 * `size="small"` gives these buttons roughly a 30px box, which is under the 44px minimum a
 * finger needs — fine with a mouse, a miss risk on a phone, and these actions deactivate and
 * delete accounts. Raised on `xs` only, so the desktop density is unchanged.
 */
const ROSTER_ACTION_SX = {
  textTransform: "uppercase",
  fontSize: "0.62rem",
  letterSpacing: "0.08em",
  minHeight: { xs: 44, sm: "auto" },
  flex: { xs: 1, sm: "0 0 auto" },
} as const;

function AccountRosterPanel() {
  const [roster, setRoster] = useState<AccountRosterItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(0);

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

  const pageCount = Math.max(1, Math.ceil(roster.length / PAGE_SIZE));
  // Clamped rather than stored: deleting the last row of the last page would otherwise leave
  // the pager pointing past the end and the list blank.
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = roster.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const rangeStart = roster.length === 0 ? 0 : safePage * PAGE_SIZE + 1;
  const rangeEnd = safePage * PAGE_SIZE + pageRows.length;

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <SectionRule
        label="Paralegals"
        right={
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography sx={{ fontSize: "0.66rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {rangeStart}–{rangeEnd} of {roster.length}
            </Typography>
            <Pager page={safePage} pageCount={pageCount} onChange={setPage} />
          </Box>
        }
      />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Deactivating signs the account out and blocks login while keeping every record intact.
        Deletion is permanent and is refused for any account with activity history.
      </Typography>

      {loading && <CircularProgress size={20} />}
      {!loading && roster.length === 0 && (
        <Typography variant="body2" color="text.secondary">No approved Paralegals.</Typography>
      )}

      <Stack spacing={1.25}>
        {pageRows.map((r) => (
          <Card
            key={r.npub}
            elevation={0}
            sx={{
              display: "flex", alignItems: "center", justifyContent: "space-between",
              flexWrap: "wrap", gap: 1.5,
              border: "1px solid", borderColor: "divider", borderRadius: 2, p: 2,
            }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mb: 0.5 }}>
                <Typography
                  sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem" }}
                >
                  {r.full_name ?? "(no name)"}
                </Typography>
                <SoftChip label={PERSONA_LABEL[r.persona]} tone="sage" />
                {r.department && <SoftChip label={r.department} />}
                {r.deactivated_at && <SoftChip label="Deactivated" tone="caution" />}
              </Box>
              <Typography
                title={r.npub}
                sx={{
                  fontSize: "0.66rem", color: "text.secondary",
                  fontVariantNumeric: "tabular-nums", wordBreak: "break-all",
                }}
              >
                {r.npub}
              </Typography>
            </Box>

            {/* Full width on a phone so the two actions sit on their own row under the
                identity block rather than being squeezed beside a wrapping npub. */}
            <Stack
              direction="row"
              spacing={1}
              sx={{ flexShrink: 0, width: { xs: "100%", sm: "auto" } }}
            >
              {r.deactivated_at ? (
                <Button
                  size="small"
                  variant="contained"
                  onClick={() => setAccountActive(r.npub, true)}
                  sx={ROSTER_ACTION_SX}
                >
                  Reactivate
                </Button>
              ) : (
                <Button
                  size="small"
                  variant="outlined"
                  color="warning"
                  onClick={() => setAccountActive(r.npub, false)}
                  sx={ROSTER_ACTION_SX}
                >
                  Deactivate
                </Button>
              )}
              <Button
                size="small"
                variant="outlined"
                onClick={() => deleteAccount(r.npub)}
                sx={{ ...ROSTER_ACTION_SX, color: "text.secondary", borderColor: "divider" }}
              >
                Delete
              </Button>
            </Stack>
          </Card>
        ))}
      </Stack>
    </Box>
  );
}

export default AccountRosterPanel;
