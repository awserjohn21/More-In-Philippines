import { useCallback, useEffect, useState } from "react";
import axios from "axios";
import {
  Box, Button, CircularProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { SectionRule, SoftChip } from "../hostChrome";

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

const STATUS_TONE: Record<OrganizationStatus, "default" | "sage" | "caution"> = {
  pending: "caution",
  active: "sage",
  suspended: "default",
  removed: "default",
};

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
 * Host Dashboard panel for the MoreInLaw organization directory.
 *
 * Every instance gets "Publish registration": it applies this organization to the directory
 * (`POST /api/host/organization/directory/republish`). Only the maintainer instance also gets
 * the registry below it, where a Super Admin proves, approves, suspends or removes the Hosts
 * that applied (`/api/host/registry/*`). On any other instance those routes answer 404, which is
 * how this panel knows to show just the first part.
 */
function HostOrganizationsPanel() {
  const [orgs, setOrgs] = useState<HostOrganizationRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const fetchOrgs = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.get<HostOrganizationRow[]>("/api/host/registry/organizations");
      setOrgs(resp.data);
    } catch (err) {
      setOrgs(null);
      if (!(axios.isAxiosError(err) && err.response?.status === 404)) {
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

  const publishRegistration = () =>
    run("publish", async () => {
      await api.post("/api/host/organization/directory/republish");
      return "Registration published. The MoreInLaw maintainer will review it.";
    });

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

  return (
    <Box sx={{ maxWidth: 1180, mt: 4 }}>
      <SectionRule label="MoreInLaw Directory" />
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        Apply this organization to the MoreInLaw directory. The registration is signed with the Host
        operator key; the maintainer checks that this site answers for it, then approves it.
      </Typography>
      <Box sx={{ mb: 3 }}>
        <Button
          variant="contained"
          onClick={publishRegistration}
          disabled={busy !== null}
          sx={ACTION_SX}
        >
          {busy === "publish" ? "Publishing…" : "Publish registration"}
        </Button>
      </Box>

      {loading && <CircularProgress size={20} />}

      {!loading && orgs && (
        <>
          <SectionRule label="Organizations" />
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
          ) : (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Organization</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Address</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {orgs.map((org) => {
                  const rowBusy = busy !== null;
                  return (
                    <TableRow key={org.id}>
                      <TableCell>
                        <Typography sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem" }}>
                          {org.name}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ wordBreak: "break-all" }}>
                          {org.portal_url}
                        </Typography>
                      </TableCell>
                      <TableCell><SoftChip label={org.status} tone={STATUS_TONE[org.status]} /></TableCell>
                      <TableCell>
                        <SoftChip
                          label={org.url_verified ? "Address proved" : "Not proved"}
                          tone={org.url_verified ? "sage" : "caution"}
                        />
                      </TableCell>
                      <TableCell align="right">
                        <Stack direction="row" spacing={0.5} sx={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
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
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </>
      )}
    </Box>
  );
}

export default HostOrganizationsPanel;
