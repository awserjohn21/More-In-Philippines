import { useCallback, useEffect, useState } from "react";
import {
  Box, Button, Card, CircularProgress, IconButton, Menu, MenuItem, Stack, Typography,
  useMediaQuery, useTheme,
} from "@mui/material";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { Pager, PillHalf, SectionRule, StatusPill } from "../hostChrome";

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

function rosterHalves(r: AccountRosterItem): PillHalf[] {
  const halves: PillHalf[] = [{ text: r.department ?? PERSONA_LABEL[r.persona], tone: "plain" }];
  if (r.deactivated_at) halves.push({ text: "Deactivated", tone: "warning", icon: "cross" });
  return halves;
}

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
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [roster, setRoster] = useState<AccountRosterItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(0);
  // The row asking "Delete …?" in place of its buttons.
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; row: AccountRosterItem } | null>(null);

  const fetchRoster = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.get<AccountRosterItem[]>("/api/host/accounts");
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
      await api.post(`/api/host/accounts/${encodeURIComponent(npub)}/${verb}`);
      showAlert(`Account ${verb}d`, "success");
      fetchRoster();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  }, [fetchRoster]);

  const deleteAccount = useCallback(async (npub: string) => {
    setConfirmingDelete(null);
    try {
      await api.delete(`/api/host/accounts/${encodeURIComponent(npub)}`);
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

      <Stack component="ul" spacing={1.25} sx={{ listStyle: "none", m: 0, p: 0 }}>
        {pageRows.map((r) => {
          const name = r.full_name ?? "(no name)";
          return (
            <Card
              key={r.npub}
              component="li"
              aria-label={name}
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
                    sx={{
                      fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem",
                      color: r.deactivated_at ? "text.secondary" : "text.primary",
                    }}
                  >
                    {name}
                  </Typography>
                  <StatusPill halves={rosterHalves(r)} />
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

              {confirmingDelete === r.npub ? (
                <Box
                  sx={{
                    display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap",
                    width: { xs: "100%", sm: "auto" },
                  }}
                >
                  <Typography variant="body2" sx={{ flex: { xs: "1 0 100%", sm: "0 1 auto" } }}>
                    Delete {name}? This can't be undone.
                  </Typography>
                  <Button size="small" variant="outlined" onClick={() => setConfirmingDelete(null)} sx={ROSTER_ACTION_SX}>
                    Cancel
                  </Button>
                  <Button size="small" variant="contained" color="error" onClick={() => deleteAccount(r.npub)} sx={ROSTER_ACTION_SX}>
                    Delete
                  </Button>
                </Box>
              ) : isPhone ? (
                <IconButton
                  aria-label={`More actions for ${name}`}
                  onClick={(e) => setMenu({ anchor: e.currentTarget, row: r })}
                  sx={{ width: 44, height: 44, border: "1px solid", borderColor: "divider", borderRadius: 2 }}
                >
                  <MoreHorizIcon />
                </IconButton>
              ) : (
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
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
                    onClick={() => setConfirmingDelete(r.npub)}
                    sx={{ ...ROSTER_ACTION_SX, color: "text.secondary", borderColor: "divider" }}
                  >
                    Delete
                  </Button>
                </Stack>
              )}
            </Card>
          );
        })}
      </Stack>

      <Menu anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {menu && (
          <MenuItem
            sx={{ minHeight: 44 }}
            onClick={() => {
              setMenu(null);
              setAccountActive(menu.row.npub, Boolean(menu.row.deactivated_at));
            }}
          >
            {menu.row.deactivated_at ? "Reactivate" : "Deactivate"}
          </MenuItem>
        )}
        {menu && (
          <MenuItem
            sx={{ minHeight: 44 }}
            onClick={() => {
              setMenu(null);
              setConfirmingDelete(menu.row.npub);
            }}
          >
            Delete
          </MenuItem>
        )}
      </Menu>
    </Box>
  );
}

export default AccountRosterPanel;
