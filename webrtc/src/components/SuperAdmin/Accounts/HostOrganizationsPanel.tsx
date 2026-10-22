import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import {
  Box, Button, Card, CircularProgress, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { PillHalf, StatusPill } from "../hostChrome";

type OrganizationStatus = "pending" | "active" | "suspended" | "removed";

/** One organization, from `GET /api/host/registry/organizations`. */
interface HostOrganizationRow {
  id: number;
  slug: string;
  name: string;
  portal_url: string;
  api_url: string;
  operator_npub: string;
  status: OrganizationStatus;
  url_verified: boolean;
  directory_published_at: string | null;
}

interface SyncReport {
  inserted: number;
  updated: number;
  ignored: number;
  rejected: number;
  invalid: number;
}

const ACTION_SX = { textTransform: "uppercase", fontSize: "0.68rem", letterSpacing: "0.06em" } as const;

const STATUS_PILL: Record<OrganizationStatus, PillHalf> = {
  pending: { text: "Pending", tone: "warning", icon: "clock" },
  active: { text: "Approved", tone: "success", icon: "check" },
  suspended: { text: "Suspended", tone: "error", icon: "cross" },
  removed: { text: "Removed", tone: "plain", icon: "cross" },
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** Why Approve is unavailable, or null when it is allowed. Disabled with a reason rather than hidden. */
function approveBlockedReason(org: HostOrganizationRow): string | null {
  if (org.status === "active") return "Already approved.";
  if (org.status === "removed") return "A removed organization cannot be approved.";
  if (!org.url_verified) {
    return "The site has not proved it controls this address (not proved yet). Use Re-check once it is set up.";
  }
  return null;
}

/** A button that stays visible when it cannot be used and says why in a tooltip. */
function ActionButton({
  label, onClick, blockedReason, disabled,
}: { label: string; onClick: () => void; blockedReason?: string | null; disabled?: boolean }) {
  const blocked = Boolean(blockedReason);
  return (
    <span title={blockedReason ?? undefined}>
      <Button size="small" variant="outlined" onClick={onClick} disabled={blocked || disabled} sx={ACTION_SX}>
        {label}
      </Button>
    </span>
  );
}

/**
 * The maintainer's registry of Hosts that applied to the MoreInLaw directory: prove, approve,
 * suspend or remove them (`/api/host/registry/*`). Those routes answer 404 on every other instance,
 * which is how this panel knows to say so instead. Applying this organization to the directory is
 * `DirectoryRegistrationPanel`, under Publishing.
 */
function HostOrganizationsPanel() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [orgs, setOrgs] = useState<HostOrganizationRow[] | null>(null);
  const [notMaintainer, setNotMaintainer] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const fetchOrgs = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.get<HostOrganizationRow[]>("/api/host/registry/organizations");
      setOrgs(resp.data);
    } catch (err) {
      setOrgs(null);
      if (axios.isAxiosError(err) && err.response?.status === 404) {
        setNotMaintainer(true);
      } else {
        showAlert(extractApiError(err), "danger");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchOrgs(); }, [fetchOrgs]);

  const run = useCallback(async (key: string, request: () => Promise<string>) => {
    setBusy(key);
    try {
      showAlert(await request(), "success");
      await fetchOrgs();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setBusy(null);
    }
  }, [fetchOrgs]);

  const act = (org: HostOrganizationRow, verb: "approve" | "suspend" | "remove" | "reverify", done: string) =>
    run(`${verb}-${org.id}`, async () => {
      await api.post(`/api/host/registry/organizations/${org.id}/${verb}`);
      return `${done}: ${org.name}`;
    });

  const removeOrg = (org: HostOrganizationRow) => {
    if (!window.confirm(`Remove ${org.name} from MoreInLaw? It stays removed even if it applies again.`)) return;
    act(org, "remove", "Removed");
  };

  const syncNow = () =>
    run("sync", async () => {
      const { data } = await api.post<SyncReport>("/api/host/registry/sync");
      return `Checked the relays: ${data.inserted} new, ${data.updated} updated.`;
    });

  const republishAll = () =>
    run("republish-all", async () => {
      const { data } = await api.post<{ published: number; failed: number }>("/api/host/registry/republish_all");
      return data.failed > 0
        ? `Republished ${data.published} entries; ${data.failed} failed.`
        : `Republished ${data.published} entries.`;
    });

  const proofPill = (org: HostOrganizationRow) => (
    <StatusPill
      halves={[org.url_verified
        ? { text: "Address proved", tone: "success", icon: "check" }
        : { text: "Not proved", tone: "warning", icon: "clock" }]}
    />
  );

  const actions = (org: HostOrganizationRow) => {
    const rowBusy = busy !== null;
    return (
      <>
        <ActionButton
          label="Approve"
          blockedReason={approveBlockedReason(org)}
          disabled={rowBusy}
          onClick={() => act(org, "approve", "Approved")}
        />
        <ActionButton
          label="Re-check"
          disabled={rowBusy}
          onClick={() => act(org, "reverify", "Checked the address of")}
        />
        <ActionButton
          label="Suspend"
          blockedReason={org.status === "active" ? null : "Only an approved organization can be suspended."}
          disabled={rowBusy}
          onClick={() => act(org, "suspend", "Suspended")}
        />
        <ActionButton
          label="Remove"
          blockedReason={org.status === "removed" ? "Already removed." : null}
          disabled={rowBusy}
          onClick={() => removeOrg(org)}
        />
      </>
    );
  };

  if (loading && !orgs) return <CircularProgress size={20} />;

  if (notMaintainer) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 640 }}>
        Only the MoreInLaw maintainer's site keeps the list of organizations that applied to the
        directory, so there is nothing to review here. To list this organization, use Publishing.
      </Typography>
    );
  }

  if (!orgs) return null;

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Hosts that applied. An organization is listed in the app only after its site has proved
        it controls its address and you approve it.
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: "wrap" }}>
        <Button variant="contained" onClick={syncNow} disabled={busy !== null} sx={ACTION_SX}>
          {busy === "sync" ? "Checking…" : "Check relays now"}
        </Button>
        <Button variant="outlined" onClick={republishAll} disabled={busy !== null} sx={ACTION_SX}>
          {busy === "republish-all" ? "Republishing…" : "Republish all"}
        </Button>
      </Stack>

      {orgs.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No organizations have applied yet.</Typography>
      ) : isPhone ? (
        <Stack component="ul" spacing={1.25} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {orgs.map((org) => (
            <Card
              key={org.id}
              component="li"
              aria-label={org.name}
              elevation={0}
              sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 1.75, display: "flex", flexDirection: "column", gap: 1 }}
            >
              <Typography sx={{ fontSize: "0.95rem" }}>{org.name}</Typography>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                <StatusPill halves={[STATUS_PILL[org.status]]} />
                {proofPill(org)}
              </Box>
              <Typography sx={{ fontSize: "0.72rem", color: "text.secondary", wordBreak: "break-all" }}>
                {hostOf(org.portal_url)}
              </Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, "& > span": { display: "block" }, "& .MuiButton-root": { width: "100%", minHeight: 44 } }}>
                {actions(org)}
              </Box>
            </Card>
          ))}
        </Stack>
      ) : (
        <Card>
          <TableContainer sx={{ overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", color: "brand.onDark", fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase" } }}>
                  <TableCell>Organization</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Address</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {orgs.map((org) => (
                  <TableRow key={org.id}>
                    <TableCell>
                      <Typography sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem" }}>
                        {org.name}
                      </Typography>
                    </TableCell>
                    <TableCell><StatusPill halves={[STATUS_PILL[org.status]]} /></TableCell>
                    <TableCell>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography sx={{ fontSize: "0.72rem", wordBreak: "break-all" }}>{hostOf(org.portal_url)}</Typography>
                        {proofPill(org)}
                      </Box>
                    </TableCell>
                    <TableCell align="right">
                      <Stack direction="row" spacing={0.5} sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                        {actions(org)}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Card>
      )}
    </Box>
  );
}

export default HostOrganizationsPanel;
