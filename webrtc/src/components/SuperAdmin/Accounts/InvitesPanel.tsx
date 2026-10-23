import { useEffect, useRef, useState } from "react";
import {
  Box, Button, Card, CircularProgress, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  ToggleButton, ToggleButtonGroup, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { Pager, PhonePager, PillHalf, SectionRule, StatusPill } from "../hostChrome";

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

const DAY_MS = 86_400_000;

function daysLeft(expiresAt: string): string {
  const days = Math.max(1, Math.ceil((Date.parse(expiresAt) - Date.now()) / DAY_MS));
  return `${days} day${days === 1 ? "" : "s"} left`;
}

function statusHalves(inv: InviteItem): PillHalf[] {
  switch (inv.status) {
    case "pending":
      return [{ text: "Active", tone: "warning", icon: "clock" }, { text: daysLeft(inv.expires_at), tone: "plain" }];
    case "used":
      return [{ text: "Used", tone: "success", icon: "check" }];
    case "expired":
      return [{ text: "Expired", tone: "plain", icon: "clock" }];
    case "revoked":
      return [{ text: "Revoked", tone: "error", icon: "cross" }];
    default:
      return [{ text: inv.status, tone: "plain" }];
  }
}

const formatExpiry = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });

/**
 * The Host's paralegal invites, a page at a time, with Revoke on the ones still pending. Creating
 * an invite happens in `InviteDialog`; `AccountsPage` remounts this panel afterwards so it reopens
 * on the first page of Active, where the new invite leads.
 */
function InvitesPanel() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<InviteCounts>(NO_COUNTS);
  const [loaded, setLoaded] = useState(false);
  const [filter, setFilter] = useState<InviteFilter>("active");
  const [rawPage, setPage] = useState(0);
  // Bumped to reload the same filter and page after a revoke.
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
      .catch((err) => console.error("[InvitesPanel] failed to load invites:", err))
      .finally(() => {
        if (request === latestRequest.current) setLoaded(true);
      });
  }, [filter, rawPage, reloadTick]);

  const chooseFilter = (next: InviteFilter) => {
    setFilter(next);
    setPage(0);
  };

  const handleRevoke = async (id: number) => {
    try {
      await api.post(`/api/host/invites/${id}/revoke`);
      showAlert("Invite revoked", "success");
      setReloadTick((t) => t + 1);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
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

  const revokeButton = (inv: InviteItem) => (
    <Button
      size="small"
      variant={isPhone ? "outlined" : "text"}
      onClick={() => handleRevoke(inv.id)}
      sx={{
        textTransform: "none", fontSize: "0.7rem", color: "primary.main",
        // A bare text link is a ~20px tap target; give it a real one.
        minHeight: { xs: 44, sm: 32 }, minWidth: 64,
      }}
    >
      Revoke
    </Button>
  );

  const pageFooter = (
    <Box
      sx={{
        display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: "wrap", gap: 1,
        px: 2, py: 1.25,
        // Grey text on the light-mode tan is 4.25:1; light footers sit on paper instead.
        bgcolor: (t) => (t.palette.mode === "dark" ? t.palette.brand.surface2 : t.palette.background.paper),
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
                  minHeight: { xs: 44, sm: "auto" },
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
      ) : isPhone ? (
        <>
          <Stack component="ul" spacing={1.25} sx={{ listStyle: "none", m: 0, p: 0 }}>
            {invites.map((inv) => (
              <Card
                key={inv.id}
                component="li"
                aria-label={inv.full_name}
                elevation={0}
                sx={{
                  display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.25,
                  border: "1px solid", borderColor: "divider", borderRadius: 2, px: 1.75, py: 1.5,
                }}
              >
                <Box sx={{ minWidth: 0, display: "flex", flexDirection: "column", gap: 0.5 }}>
                  <Typography sx={{ fontSize: "0.95rem" }}>{inv.full_name}</Typography>
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                    <StatusPill halves={statusHalves(inv)} />
                    <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
                      expires {new Date(inv.expires_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                    </Typography>
                  </Box>
                </Box>
                {inv.status === "pending" && revokeButton(inv)}
              </Card>
            ))}
          </Stack>
          <Card elevation={0} sx={{ mt: 1.25, border: "1px solid", borderColor: "divider" }}>{pageFooter}</Card>
        </>
      ) : (
        <Card>
          <TableContainer sx={{ overflowX: "auto" }}>
            <Table size="small" sx={{ minWidth: 640 }}>
              <TableHead>
                <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", color: "brand.onDark", fontSize: "0.55rem", letterSpacing: "0.16em", textTransform: "uppercase" } }}>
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
                    <TableCell sx={{ fontSize: "0.72rem" }}>{inv.full_name}</TableCell>
                    <TableCell sx={{ fontSize: "0.72rem" }}>{inv.department ?? "—"}</TableCell>
                    <TableCell><StatusPill halves={statusHalves(inv)} /></TableCell>
                    <TableCell sx={{ fontSize: "0.72rem", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                      {formatExpiry(inv.expires_at)}
                    </TableCell>
                    <TableCell align="right">{inv.status === "pending" && revokeButton(inv)}</TableCell>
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

export default InvitesPanel;
