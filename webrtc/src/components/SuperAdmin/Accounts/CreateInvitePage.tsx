import { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, MenuItem, Select,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
  ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader, Pager, PhonePager, SectionRule } from "../hostChrome";

interface InviteItem {
  id: number;
  invited_role: string;
  full_name: string;
  department: string | null;
  status: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

const STATUS_COLOR: Record<string, "default" | "success" | "warning" | "error"> = {
  pending: "warning",
  used: "success",
  expired: "default",
  revoked: "error",
};

type InviteFilter = "active" | "used" | "expired" | "revoked" | "all";

type InviteCounts = Record<InviteFilter, number>;

interface InvitePage {
  items: InviteItem[];
  total: number;
  counts: InviteCounts;
}

/** Active leads: the invites a Host can still act on. */
const FILTERS: { key: InviteFilter; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "used", label: "Used" },
  { key: "expired", label: "Expired" },
  { key: "revoked", label: "Revoked" },
  { key: "all", label: "All" },
];

const NO_COUNTS: InviteCounts = { active: 0, used: 0, expired: 0, revoked: 0, all: 0 };

/** Six rows a page, matching the applications queue. */
const PAGE_SIZE = 6;

/**
 * Super Admin ("Host") account provisioning: create a Paralegal invite and hand the
 * generated link to the new hire out-of-band. The raw token is shown here once, embedded in
 * the link, and is never retrievable again afterward.
 */
function CreateInvitePage() {
  const [invitedRole, setInvitedRole] = useState("paralegal");
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastLink, setLastLink] = useState<string | null>(null);
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<InviteCounts>(NO_COUNTS);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<InviteFilter>("active");
  const [rawPage, setPage] = useState(0);
  // Bumped to reload the same filter and page after a create or revoke.
  const [reloadTick, setReloadTick] = useState(0);
  const latestRequest = useRef(0);

  useEffect(() => {
    const request = ++latestRequest.current;
    api
      .get<InvitePage>("/api/host/invites", { params: { status: filter, page: rawPage, limit: PAGE_SIZE } })
      .then((resp) => {
        // Quick pill or page clicks can finish out of order; only the newest may land.
        if (request !== latestRequest.current) return;
        setInvites(resp.data.items);
        setTotal(resp.data.total);
        setCounts(resp.data.counts);
      })
      .catch((err) => console.error("[CreateInvitePage] failed to load invites:", err))
      .finally(() => {
        if (request === latestRequest.current) setLoaded(true);
      });
  }, [filter, rawPage, reloadTick]);

  const reload = () => setReloadTick((t) => t + 1);
  const chooseFilter = (next: InviteFilter) => {
    setFilter(next);
    setPage(0);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setLastLink(null);
    try {
      const resp = await api.post("/api/host/invites", {
        invited_role: invitedRole,
        full_name: fullName,
        department: department || undefined,
      });
      setLastLink(resp.data.invite_link);
      setFullName("");
      setDepartment("");
      showAlert("Invite created", "success");
      // The new invite is the newest active one, so it leads the first Active page.
      chooseFilter("active");
      reload();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (id: number) => {
    try {
      await api.post(`/api/host/invites/${id}/revoke`);
      showAlert("Invite revoked", "success");
      reload();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    showAlert("Copied to clipboard!", "success");
  };

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(rawPage, pageCount - 1);
  // Revoking the last invite of the last page leaves `rawPage` past the end; step back so the
  // effect asks for a page that exists instead of showing an empty table.
  useEffect(() => {
    if (rawPage > pageCount - 1) setPage(pageCount - 1);
  }, [rawPage, pageCount]);
  const rangeStart = invites.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = page * PAGE_SIZE + invites.length;
  const filterLabel = FILTERS.find((f) => f.key === filter)?.label ?? "";

  const pageFooter = (
    <Box
      sx={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: "wrap", gap: 1,
        px: 2, py: 1.25,
        bgcolor: "brand.surface2",
        borderTop: "1px solid", borderColor: "divider",
      }}
    >
      <Typography sx={{ fontSize: "0.66rem", color: "text.secondary" }}>
        {rangeStart}–{rangeEnd} of {total}
      </Typography>
      {isPhone
        ? <PhonePager page={page} pageCount={pageCount} onChange={setPage} />
        : <Pager page={page} pageCount={pageCount} onChange={setPage} ellipsis />}
    </Box>
  );

  return (
    <Box sx={{ maxWidth: 1180 }}>
      <HostPageHeader title="Account invites" eyebrow="Provisioning" inline={false} />

      <Card sx={{ p: 2.5, mb: 1 }} component="form" onSubmit={handleCreate}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "1fr", md: "200px 1fr 1fr auto" },
            gap: 1.5,
            alignItems: "start",
          }}
        >
          {/* Paralegal is the only invitable persona since the Tech Admin role was removed
              (issue #272 / AD-100). Kept as a Select rather than hardcoded so a future
              invite-created persona is a one-line addition here. */}
          <Select
            value={invitedRole}
            onChange={(e) => setInvitedRole(e.target.value)}
            size="small"
            sx={{ height: 42 }}
          >
            <MenuItem value="paralegal">Paralegal</MenuItem>
          </Select>
          <TextField
            label="Full name"
            required
            size="small"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            sx={{ "& .MuiInputBase-root": { height: 42 } }}
          />
          <TextField
            label="Department (optional)"
            size="small"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            sx={{ "& .MuiInputBase-root": { height: 42 } }}
          />
          <Button
            type="submit"
            variant="contained"
            disabled={submitting}
            startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
            sx={{ height: 42, textTransform: "none", px: 3, whiteSpace: "nowrap" }}
          >
            {submitting ? "Creating…" : "Create invite"}
          </Button>
        </Box>

        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
        {lastLink && (
          <Alert
            severity="success"
            onClick={() => copy(lastLink)}
            sx={{ mt: 2, cursor: "pointer", wordBreak: "break-all" }}
          >
            {lastLink} (click to copy)
          </Alert>
        )}
      </Card>

      <SectionRule label="Invites" />

      {loaded && (
        <ToggleButtonGroup
          exclusive
          value={filter}
          onChange={(_, next: InviteFilter | null) => { if (next) chooseFilter(next); }}
          aria-label="Show invites"
          sx={{
            mb: 2,
            gap: 1,
            flexWrap: "wrap",
            "& .MuiToggleButtonGroup-grouped": { borderRadius: "40px !important", border: "1px solid !important", mx: 0 },
          }}
        >
          {FILTERS.map(({ key, label }) => {
            const isSelected = filter === key;
            return (
              <ToggleButton
                key={key}
                value={key}
                sx={{
                  textTransform: "none",
                  px: 2,
                  py: 0.65,
                  fontSize: "0.72rem",
                  fontWeight: 500,
                  borderColor: isSelected ? "primary.main" : "divider",
                  color: isSelected ? "primary.contrastText" : "text.primary",
                  bgcolor: isSelected ? "primary.main" : "background.paper",
                  "&.Mui-selected": { bgcolor: "primary.main", color: "primary.contrastText" },
                  "&.Mui-selected:hover": { bgcolor: "primary.dark" },
                  "&:hover": { bgcolor: isSelected ? "primary.dark" : "action.hover" },
                }}
              >
                {label}&nbsp;
                <Box component="span" sx={{ fontWeight: 400, opacity: 0.8 }}>
                  ({counts[key]})
                </Box>
              </ToggleButton>
            );
          })}
        </ToggleButtonGroup>
      )}

      {!loaded ? (
        <CircularProgress size={24} />
      ) : invites.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {filter === "all" ? "No invites yet." : `No ${filterLabel.toLowerCase()} invites.`}
        </Typography>
      ) : (
        <Card>
          <TableContainer sx={{ overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 720 }}>
              <TableHead>
                <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", color: "brand.onDark", fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase" } }}>
                  <TableCell>Role</TableCell>
                  <TableCell>Name</TableCell>
                  <TableCell>Department</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Expires</TableCell>
                  <TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {invites.map((inv) => (
                  <TableRow key={inv.id} sx={{ height: 48 }}>
                    <TableCell sx={{ fontSize: "0.72rem" }}>{inv.invited_role}</TableCell>
                    <TableCell sx={{ fontSize: "0.72rem" }}>{inv.full_name}</TableCell>
                    <TableCell sx={{ fontSize: "0.72rem" }}>{inv.department ?? "—"}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={inv.status}
                        color={STATUS_COLOR[inv.status] ?? "default"}
                        variant="outlined"
                        sx={{ fontSize: "0.58rem", height: 20, textTransform: "uppercase" }}
                      />
                    </TableCell>
                    <TableCell sx={{ fontSize: "0.72rem", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {new Date(inv.expires_at).toLocaleString()}
                    </TableCell>
                    <TableCell align="right">
                      {inv.status === "pending" && (
                        <Button
                          size="small"
                          onClick={() => handleRevoke(inv.id)}
                          sx={{
                            textTransform: "none", fontSize: "0.7rem", color: "primary.main",
                            // A bare text link is a ~20px tap target; give it a real one.
                            minHeight: { xs: 44, sm: 32 }, minWidth: 64,
                          }}
                        >
                          Revoke
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          {pageFooter}
        </Card>
      )}
    </Box>
  );
}

export default CreateInvitePage;
