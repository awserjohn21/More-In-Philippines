import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { PillHalf, StatusPill } from "../hostChrome";

type ProofStatus = "unchecked" | "proved" | "failed";
type PeerStatus = "none" | "pending" | "active" | "blocked";

/** One organization, from `GET /api/host/federation/orgs`. */
interface FederationOrg {
  id: number;
  coord: string;
  slug: string;
  name: string;
  url: string;
  source: string;
  proof_status: ProofStatus;
  proof_error: string | null;
  peer_status: PeerStatus;
  verified_by_us: boolean;
  note: string | null;
  verified_by_count: number;
  is_self: boolean;
}

interface FederationState {
  last_published_set_id: string | null;
  last_published_coords: string[];
  last_sync_at: string | null;
  last_sync_error: string | null;
}

interface SyncReport {
  skipped: string | null;
  registrations_seen: number;
  peers_polled: number;
  proofs_run: number;
  published: boolean;
  errors: string[];
}

type Filter = "all" | "verified" | "pending" | "failed" | "hidden";

const FILTERS: { key: Filter; label: string; test: (o: FederationOrg) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  { key: "verified", label: "Verified by us", test: (o) => o.verified_by_us },
  { key: "pending", label: "Pending peers", test: (o) => o.peer_status === "pending" },
  { key: "failed", label: "Failed proof", test: (o) => o.proof_status === "failed" },
  { key: "hidden", label: "Hidden", test: (o) => o.peer_status === "blocked" },
];

const ACTION_SX = { textTransform: "uppercase", fontSize: "0.68rem", letterSpacing: "0.06em" } as const;

const PEER_PILL: Record<PeerStatus, PillHalf> = {
  none: { text: "Not a peer", tone: "plain" },
  pending: { text: "Peer requested", tone: "warning", icon: "clock" },
  active: { text: "Peer", tone: "success", icon: "check" },
  blocked: { text: "Hidden", tone: "error", icon: "cross" },
};

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

/** A button that stays visible when it cannot be used and says why in a tooltip. */
function ActionButton({
  label, onClick, blockedReason, disabled,
}: { label: string; onClick: () => void; blockedReason?: string | null; disabled?: boolean }) {
  return (
    <span title={blockedReason ?? undefined}>
      <Button size="small" variant="outlined" onClick={onClick} disabled={Boolean(blockedReason) || disabled} sx={ACTION_SX}>
        {label}
      </Button>
    </span>
  );
}

/**
 * This instance's own list of MoreInLaw organizations: which ones it knows, whether their
 * address is proved, which it verified (privately signed, shared only with accepted peers) and
 * which it hides. Every Host has it; there is no central maintainer.
 */
function FederationPanel() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [orgs, setOrgs] = useState<FederationOrg[] | null>(null);
  const [state, setState] = useState<FederationState | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [addUrl, setAddUrl] = useState("");
  const [verifying, setVerifying] = useState<FederationOrg | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await api.get<{ orgs: FederationOrg[]; state: FederationState }>("/api/host/federation/orgs");
      setOrgs(data.orgs);
      setState(data.state);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      setOrgs((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const run = useCallback(async (key: string, request: () => Promise<string>) => {
    setBusy(key);
    try {
      showAlert(await request(), "success");
      await load();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setBusy(null);
    }
  }, [load]);

  const visible = useMemo(() => {
    const test = FILTERS.find((f) => f.key === filter)?.test ?? (() => true);
    return (orgs ?? []).filter(test);
  }, [orgs, filter]);

  const syncNow = () =>
    run("sync", async () => {
      const { data } = await api.post<SyncReport>("/api/host/federation/sync");
      if (data.skipped) return `Nothing to check yet: ${data.skipped}`;
      const errors = data.errors.length > 0 ? ` ${data.errors.length} step(s) failed; see the status line.` : "";
      return `Checked: ${data.registrations_seen} registrations, ${data.peers_polled} peers, ${data.proofs_run} address checks.${errors}`;
    });

  const addOrg = () =>
    run("add", async () => {
      const { data } = await api.post<FederationOrg>("/api/host/federation/orgs", { url: addUrl.trim() });
      setAddUrl("");
      return data.proof_status === "proved"
        ? `Added ${data.name}.`
        : `Added ${data.name}, but it is not proved yet${data.proof_error ? `: ${data.proof_error}` : "."}`;
    });

  const setPeer = (org: FederationOrg, status: "active" | "blocked" | "none", done: string) =>
    run(`peer-${org.id}`, async () => {
      await api.post(`/api/host/federation/orgs/${org.id}/peer`, { status });
      return `${done}: ${org.name}`;
    });

  const recheck = (org: FederationOrg) =>
    run(`recheck-${org.id}`, async () => {
      await api.post(`/api/host/federation/orgs/${org.id}/recheck`);
      return `Checked the address of ${org.name}`;
    });

  const unverify = (org: FederationOrg) =>
    run(`verify-${org.id}`, async () => {
      await api.delete(`/api/host/federation/orgs/${org.id}/verify`);
      return `Removed your verification of ${org.name}`;
    });

  const confirmVerify = () => {
    const org = verifying;
    if (!org) return;
    setVerifying(null);
    run(`verify-${org.id}`, async () => {
      await api.post(`/api/host/federation/orgs/${org.id}/verify`, note.trim() ? { note: note.trim() } : {});
      return `Verified ${org.name}`;
    });
  };

  const proofPill = (org: FederationOrg) => (
    <span title={org.proof_error ?? undefined}>
      <StatusPill
        halves={[org.proof_status === "proved"
          ? { text: "Address proved", tone: "success", icon: "check" }
          : { text: "Not proved", tone: org.proof_status === "failed" ? "error" : "warning", icon: "clock" }]}
      />
    </span>
  );

  const peerPill = (org: FederationOrg) =>
    org.is_self ? <StatusPill halves={[{ text: "This site", tone: "info", icon: "shield" }]} /> : <StatusPill halves={[PEER_PILL[org.peer_status]]} />;

  const actions = (org: FederationOrg) => {
    const rowBusy = busy !== null;
    const selfReason = org.is_self ? "This is your own organization." : null;
    const unproved = org.proof_status !== "proved" ? "Its address is not proved yet." : null;
    return (
      <>
        {org.verified_by_us ? (
          <ActionButton label="Unverify" disabled={rowBusy} blockedReason={selfReason} onClick={() => unverify(org)} />
        ) : (
          <ActionButton
            label="Verify"
            disabled={rowBusy}
            blockedReason={selfReason ?? unproved}
            onClick={() => { setNote(""); setVerifying(org); }}
          />
        )}
        {org.peer_status === "active" ? (
          <ActionButton label="Stop peering" disabled={rowBusy} blockedReason={selfReason} onClick={() => setPeer(org, "none", "Stopped peering with")} />
        ) : (
          <ActionButton
            label="Accept peer"
            disabled={rowBusy}
            blockedReason={selfReason ?? unproved}
            onClick={() => setPeer(org, "active", "Accepted as a peer")}
          />
        )}
        {org.peer_status === "blocked" ? (
          <ActionButton label="Unhide" disabled={rowBusy} blockedReason={selfReason} onClick={() => setPeer(org, "none", "Unhid")} />
        ) : (
          <ActionButton label="Hide" disabled={rowBusy} blockedReason={selfReason} onClick={() => setPeer(org, "blocked", "Hid")} />
        )}
        <ActionButton label="Re-check" disabled={rowBusy} blockedReason={selfReason} onClick={() => recheck(org)} />
      </>
    );
  };

  if (!orgs) return <CircularProgress size={20} />;

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, maxWidth: 720 }}>
        Organizations this site knows. Each one appears on the public Organizations page once its
        address is proved. What you verify stays private and is shared only with peers you accept.
      </Typography>
      {state && (
        <Typography variant="caption" role="status" color="text.secondary" sx={{ display: "block", mb: 1.5 }}>
          Last check: {when(state.last_sync_at)}.
          {state.last_sync_error ? ` Last error: ${state.last_sync_error}.` : ""}
          {" "}Published list: {state.last_published_coords.length} organization(s).
        </Typography>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 2, alignItems: { sm: "flex-start" } }}>
        <TextField
          size="small"
          label="Organization address"
          placeholder="https://firm.example"
          value={addUrl}
          onChange={(e) => setAddUrl(e.target.value)}
          sx={{ minWidth: { sm: 320 } }}
        />
        <Button variant="contained" onClick={addOrg} disabled={busy !== null || !addUrl.trim()} sx={{ ...ACTION_SX, minHeight: 40 }}>
          Add organization
        </Button>
        <Button variant="outlined" onClick={syncNow} disabled={busy !== null} sx={{ ...ACTION_SX, minHeight: 40 }}>
          {busy === "sync" ? "Checking…" : "Check now"}
        </Button>
      </Stack>

      <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 2, flexWrap: "wrap" }}>
        {FILTERS.map((f) => (
          <Chip
            key={f.key}
            label={f.label}
            clickable
            color={filter === f.key ? "primary" : "default"}
            variant={filter === f.key ? "filled" : "outlined"}
            aria-pressed={filter === f.key}
            onClick={() => setFilter(f.key)}
          />
        ))}
      </Stack>

      {visible.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No organizations match this filter.</Typography>
      ) : isPhone ? (
        <Stack component="ul" spacing={1.25} sx={{ listStyle: "none", m: 0, p: 0 }}>
          {visible.map((org) => (
            <Card
              key={org.id}
              component="li"
              aria-label={org.name}
              elevation={0}
              sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 1.75, display: "flex", flexDirection: "column", gap: 1 }}
            >
              <Typography sx={{ fontSize: "0.95rem" }}>{org.name}</Typography>
              <Typography sx={{ fontSize: "0.72rem", color: "text.secondary", wordBreak: "break-all" }}>{hostOf(org.url)}</Typography>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                {proofPill(org)}
                {peerPill(org)}
                <Typography sx={{ fontSize: "0.72rem" }}>Verified by {org.verified_by_count}</Typography>
              </Box>
              <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, "& > span": { display: "block" }, "& .MuiButton-root": { width: "100%", minHeight: 44 } }}>
                {actions(org)}
              </Box>
            </Card>
          ))}
        </Stack>
      ) : (
        <Card>
          <TableContainer sx={{ overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 820 }}>
              <TableHead>
                <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", color: "brand.onDark", fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase" } }}>
                  <TableCell>Organization</TableCell>
                  <TableCell>Address</TableCell>
                  <TableCell>Peer</TableCell>
                  <TableCell align="right">Verified by</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visible.map((org) => (
                  <TableRow key={org.id}>
                    <TableCell>
                      <Typography sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem" }}>{org.name}</Typography>
                      {org.verified_by_us && (
                        <Typography sx={{ fontSize: "0.68rem", color: "text.secondary" }}>
                          Verified by us{org.note ? `: ${org.note}` : ""}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography sx={{ fontSize: "0.72rem", wordBreak: "break-all" }}>{hostOf(org.url)}</Typography>
                        {proofPill(org)}
                      </Box>
                    </TableCell>
                    <TableCell>{peerPill(org)}</TableCell>
                    <TableCell align="right">{org.verified_by_count}</TableCell>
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

      <Dialog open={verifying !== null} onClose={() => setVerifying(null)} fullWidth maxWidth="xs">
        <DialogTitle>Verify {verifying?.name}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Peers you accept see that you verified this organization. The note stays on this site.
          </Typography>
          <TextField
            label="Private note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            multiline
            minRows={2}
            fullWidth
            slotProps={{ htmlInput: { maxLength: 500 } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setVerifying(null)}>Cancel</Button>
          <Button variant="contained" onClick={confirmVerify}>Verify</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default FederationPanel;
