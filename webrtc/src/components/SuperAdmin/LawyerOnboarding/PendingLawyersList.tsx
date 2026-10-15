import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Chip, Button, Alert,
  ToggleButtonGroup, ToggleButton, Tooltip, IconButton, Avatar,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
  Skeleton, Card, CardContent, useTheme, useMediaQuery,
  Switch, FormControlLabel, CircularProgress, TextField,
} from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import DeleteIcon from "@mui/icons-material/Delete";
import GavelIcon from "@mui/icons-material/Gavel";
import api, { extractApiError } from "../../Utils/apiClient";
import { normalizeWireRole } from "../../Utils/AuthContext";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { lastActiveLabel } from "./lastActive";
import { HostPageHeader, Pager } from "../hostChrome";
import { fetchLostKeyReports, LOST_KEYS_PATH } from "../LostKeyReports/lostKeyReportsApi";

/**
 * Legacy lawyers (registered before affidavit screening existed, see the
 * "Legacy" chip below) have no `full_name`/`profile_pic_url` in our own
 * tables — this app never stores a name for them independent of that
 * submission. Fall back to their Nostr kind-0 profile (the same source the
 * client-facing Available Lawyers directory reads) so the row isn't just a
 * blank "—". Only fetched when the DB-derived value is actually missing;
 * the API's own fields always take priority when present.
 */
function useNostrProfileFallback(npub: string, enabled: boolean) {
  const [profile, setProfile] = useState<{ name: string | null; picture: string | null }>({
    name: null,
    picture: null,
  });

  useEffect(() => {
    if (!enabled) return;
    const hex = convertToHex(npub);
    if (!hex) return;
    let cancelled = false;
    fetchMetadata(hex)
      .then((meta) => {
        if (cancelled || !meta) return;
        setProfile({
          name: meta.display_name || meta.DisplayName || meta.name || null,
          picture: meta.picture || null,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [npub, enabled]);

  return profile;
}

function LawyerName({
  npub,
  fullName,
  fallback = "—",
}: {
  npub: string;
  fullName: string | null;
  fallback?: string;
}) {
  const { name } = useNostrProfileFallback(npub, !fullName);
  return <>{fullName ?? name ?? fallback}</>;
}

function LawyerAvatar({
  npub,
  profilePicUrl,
  fullName,
  size,
  sx,
}: {
  npub: string;
  profilePicUrl: string | null;
  fullName: string | null;
  size: number;
  /** Merged over the size, so the desktop table can tint legacy rows without
   *  forking this component's Nostr fallback. */
  sx?: SxProps<Theme>;
}) {
  const { name, picture } = useNostrProfileFallback(npub, !profilePicUrl || !fullName);
  const src = profilePicUrl ?? picture ?? undefined;
  const initial = (fullName ?? name)?.[0] ?? "?";
  return (
    <Avatar src={src} sx={[{ width: size, height: size }, ...(Array.isArray(sx) ? sx : [sx])]}>
      {initial}
    </Avatar>
  );
}

interface LawyerApplication {
  user_id: number;
  npub: string;
  approval_status: string;
  rejection_feedback: string | null;
  reviewed_at: string | null;
  full_name: string | null;
  country: string | null;
  lawyer_registry_website: string | null;
  classification_label: string | null;
  classification_confidence: number | null;
  created_at: string | null;
  account_created_at: string | null;
  last_login_at: string | null;
  submission_id: number | null;
  submission_status: string | null;
  profile_pic_url: string | null;
  has_badge: boolean;
  /** Derived from `audit_logs`, not a stored column — see `services::badge_request`
   *  on the backend. "pending" surfaces inline Approve/Reject actions here. */
  badge_request_status: "pending" | "rejected" | null;
}

type StatusFilter = "all" | "pending" | "approved" | "rejected";

function statusChip(status: string) {
  const map: Record<string, { label: string; color: "warning" | "success" | "error" | "default" }> = {
    pending:  { label: "Pending",  color: "warning" },
    approved: { label: "Approved", color: "success" },
    rejected: { label: "Rejected", color: "error" },
  };
  const cfg = map[status] ?? { label: status, color: "default" };
  return <Chip label={cfg.label} size="small" color={cfg.color} />;
}

function badgeRequestChip(status: LawyerApplication["badge_request_status"]) {
  if (status === "pending") {
    return <Chip label="Badge Requested" size="small" color="warning" sx={{ ml: 0.5 }} />;
  }
  if (status === "rejected") {
    return <Chip label="Badge Rejected" size="small" variant="outlined" color="error" sx={{ ml: 0.5 }} />;
  }
  return null;
}

function classificationColor(label: string | null): "success" | "error" | "warning" | "default" {
  if (!label) return "default";
  const l = label.toLowerCase();
  if (l.includes("approve") || l.includes("compliant")) return "success";
  if (l.includes("reject") || l.includes("non")) return "error";
  return "warning";
}

const toExternalUrl = (url: string) =>
  /^https?:\/\//i.test(url) ? url : `https://${url}`;

/** The reference fixes the table at six rows per page, padding short pages, so the panel
 *  height and footer position never shift between pages or filters. */
const PAGE_SIZE = 6;
/** Every row — real, filler and skeleton — is pinned to this so the panel is the same
 *  height on every page. Sized for the tallest cell: the AI chip over its confidence line. */
const ROW_HEIGHT = 68;
const LEGACY_NAME = "Unnamed legacy record";
const LEGACY_FEEDBACK = "Legacy record — imported before AI screening";

const FILTER_CONFIG = [
  { key: "all"      as StatusFilter, label: "All",      paletteKey: "primary"  },
  { key: "pending"  as StatusFilter, label: "Pending",  paletteKey: "warning"  },
  { key: "approved" as StatusFilter, label: "Approved", paletteKey: "success"  },
  { key: "rejected" as StatusFilter, label: "Rejected", paletteKey: "error"    },
] as const;

function SkeletonRows() {
  return (
    <>
      {Array.from({ length: PAGE_SIZE }).map((_, i) => (
        <TableRow key={i} sx={{ height: ROW_HEIGHT }}>
          <TableCell sx={{ py: 1.25 }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
              <Skeleton variant="circular" width={26} height={26} />
              <Box sx={{ flex: 1 }}>
                <Skeleton variant="text" width={160} />
                <Skeleton variant="text" width={280} height={10} />
              </Box>
            </Box>
          </TableCell>
          <TableCell><Skeleton variant="rounded" width={110} height={22} /></TableCell>
          <TableCell><Skeleton variant="rounded" width={72} height={22} /></TableCell>
          <TableCell align="right"><Skeleton variant="rounded" width={56} height={24} sx={{ ml: "auto" }} /></TableCell>
        </TableRow>
      ))}
    </>
  );
}

function MobileSkeletonCards() {
  return (
    <>
      {Array.from({ length: 3 }).map((_, i) => (
        <Card key={i} sx={{ mb: 2 }}>
          <CardContent>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1.5 }}>
              <Skeleton variant="circular" width={44} height={44} />
              <Box sx={{ flex: 1 }}>
                <Skeleton variant="text" width="60%" />
                <Skeleton variant="text" width="40%" />
              </Box>
              <Skeleton variant="rounded" width={64} height={24} />
            </Box>
            <Skeleton variant="text" width="80%" />
            <Skeleton variant="rounded" width={80} height={28} sx={{ mt: 1.5 }} />
          </CardContent>
        </Card>
      ))}
    </>
  );
}

interface LawyerCleanupStatus {
  enabled: boolean;
  updated_at: string | null;
  updated_by_user_id: number | null;
}

/// Super Admin-only runtime toggle for the automated lawyer-cleanup worker. Renders nothing
/// for other roles (Paralegal also views this page) -- the backend enforces the real
/// boundary via `require_super_admin_role`; this is UI-visibility only.
function LawyerCleanupToggle() {
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [status, setStatus] = useState<LawyerCleanupStatus | null>(null);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmEnable, setConfirmEnable] = useState(false);

  useEffect(() => {
    api
      .get("/api/verify_bearer")
      .then((r) => {
        if (normalizeWireRole(r.data?.role ?? "") !== "super_admin") return;
        setIsSuperAdmin(true);
        return api.get("/api/superadmin/lawyer_cleanup/status").then((r2) => setStatus(r2.data));
      })
      .catch(() => {
        // Not authorized to see/use this control -- fail silent, same as `isSuperAdmin` staying false.
      });
  }, []);

  async function applyToggle(enabled: boolean) {
    setUpdating(true);
    setError(null);
    try {
      await api.post("/api/superadmin/lawyer_cleanup/toggle", { enabled });
      setStatus((prev) => ({ ...(prev ?? { updated_at: null, updated_by_user_id: null }), enabled }));
    } catch (e) {
      setError(extractApiError(e));
    } finally {
      setUpdating(false);
    }
  }

  if (!isSuperAdmin || !status) return null;

  return (
    <Box sx={{ mb: 2, display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
      <FormControlLabel
        control={
          <Switch
            checked={status.enabled}
            disabled={updating}
            onChange={(_, checked) => {
              if (checked) setConfirmEnable(true);
              else applyToggle(false);
            }}
          />
        }
        label={
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Automated lawyer cleanup {status.enabled ? "enabled" : "disabled"}
          </Typography>
        }
      />
      {updating && <CircularProgress size={16} />}
      {status.updated_at && (
        <Typography variant="caption" color="text.secondary">
          Last changed {new Date(status.updated_at).toLocaleString()}
        </Typography>
      )}
      {error && <Alert severity="error" sx={{ py: 0 }}>{error}</Alert>}

      <Dialog open={confirmEnable} onClose={() => setConfirmEnable(false)}>
        <DialogTitle>Enable automated lawyer cleanup?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This starts unattended, permanent deletion of long-inactive lawyer accounts that
            were never approved. There is no review step before deletion. You can turn this
            back off at any time.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmEnable(false)}>Cancel</Button>
          <Button
            color="warning"
            variant="contained"
            onClick={() => {
              setConfirmEnable(false);
              applyToggle(true);
            }}
          >
            Enable
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function PendingLawyersList() {
  const [lawyers, setLawyers] = useState<LawyerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [rawPage, setPage] = useState(0);
  const [confirmNpub, setConfirmNpub] = useState<string | null>(null);
  const [deletingNpub, setDeletingNpub] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [badgeRequestNpub, setBadgeRequestNpub] = useState<string | null>(null);
  const [badgeRequestError, setBadgeRequestError] = useState<string | null>(null);
  const [rejectBadgeNpub, setRejectBadgeNpub] = useState<string | null>(null);
  const [rejectBadgeFeedback, setRejectBadgeFeedback] = useState("");
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  const [lostKeyPending, setLostKeyPending] = useState(0);

  useEffect(() => {
    api
      .get("/api/superadmin/lawyers")
      .then((r) => setLawyers(r.data))
      .catch((e) => setError(extractApiError(e)))
      .finally(() => setLoading(false));
    // The count is a hint on the button; the list itself reports its own errors.
    fetchLostKeyReports("pending")
      .then((rows) => setLostKeyPending(rows.length))
      .catch(() => {});
  }, []);

  const counts = {
    all:      lawyers.length,
    pending:  lawyers.filter((l) => l.approval_status === "pending").length,
    approved: lawyers.filter((l) => l.approval_status === "approved").length,
    rejected: lawyers.filter((l) => l.approval_status === "rejected").length,
  };

  const filtered = filter === "all" ? lawyers : lawyers.filter((l) => l.approval_status === filter);
  // Pending badge requests float to the top regardless of the active filter —
  // they need review attention independent of the lawyer's (already-approved)
  // approval_status. Stable sort preserves relative order otherwise.
  const visible = [...filtered].sort((a, b) => {
    const aPending = a.badge_request_status === "pending" ? 1 : 0;
    const bPending = b.badge_request_status === "pending" ? 1 : 0;
    return bPending - aPending;
  });

  async function handleApproveBadgeRequest(npub: string) {
    setBadgeRequestNpub(npub);
    setBadgeRequestError(null);
    try {
      await api.post(`/api/superadmin/lawyers/${encodeURIComponent(npub)}/badge_request/approve`);
      setLawyers((prev) =>
        prev.map((l) => (l.npub === npub ? { ...l, has_badge: true, badge_request_status: null } : l))
      );
    } catch (e) {
      setBadgeRequestError(extractApiError(e) || "Failed to approve badge request");
    } finally {
      setBadgeRequestNpub(null);
    }
  }

  async function handleRejectBadgeRequestConfirm() {
    if (!rejectBadgeNpub || !rejectBadgeFeedback.trim()) return;
    const npub = rejectBadgeNpub;
    setBadgeRequestNpub(npub);
    setBadgeRequestError(null);
    try {
      await api.post(`/api/superadmin/lawyers/${encodeURIComponent(npub)}/badge_request/reject`, {
        feedback: rejectBadgeFeedback.trim(),
      });
      setLawyers((prev) =>
        prev.map((l) => (l.npub === npub ? { ...l, badge_request_status: "rejected" } : l))
      );
      setRejectBadgeNpub(null);
      setRejectBadgeFeedback("");
    } catch (e) {
      setBadgeRequestError(extractApiError(e) || "Failed to reject badge request");
    } finally {
      setBadgeRequestNpub(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  // Clamp rather than store a page that no longer exists — deleting the last row of the last
  // page would otherwise leave the table blank until the filter is touched.
  const page = Math.min(rawPage, pageCount - 1);
  const pageRows = visible.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const rangeStart = visible.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = page * PAGE_SIZE + pageRows.length;

  async function handleDeleteConfirm() {
    if (!confirmNpub) return;
    const npub = confirmNpub;
    setConfirmNpub(null);
    setDeletingNpub(npub);
    setDeleteError(null);
    try {
      await api.delete(`/api/superadmin/lawyers/${encodeURIComponent(npub)}/delete`);
      setLawyers((prev) => prev.filter((l) => l.npub !== npub));
    } catch (e: unknown) {
      // Two failures worth naming precisely, both newly reachable now that deletion actually
      // works: ACCOUNT_HAS_HISTORY (the lawyer filed or was assigned support tickets, so the
      // backend preserves them) and FORBIDDEN (deletion is super-admin-only — paralegals reach
      // this tab through the permissions matrix but cannot erase accounts). Falling back to
      // extractApiError keeps every other case readable instead of a generic string.
      setDeleteError(extractApiError(e) || "Failed to delete application");
    } finally {
      setDeletingNpub(null);
    }
  }

  // The reference's condensed metadata line: one ` · `-joined row under the name. Legacy
  // imports carry no name, dates or registry link, so those segments simply drop out.
  const metaSegments = (l: LawyerApplication): string[] =>
    [
      l.npub,
      l.country ?? "—",
      l.lawyer_registry_website ? "registry link" : "no registry link",
      l.created_at ? `submitted ${new Date(l.created_at).toLocaleDateString()}` : null,
      l.reviewed_at ? `reviewed ${new Date(l.reviewed_at).toLocaleDateString()}` : null,
      l.rejection_feedback
        ? `feedback: ${l.rejection_feedback}`
        : l.submission_id === null
          ? `feedback: ${LEGACY_FEEDBACK}`
          : null,
    ].filter(Boolean) as string[];

  const tableHead = (
    <TableHead>
      <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", py: 1.25 } }}>
        {["Applicant", "AI screening", "Status", "Action"].map((label, i) => (
          <TableCell
            key={label}
            align={label === "Action" ? "right" : "left"}
            sx={{
              width: [undefined, 160, 118, 116][i],
              color: "brand.onDark",
              fontSize: "0.55rem",
              letterSpacing: "0.16em",
              textTransform: "uppercase",
            }}
          >
            {label}
          </TableCell>
        ))}
      </TableRow>
    </TableHead>
  );

  return (
    <Box>
      <HostPageHeader
        title="Lawyer applications"
        eyebrow="Verification queue"
        right={
          <Box sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}>
            <Typography sx={{ fontSize: "0.72rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {counts.pending} pending · {counts.approved} approved · {counts.rejected} rejected
            </Typography>
            <Button
              size="small"
              variant="outlined"
              onClick={() => navigate(LOST_KEYS_PATH)}
              sx={{ textTransform: "none", borderRadius: "40px" }}
            >
              Lost-key reports{lostKeyPending > 0 ? ` (${lostKeyPending} pending)` : ""}
            </Button>
          </Box>
        }
      />

      <LawyerCleanupToggle />

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}
      {deleteError && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setDeleteError(null)}>
          {deleteError}
        </Alert>
      )}
      {badgeRequestError && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setBadgeRequestError(null)}>
          {badgeRequestError}
        </Alert>
      )}

      <ToggleButtonGroup
        value={filter}
        exclusive
        onChange={(_, v) => { if (v) { setFilter(v); setPage(0); } }}
        size="small"
        sx={{
          mb: 2,
          gap: 1,
          flexWrap: "wrap",
          "& .MuiToggleButtonGroup-grouped": { borderRadius: "40px !important", border: "1px solid !important", mx: 0 },
        }}
      >
        {FILTER_CONFIG.map(({ key, label }) => {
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


      {/* Mobile skeleton */}
      {isMobile && loading && <MobileSkeletonCards />}

      {/* Desktop skeleton */}
      {!isMobile && loading && (
        <TableContainer component={Paper} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <Table size="small" stickyHeader sx={{ tableLayout: "fixed" }}>
            {tableHead}
            <TableBody><SkeletonRows /></TableBody>
          </Table>
        </TableContainer>
      )}

      {/* Empty state — works at all sizes */}
      {!loading && !error && visible.length === 0 && (
        <Box sx={{ textAlign: "center", py: 8 }}>
          <GavelIcon sx={{ fontSize: 56, mb: 1.5, color: "text.disabled" }} />
          <Typography variant="h6" color="text.secondary">
            No {filter === "all" ? "" : filter} applications
          </Typography>
          <Typography variant="body2" color="text.disabled" sx={{ mt: 0.5 }}>
            {filter === "pending"
              ? "All caught up — no applications awaiting review."
              : `No ${filter === "all" ? "" : filter} applications to display.`}
          </Typography>
        </Box>
      )}

      {/* Mobile card list */}
      {isMobile && !loading && visible.length > 0 && (
        <Box>
          {visible.map((l) => (
            <Card key={l.user_id} sx={{ mb: 2, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
              <CardContent sx={{ pb: "12px !important" }}>
                <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, mb: 1 }}>
                  <LawyerAvatar npub={l.npub} profilePicUrl={l.profile_pic_url} fullName={l.full_name} size={44} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                      <LawyerName npub={l.npub} fullName={l.full_name} fallback="Unknown" />
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {[l.country, l.created_at ? new Date(l.created_at).toLocaleDateString() : null]
                        .filter(Boolean).join(" · ")}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      Last active: {lastActiveLabel(l.last_login_at, l.account_created_at)}
                    </Typography>
                  </Box>
                  {statusChip(l.approval_status)}
                  {badgeRequestChip(l.badge_request_status)}
                </Box>

                {l.badge_request_status === "pending" && (
                  <Box sx={{ display: "flex", gap: 1, mb: 1 }}>
                    <Button
                      fullWidth
                      size="small"
                      variant="contained"
                      color="success"
                      disabled={badgeRequestNpub === l.npub}
                      onClick={() => handleApproveBadgeRequest(l.npub)}
                    >
                      Approve Badge
                    </Button>
                    <Button
                      fullWidth
                      size="small"
                      variant="outlined"
                      color="error"
                      disabled={badgeRequestNpub === l.npub}
                      onClick={() => setRejectBadgeNpub(l.npub)}
                    >
                      Reject Badge
                    </Button>
                  </Box>
                )}

                {l.classification_label && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
                    <Chip label={l.classification_label} size="small" color={classificationColor(l.classification_label)} />
                    {l.classification_confidence != null && (
                      <Typography variant="caption" color="text.secondary">
                        {(l.classification_confidence * 100).toFixed(1)}%
                      </Typography>
                    )}
                  </Box>
                )}

                {l.rejection_feedback && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontStyle: "italic", display: "block", mb: 1 }}>
                    {l.rejection_feedback}
                  </Typography>
                )}

                {l.lawyer_registry_website && (
                  <Box sx={{ mb: 1 }}>
                    <a href={toExternalUrl(l.lawyer_registry_website)} target="_blank" rel="noreferrer" style={{ fontSize: "0.8rem" }}>
                      <OpenInNewIcon sx={{ fontSize: 12, verticalAlign: "middle", mr: 0.5 }} />
                      Registry
                    </a>
                  </Box>
                )}

                <Box sx={{ display: "flex", gap: 1, mt: 1.5 }}>
                  <Button
                    fullWidth
                    size="small"
                    variant={l.approval_status === "pending" ? "outlined" : "text"}
                    onClick={() => navigate(`/superadmin/lawyers/${encodeURIComponent(l.npub)}`)}
                  >
                    {l.approval_status === "pending" ? "Review" : "View"}
                  </Button>
                  <IconButton
                    size="small"
                    color="error"
                    disabled={deletingNpub === l.npub}
                    onClick={() => setConfirmNpub(l.npub)}
                  >
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Box>
              </CardContent>
            </Card>
          ))}
        </Box>
      )}

      {/* Desktop table — a fixed six rows per page, short pages padded with placeholder
          rows so the panel height and the footer never move between pages or filters. */}
      {!isMobile && !loading && visible.length > 0 && (
        <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
          <TableContainer>
            <Table size="small" sx={{ tableLayout: "fixed" }}>
              {tableHead}
              <TableBody>
                {pageRows.map((l) => {
                  const isLegacy = !l.full_name;
                  const meta = metaSegments(l);
                  return (
                    <TableRow
                      key={l.user_id}
                      hover
                      sx={{ height: ROW_HEIGHT, bgcolor: isLegacy ? "brand.surface2" : "transparent" }}
                    >
                      <TableCell sx={{ py: 1.25 }}>
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1.25, minWidth: 0 }}>
                          <LawyerAvatar
                            npub={l.npub}
                            profilePicUrl={l.profile_pic_url}
                            fullName={l.full_name}
                            size={26}
                            sx={{
                              fontSize: "0.7rem",
                              bgcolor: isLegacy ? "action.disabledBackground" : "primary.light",
                              color: isLegacy ? "text.disabled" : "primary.main",
                            }}
                          />
                          <Box sx={{ minWidth: 0 }}>
                            <Typography
                              sx={{
                                fontFamily: '"Cormorant Garamond", Georgia, serif',
                                fontSize: "0.95rem", lineHeight: 1.25,
                                color: isLegacy ? "text.secondary" : "text.primary",
                                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              }}
                            >
                              <LawyerName npub={l.npub} fullName={l.full_name} fallback={LEGACY_NAME} />
                            </Typography>
                            <Typography
                              // Last-active is not in the visible line the reference specifies,
                              // so it rides in the tooltip rather than being dropped outright.
                              title={`${meta.join(" · ")} · last active ${lastActiveLabel(l.last_login_at, l.account_created_at)}`}
                              sx={{
                                fontSize: "0.66rem", color: "text.secondary",
                                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              }}
                            >
                              {meta.join(" · ")}
                            </Typography>
                          </Box>
                        </Box>
                      </TableCell>

                      <TableCell>
                        {l.classification_label ? (
                          <>
                            <Chip
                              label={l.classification_label}
                              size="small"
                              color={classificationColor(l.classification_label)}
                              variant="outlined"
                              sx={{ fontSize: "0.58rem", textTransform: "uppercase", height: 22 }}
                            />
                            {l.classification_confidence != null && (
                              <Typography sx={{ fontSize: "0.66rem", color: "text.secondary", mt: 0.5 }}>
                                {(l.classification_confidence * 100).toFixed(1)}% confidence
                              </Typography>
                            )}
                          </>
                        ) : (
                          <Typography sx={{ color: "text.disabled" }}>—</Typography>
                        )}
                      </TableCell>

                      <TableCell>
                        {statusChip(l.approval_status)}
                        {badgeRequestChip(l.badge_request_status)}
                      </TableCell>

                      <TableCell align="right">
                        {/* Wraps because a pending badge request adds two more controls to this
                            cell, and the table's fixed layout gives it no extra width. */}
                        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 0.5, flexWrap: "wrap" }}>
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => navigate(`/superadmin/lawyers/${encodeURIComponent(l.npub)}`)}
                            sx={{
                              textTransform: "uppercase", fontSize: "0.62rem", letterSpacing: "0.08em",
                              borderRadius: "8px", px: 1.25, minWidth: 0,
                              color: l.approval_status === "pending" ? "primary.main" : "text.secondary",
                              borderColor: l.approval_status === "pending" ? "primary.main" : "divider",
                            }}
                          >
                            {l.approval_status === "pending" ? "Review" : "View"}
                          </Button>
                          {l.badge_request_status === "pending" && (
                            <>
                              <Button
                                size="small"
                                variant="contained"
                                color="success"
                                disabled={badgeRequestNpub === l.npub}
                                onClick={() => handleApproveBadgeRequest(l.npub)}
                                sx={{ textTransform: "uppercase", fontSize: "0.62rem", letterSpacing: "0.08em", borderRadius: "8px", px: 1.25, minWidth: 0 }}
                              >
                                Approve Badge
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                color="error"
                                disabled={badgeRequestNpub === l.npub}
                                onClick={() => setRejectBadgeNpub(l.npub)}
                                sx={{ textTransform: "uppercase", fontSize: "0.62rem", letterSpacing: "0.08em", borderRadius: "8px", px: 1.25, minWidth: 0 }}
                              >
                                Reject Badge
                              </Button>
                            </>
                          )}
                          <Tooltip title="Delete application" placement="top" arrow>
                            <span>
                              <IconButton
                                size="small"
                                color="error"
                                disabled={deletingNpub === l.npub}
                                onClick={() => setConfirmNpub(l.npub)}
                                sx={{ p: 0.5 }}
                              >
                                <DeleteIcon sx={{ fontSize: 15 }} />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Box>
                      </TableCell>
                    </TableRow>
                  );
                })}

                {Array.from({ length: PAGE_SIZE - pageRows.length }).map((_, i) => (
                  <TableRow key={`filler-${i}`} aria-hidden sx={{ height: ROW_HEIGHT }}>
                    <TableCell sx={{ py: 1.25 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
                        <Box
                          sx={{
                            width: 26, height: 26, borderRadius: "50%",
                            border: "1px dashed", borderColor: "divider",
                          }}
                        />
                        <Box sx={{ width: 140, height: 8, borderRadius: 4, bgcolor: "divider" }} />
                      </Box>
                    </TableCell>
                    <TableCell />
                    <TableCell />
                    <TableCell />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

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
              {rangeStart}–{rangeEnd} of {visible.length}
            </Typography>
            <Pager page={page} pageCount={pageCount} onChange={setPage} />
          </Box>
        </Paper>
      )}


      <Dialog open={confirmNpub !== null} onClose={() => setConfirmNpub(null)}>
        <DialogTitle>Delete application?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This will permanently remove the lawyer account and all associated submission data. This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmNpub(null)}>Cancel</Button>
          <Button onClick={handleDeleteConfirm} color="error" variant="contained">Delete</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={rejectBadgeNpub !== null}
        onClose={() => { setRejectBadgeNpub(null); setRejectBadgeFeedback(""); }}
      >
        <DialogTitle>Reject badge request?</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Explain why this badge request is being rejected — the lawyer will see this feedback
            and can request again.
          </DialogContentText>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={2}
            label="Feedback"
            value={rejectBadgeFeedback}
            onChange={(e) => setRejectBadgeFeedback(e.target.value)}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setRejectBadgeNpub(null); setRejectBadgeFeedback(""); }}>
            Cancel
          </Button>
          <Button
            onClick={handleRejectBadgeRequestConfirm}
            color="error"
            variant="contained"
            disabled={!rejectBadgeFeedback.trim() || badgeRequestNpub === rejectBadgeNpub}
          >
            Reject
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

export default PendingLawyersList;
