// Lists every lawyer application with its status and the AI result the phone reported.
// The Host reviews, approves or rejects from here, and deletes only rejected or never-submitted
// ones. This runs when the Host opens Lawyer onboarding and reports a missing application, a
// wrong status, an empty table or a blank AI screening column.

import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Chip, Button, Alert,
  ToggleButtonGroup, ToggleButton, IconButton, Avatar,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
  Skeleton, Card, CardContent, useTheme, useMediaQuery,
  Switch, FormControlLabel, CircularProgress, TextField,
  Menu, MenuItem, Divider, Drawer, InputAdornment,
} from "@mui/material";
import type { SxProps, Theme } from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import GavelIcon from "@mui/icons-material/Gavel";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import SearchIcon from "@mui/icons-material/Search";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import api, { extractApiError } from "../../Utils/apiClient";
import { normalizeWireRole } from "../../Utils/AuthContext";
import { convertToHex, fetchMetadata } from "../../Utils/NostrUtilsGlobal";
import { shortNpub } from "../../Utils/npubDisplay";
import { showAlert } from "../../Utils/AlertContext";
import { lastActiveLabel } from "./lastActive";
import { HostPageHeader, Pager, PhonePager, StatusPill, type PillHalf } from "../hostChrome";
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

type ListTab = "needs_review" | "no_submission" | "approved" | "rejected" | "all";

interface ListCounts {
  all: number;
  pending: number;
  needs_review: number;
  no_submission: number;
  approved: number;
  rejected: number;
  badge_requests: number;
}

/** One page of `GET /api/host/lawyers?status&q&page&limit`. `counts` covers every tab,
 *  whatever page or search is on screen; `total` is this tab and search across all pages. */
interface LawyerPage {
  items: LawyerApplication[];
  total: number;
  counts: ListCounts;
}

const NO_COUNTS: ListCounts = {
  all: 0, pending: 0, needs_review: 0, no_submission: 0, approved: 0, rejected: 0, badge_requests: 0,
};

/** "Needs review" leads: on the local data two thirds of the pending rows are legacy
 *  imports with nothing to review, and they used to bury the real applications. */
const TABS: { key: ListTab; label: string }[] = [
  { key: "needs_review",  label: "Needs review" },
  { key: "no_submission", label: "Pending, no submission" },
  { key: "approved",      label: "Approved" },
  { key: "rejected",      label: "Rejected" },
  { key: "all",           label: "All" },
];

const SEARCH_DEBOUNCE_MS = 300;
const DAY_MS = 86_400_000;

/** How long an application has waited since its latest submission. Amber after a week
 *  and red after two: the order to work through the queue, not a deadline. */
function waitingHalf(submittedAt: string): PillHalf {
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(submittedAt)) / DAY_MS));
  return {
    text: days === 0 ? "Today" : days === 1 ? "1 day" : `${days} days`,
    tone: days >= 14 ? "error" : days >= 7 ? "warning" : "plain",
  };
}

/** Approval on the left; on the right what goes with it: days waiting or "No submission"
 *  for a pending lawyer, the badge for an approved one. */
function statusHalves(l: LawyerApplication): [PillHalf, PillHalf | null] {
  if (l.approval_status === "pending") {
    const pending: PillHalf = { text: "Pending", tone: "warning", icon: "clock" };
    return [pending, l.created_at && l.submission_id !== null ? waitingHalf(l.created_at) : { text: "No submission", tone: "plain" }];
  }
  if (l.approval_status === "rejected") return [{ text: "Rejected", tone: "error", icon: "cross" }, null];
  const approved: PillHalf = { text: "Approved", tone: "success", icon: "check" };
  if (l.badge_request_status === "pending") return [approved, { text: "Badge requested", tone: "info", icon: "shield" }];
  if (l.badge_request_status === "rejected") return [approved, { text: "Badge rejected", tone: "error", icon: "shield" }];
  if (l.has_badge) return [approved, { text: "Badge ✓", tone: "plain", icon: "shield" }];
  return [approved, null];
}

function LawyerStatusPill({ lawyer }: { lawyer: LawyerApplication }) {
  return <StatusPill halves={statusHalves(lawyer).filter((h): h is PillHalf => h !== null)} />;
}

function classificationColor(label: string | null): "success" | "error" | "warning" | "default" {
  if (!label) return "default";
  const l = label.toLowerCase();
  // "non" is tested first: "affidavit_non_compliant" also contains "compliant".
  if (l.includes("reject") || l.includes("non")) return "error";
  if (l.includes("approve") || l.includes("compliant") || l.includes("stamp")) return "success";
  return "warning";
}

const SCREENING_WORDS: Record<string, string> = {
  affidavit_compliant: "Compliant",
  affidavit_non_compliant: "Non-compliant",
  affidavit_unreadable: "Unreadable",
  stamp_recognised: "Stamp recognised",
};
const screeningWord = (label: string) => SCREENING_WORDS[label] ?? label;

const toExternalUrl = (url: string) =>
  /^https?:\/\//i.test(url) ? url : `https://${url}`;

const formatDay = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—";

/** The reference fixes the table at six rows per page, padding short pages, so the panel
 *  height and footer position never shift between pages or filters. */
const PAGE_SIZE = 6;
/** Every row — real, filler and skeleton — is pinned to this so the panel is the same
 *  height on every page. */
const ROW_HEIGHT = 68;
const LEGACY_NAME = "Unnamed legacy record";
const LEGACY_FEEDBACK = "Legacy record — imported before AI screening";
const DELETE_HINT = "Removes the account and its files";
const LEGACY_LABEL = "Legacy · no submission";

/** Applicant · Registry · Submitted · Waiting/Status · AI screening · Action */
/** Status is sized for the widest pill, "Approved | Badge requested": the table layout is
 *  fixed and the pill clips rather than overflow, so a narrower column cuts it off. */
const COLUMN_WIDTHS = [undefined, 92, 118, 250, 160, 200];
/** Below this the table scrolls sideways in its own box instead of squeezing Applicant. */
const TABLE_MIN_WIDTH = 1080;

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
                <Skeleton variant="text" width={120} height={10} />
              </Box>
            </Box>
          </TableCell>
          <TableCell><Skeleton variant="text" width={48} /></TableCell>
          <TableCell><Skeleton variant="text" width={80} /></TableCell>
          <TableCell><Skeleton variant="rounded" width={72} height={22} /></TableCell>
          <TableCell><Skeleton variant="rounded" width={110} height={22} /></TableCell>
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
            <Skeleton variant="rounded" height={44} sx={{ mt: 1.5 }} />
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
        return api.get("/api/host/lawyer_cleanup/status").then((r2) => setStatus(r2.data));
      })
      .catch(() => {
        // Not authorized to see/use this control -- fail silent, same as `isSuperAdmin` staying false.
      });
  }, []);

  async function applyToggle(enabled: boolean) {
    setUpdating(true);
    setError(null);
    try {
      await api.post("/api/host/lawyer_cleanup/toggle", { enabled });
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

// The Host's and paralegals' lawyer review queue. It opens on the applications that need
// a decision, oldest first, and holds the badge requests, search, and the delete action.
function PendingLawyersList() {
  const [items, setItems] = useState<LawyerApplication[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ListCounts>(NO_COUNTS);
  const [reloadKey, setReloadKey] = useState(0);
  const latestRequestRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<ListTab>("needs_review");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [rawPage, setPage] = useState(0);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [actionsFor, setActionsFor] = useState<{ lawyer: LawyerApplication; anchor: HTMLElement } | null>(null);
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

  // The page resets in the same update as the search, so a new search is one request. Only a
  // changed search resets it: on first load the wait fired anyway and sent a page picked
  // within 300 ms back to page 1.
  useEffect(() => {
    const next = searchInput.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  const [lostKeyPending, setLostKeyPending] = useState(0);
  // The count is a hint on the button; the list itself reports its own errors.
  useEffect(() => {
    fetchLostKeyReports("pending")
      .then((rows) => setLostKeyPending(rows.length))
      .catch(() => {});
  }, []);

  // The server filters, searches, orders and pages; a tab, search or page change is one
  // request for six rows. Only the newest request may write state, so a slow answer for a
  // tab the user already left can't replace the one on screen.
  useEffect(() => {
    const requestId = ++latestRequestRef.current;
    const params: Record<string, string | number> = { status: tab, page: rawPage, limit: PAGE_SIZE };
    if (search) params.q = search;
    api
      .get<LawyerPage>("/api/host/lawyers", { params })
      .then((r) => {
        if (requestId !== latestRequestRef.current) return;
        setItems(r.data.items);
        setTotal(r.data.total);
        setCounts(r.data.counts);
        setError(null);
      })
      .catch((e) => {
        if (requestId === latestRequestRef.current) setError(extractApiError(e));
      })
      .finally(() => {
        if (requestId === latestRequestRef.current) setLoading(false);
      });
  }, [tab, rawPage, search, reloadKey]);

  const reload = () => setReloadKey((k) => k + 1);

  const pickTab = (next: ListTab) => {
    setTab(next);
    setPage(0);
    setFilterSheetOpen(false);
  };

  const clearSearch = () => {
    setSearchInput("");
    setSearch("");
    setPage(0);
  };

  async function handleApproveBadgeRequest(npub: string) {
    setBadgeRequestNpub(npub);
    setBadgeRequestError(null);
    try {
      await api.post(`/api/host/lawyers/${encodeURIComponent(npub)}/badge_request/approve`);
      reload();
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
      await api.post(`/api/host/lawyers/${encodeURIComponent(npub)}/badge_request/reject`, {
        feedback: rejectBadgeFeedback.trim(),
      });
      reload();
      setRejectBadgeNpub(null);
      setRejectBadgeFeedback("");
    } catch (e) {
      setBadgeRequestError(extractApiError(e) || "Failed to reject badge request");
    } finally {
      setBadgeRequestNpub(null);
    }
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(rawPage, pageCount - 1);
  // Deleting the last row of the last page leaves `rawPage` past the end; step back so the
  // effect asks for a page that exists instead of showing an empty table.
  useEffect(() => {
    if (rawPage > pageCount - 1) setPage(pageCount - 1);
  }, [rawPage, pageCount]);
  const rangeStart = items.length === 0 ? 0 : page * PAGE_SIZE + 1;
  const rangeEnd = page * PAGE_SIZE + items.length;

  async function handleDeleteConfirm() {
    if (!confirmNpub) return;
    const npub = confirmNpub;
    setConfirmNpub(null);
    setDeletingNpub(npub);
    setDeleteError(null);
    try {
      await api.delete(`/api/host/lawyers/${encodeURIComponent(npub)}/delete`);
      reload();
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

  const copyNpub = (npub: string) => {
    setActionsFor(null);
    if (!navigator.clipboard) {
      showAlert("Copying isn't available in this browser", "warning");
      return;
    }
    navigator.clipboard.writeText(npub).then(
      () => showAlert("npub copied", "success"),
      () => showAlert("Couldn't copy the npub", "danger"),
    );
  };

  const askDelete = (npub: string) => {
    setActionsFor(null);
    setConfirmNpub(npub);
  };

  const reviewHref = (npub: string) => `/host/lawyers/${encodeURIComponent(npub)}`;
  const displayName = (l: LawyerApplication) => l.full_name ?? LEGACY_NAME;
  const isLegacy = (l: LawyerApplication) => l.submission_id === null;
  // Mirrors `refuse_delete` on the server. Deleting an approved lawyer or one under review makes
  // the phone's next sign-in re-create them as a client, which reads as a rejection nobody gave.
  const mayDelete = (l: LawyerApplication) =>
    l.approval_status === "rejected" || (l.approval_status === "pending" && isLegacy(l));

  // The old one-line summary, now only in the name's tooltip: the columns carry the rest.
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

  const tabLabel = TABS.find((t) => t.key === tab)?.label ?? "";
  const badgeCount = counts.badge_requests;

  // Sized and shaped like the filter pills below it, so the header reads as one set of
  // controls; the browser's own clear "×" is hidden for a themed one.
  const searchField = (
    <TextField
      type="search"
      size="small"
      placeholder="Search name or npub"
      value={searchInput}
      onChange={(e) => setSearchInput(e.target.value)}
      sx={{
        width: { xs: "100%", md: 280 },
        "& .MuiInputBase-root": {
          height: { xs: 44, md: 34 },
          borderRadius: "40px",
          bgcolor: "background.paper",
          fontSize: "0.72rem",
          pl: 1.5,
          pr: 0.5,
        },
        "& .MuiOutlinedInput-notchedOutline": { borderColor: "divider" },
        "& .MuiInputBase-input::placeholder": { color: "text.secondary", opacity: 1 },
        "& .MuiInputBase-input::-webkit-search-cancel-button": { display: "none" },
      }}
      slotProps={{
        htmlInput: { "aria-label": "Search applications" },
        input: {
          startAdornment: (
            <InputAdornment position="start" sx={{ mr: 0.75 }}>
              <SearchIcon sx={{ fontSize: 16, color: "text.secondary" }} />
            </InputAdornment>
          ),
          endAdornment: searchInput ? (
            <InputAdornment position="end">
              <IconButton size="small" aria-label="Clear search text" onClick={clearSearch} sx={{ p: 0.5 }}>
                <CloseIcon sx={{ fontSize: 14 }} />
              </IconButton>
            </InputAdornment>
          ) : undefined,
        },
      }}
    />
  );

  const reviewButton = (l: LawyerApplication, fullWidth = false) => {
    const pending = l.approval_status === "pending";
    const filled = pending && !isLegacy(l);
    return (
      <Button
        size={fullWidth ? "medium" : "small"}
        fullWidth={fullWidth}
        variant={filled ? "contained" : "outlined"}
        onClick={() => navigate(reviewHref(l.npub))}
        sx={{
          textTransform: fullWidth ? "none" : "uppercase",
          fontSize: fullWidth ? "0.9rem" : "0.62rem",
          letterSpacing: fullWidth ? 0 : "0.08em",
          borderRadius: "8px", px: 1.5, minWidth: 0,
          minHeight: fullWidth ? 44 : undefined,
          ...(pending ? {} : { color: "text.secondary", borderColor: "divider" }),
        }}
      >
        {pending ? "Review" : "View"}
      </Button>
    );
  };

  const badgeButtons = (l: LawyerApplication, fullWidth = false) =>
    l.badge_request_status === "pending" && (
      <>
        <Button
          fullWidth={fullWidth}
          size="small"
          variant="contained"
          color="success"
          disabled={badgeRequestNpub === l.npub}
          onClick={() => handleApproveBadgeRequest(l.npub)}
          sx={{ textTransform: "uppercase", fontSize: "0.62rem", letterSpacing: "0.08em", borderRadius: "8px", px: 1.25, minWidth: 0, minHeight: fullWidth ? 44 : undefined }}
        >
          Approve Badge
        </Button>
        <Button
          fullWidth={fullWidth}
          size="small"
          variant="outlined"
          color="error"
          disabled={badgeRequestNpub === l.npub}
          onClick={() => setRejectBadgeNpub(l.npub)}
          sx={{ textTransform: "uppercase", fontSize: "0.62rem", letterSpacing: "0.08em", borderRadius: "8px", px: 1.25, minWidth: 0, minHeight: fullWidth ? 44 : undefined }}
        >
          Reject Badge
        </Button>
      </>
    );

  const moreButton = (l: LawyerApplication, size: number) => (
    <IconButton
      aria-label={`More actions for ${displayName(l)}`}
      aria-haspopup={isMobile ? "dialog" : "menu"}
      disabled={deletingNpub === l.npub}
      onClick={(e) => setActionsFor({ lawyer: l, anchor: e.currentTarget })}
      sx={{ width: size, height: size, border: "1px solid", borderColor: "divider", borderRadius: "8px" }}
    >
      <MoreHorizIcon fontSize="small" />
    </IconButton>
  );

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
      {isMobile
        ? <PhonePager page={page} pageCount={pageCount} onChange={setPage} />
        : <Pager page={page} pageCount={pageCount} onChange={setPage} ellipsis />}
    </Box>
  );

  const tableHead = (
    <TableHead>
      <TableRow sx={{ "& th": { bgcolor: "brand.thead", borderBottom: "none", py: 1.25 } }}>
        {["Applicant", "Registry", "Submitted", "Status", "AI screening", "Action"].map((label, i) => (
          <TableCell
            key={i}
            align={label === "Action" ? "right" : "left"}
            sx={{
              width: COLUMN_WIDTHS[i],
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

  const showEmpty = !loading && !error && items.length === 0;

  return (
    <Box>
      <HostPageHeader
        title="Lawyer applications"
        eyebrow="Verification queue"
        right={
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
            {searchField}
            <Button
              size="small"
              variant="outlined"
              onClick={() => navigate(LOST_KEYS_PATH)}
              sx={{ textTransform: "none", borderRadius: "40px", whiteSpace: "nowrap" }}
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

      {isMobile ? (
        <Button
          fullWidth
          variant="outlined"
          aria-haspopup="dialog"
          onClick={() => setFilterSheetOpen(true)}
          endIcon={<ExpandMoreIcon />}
          sx={{
            mb: 2, minHeight: 48, justifyContent: "space-between", textTransform: "none",
            color: "text.primary", borderColor: "divider", bgcolor: "background.paper",
          }}
        >
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1, minWidth: 0 }}>
            <Box component="span" sx={{ color: "text.secondary", fontSize: "0.85rem" }}>Show</Box>
            <Box component="span" sx={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tabLabel}</Box>
            <Chip label={counts[tab]} size="small" color="primary" />
          </Box>
        </Button>
      ) : (
        <ToggleButtonGroup
          value={tab}
          exclusive
          onChange={(_, v) => { if (v) pickTab(v); }}
          size="small"
          sx={{
            mb: 2,
            gap: 1,
            flexWrap: "wrap",
            "& .MuiToggleButtonGroup-grouped": { borderRadius: "40px !important", border: "1px solid !important", mx: 0 },
          }}
        >
          {TABS.map(({ key, label }) => {
            const isSelected = tab === key;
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

      {badgeCount > 0 && (
        <Alert
          severity="info"
          sx={{ mb: 2, alignItems: "center" }}
          action={
            <Button
              color="inherit"
              size="small"
              variant="outlined"
              onClick={() => { clearSearch(); pickTab("approved"); }}
              sx={{ textTransform: "none", fontWeight: 600, minHeight: isMobile ? 40 : undefined }}
            >
              Review badge requests
            </Button>
          }
        >
          {badgeCount === 1
            ? "1 approved lawyer is waiting for a badge decision."
            : `${badgeCount} approved lawyers are waiting for a badge decision.`}
        </Alert>
      )}

      {tab === "no_submission" && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          These accounts were imported before verification existed, so there's no submission to review.
        </Typography>
      )}

      {isMobile && loading && <MobileSkeletonCards />}

      {!isMobile && loading && (
        <TableContainer component={Paper} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <Table size="small" stickyHeader sx={{ tableLayout: "fixed", minWidth: TABLE_MIN_WIDTH }}>
            {tableHead}
            <TableBody><SkeletonRows /></TableBody>
          </Table>
        </TableContainer>
      )}

      {showEmpty && (
        <Box sx={{ textAlign: "center", py: 8 }}>
          <GavelIcon sx={{ fontSize: 56, mb: 1.5, color: "text.disabled" }} />
          <Typography variant="h6" color="text.secondary">
            {search
              ? `No applications match “${search}”`
              : tab === "needs_review"
                ? "All caught up"
                : `No ${tabLabel.toLowerCase()} applications`}
          </Typography>
          {search ? (
            <Button variant="outlined" onClick={clearSearch} sx={{ mt: 2, textTransform: "none", minHeight: 44 }}>
              Clear search
            </Button>
          ) : (
            tab === "needs_review" && (
              <Typography variant="body2" color="text.disabled" sx={{ mt: 0.5 }}>
                No application is waiting for a review.
              </Typography>
            )
          )}
        </Box>
      )}

      {isMobile && !loading && items.length > 0 && (
        <Box>
          {items.map((l) => (
            <Card key={l.user_id} sx={{ mb: 2, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
              <CardContent sx={{ pb: "12px !important" }}>
                <Box sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, mb: 1.5 }}>
                  <LawyerAvatar npub={l.npub} profilePicUrl={l.profile_pic_url} fullName={l.full_name} size={44} />
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                      <LawyerName npub={l.npub} fullName={l.full_name} fallback={LEGACY_NAME} />
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {isLegacy(l)
                        ? `${LEGACY_LABEL} · ${shortNpub(l.npub)}`
                        : [l.country, l.created_at ? `submitted ${formatDay(l.created_at)}` : null].filter(Boolean).join(" · ")}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      Last active: {lastActiveLabel(l.last_login_at, l.account_created_at)}
                    </Typography>
                    {/* Its own line, not a side column: beside the name the pill squeezes
                        it to a few characters a line on a phone. */}
                    <Box sx={{ mt: 0.75 }}>
                      <LawyerStatusPill lawyer={l} />
                    </Box>
                  </Box>
                </Box>

                {l.rejection_feedback && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontStyle: "italic", display: "block", mb: 1 }}>
                    {l.rejection_feedback}
                  </Typography>
                )}

                {l.badge_request_status === "pending" && (
                  <Box sx={{ display: "flex", gap: 1, mb: 1 }}>{badgeButtons(l, true)}</Box>
                )}

                <Box sx={{ display: "flex", gap: 1 }}>
                  {reviewButton(l, true)}
                  {moreButton(l, 44)}
                </Box>
              </CardContent>
            </Card>
          ))}
          <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
            {pageFooter}
          </Paper>
        </Box>
      )}

      {/* Desktop table — a fixed six rows per page, short pages padded with placeholder
          rows so the panel height and the footer never move between pages or filters. */}
      {!isMobile && !loading && items.length > 0 && (
        <Paper elevation={0} sx={{ border: "1px solid", borderColor: "divider", overflow: "hidden" }}>
          <TableContainer>
            <Table size="small" sx={{ tableLayout: "fixed", minWidth: TABLE_MIN_WIDTH }}>
              {tableHead}
              <TableBody>
                {items.map((l) => {
                  const legacy = isLegacy(l);
                  return (
                    <TableRow
                      key={l.user_id}
                      hover
                      sx={{ height: ROW_HEIGHT, bgcolor: !l.full_name ? "brand.surface2" : "transparent" }}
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
                              bgcolor: !l.full_name ? "action.disabledBackground" : "primary.light",
                              color: !l.full_name ? "text.disabled" : "primary.main",
                            }}
                          />
                          <Box sx={{ minWidth: 0 }}>
                            <Typography
                              // The full npub, dates, feedback and last-active ride in the
                              // tooltip; the columns show what a reviewer scans for.
                              title={`${metaSegments(l).join(" · ")} · last active ${lastActiveLabel(l.last_login_at, l.account_created_at)}`}
                              sx={{
                                fontFamily: '"Cormorant Garamond", Georgia, serif',
                                fontSize: "0.95rem", lineHeight: 1.25,
                                color: !l.full_name ? "text.secondary" : "text.primary",
                                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                              }}
                            >
                              <LawyerName npub={l.npub} fullName={l.full_name} fallback={LEGACY_NAME} />
                            </Typography>
                            <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, minWidth: 0, fontSize: "0.66rem", color: "text.secondary" }}>
                              <Box component="span" sx={{ fontFamily: '"DM Mono", ui-monospace, monospace', whiteSpace: "nowrap" }}>
                                {shortNpub(l.npub)}
                              </Box>
                              <IconButton size="small" aria-label="Copy npub" onClick={() => copyNpub(l.npub)} sx={{ p: 0.25 }}>
                                <ContentCopyIcon sx={{ fontSize: 13 }} />
                              </IconButton>
                              {legacy ? (
                                <Box
                                  component="span"
                                  sx={{
                                    px: 0.75, py: 0.1, border: "1px solid", borderColor: "divider", borderRadius: "4px",
                                    fontSize: "0.55rem", letterSpacing: "0.08em", textTransform: "uppercase", whiteSpace: "nowrap",
                                  }}
                                >
                                  {LEGACY_LABEL}
                                </Box>
                              ) : (
                                <Box component="span" sx={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                  · {l.country ?? "—"}
                                </Box>
                              )}
                            </Box>
                          </Box>
                        </Box>
                      </TableCell>

                      <TableCell sx={{ fontSize: "0.72rem" }}>
                        {l.lawyer_registry_website ? (
                          <a href={toExternalUrl(l.lawyer_registry_website)} target="_blank" rel="noreferrer">
                            Open <OpenInNewIcon sx={{ fontSize: 11, verticalAlign: "middle" }} />
                          </a>
                        ) : (
                          <Typography component="span" sx={{ fontSize: "0.72rem", color: "text.secondary" }}>No link</Typography>
                        )}
                      </TableCell>

                      <TableCell sx={{ fontSize: "0.72rem" }}>{formatDay(l.created_at)}</TableCell>

                      <TableCell>
                        <LawyerStatusPill lawyer={l} />
                      </TableCell>

                      <TableCell>
                        {l.classification_label ? (
                          (() => {
                            const tone = classificationColor(l.classification_label);
                            return (
                              <Chip
                                size="small"
                                label={
                                  <>
                                    {screeningWord(l.classification_label)}
                                    {l.classification_confidence != null && (
                                      <Box component="span" sx={{ ml: 0.75, fontWeight: 500, opacity: 0.8 }}>
                                        {Math.round(l.classification_confidence * 100)}%
                                      </Box>
                                    )}
                                  </>
                                }
                                sx={{
                                  height: 22,
                                  borderRadius: "6px",
                                  fontSize: "0.7rem",
                                  fontWeight: 600,
                                  bgcolor: tone === "default" ? "action.hover" : `${tone}.light`,
                                  color: tone === "default" ? "text.secondary" : `${tone}.main`,
                                }}
                              />
                            );
                          })()
                        ) : (
                          <Typography sx={{ color: "text.disabled" }}>—</Typography>
                        )}
                      </TableCell>

                      <TableCell align="right">
                        {/* Wraps because a pending badge request adds two more controls to this
                            cell, and the table's fixed layout gives it no extra width. */}
                        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 0.5, flexWrap: "wrap" }}>
                          {reviewButton(l)}
                          {badgeButtons(l)}
                          {moreButton(l, 30)}
                        </Box>
                      </TableCell>
                    </TableRow>
                  );
                })}

                {Array.from({ length: Math.max(0, PAGE_SIZE - items.length) }).map((_, i) => (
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
                    <TableCell />
                    <TableCell />
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>

          {pageFooter}
        </Paper>
      )}

      <Menu
        anchorEl={actionsFor?.anchor ?? null}
        open={!isMobile && actionsFor !== null}
        onClose={() => setActionsFor(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
      >
        {actionsFor && [
          // role="presentation" and disabled keep the header out of the menu's arrow-key
          // order; MenuList would otherwise try to focus it as the first item.
          <MenuItem
            key="header"
            disabled
            role="presentation"
            sx={{ "&.Mui-disabled": { opacity: 1 }, flexDirection: "column", alignItems: "flex-start", minWidth: 220, cursor: "default" }}
          >
            <Typography sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "0.95rem", lineHeight: 1.2 }}>
              {displayName(actionsFor.lawyer)}
            </Typography>
            <Typography sx={{ fontFamily: '"DM Mono", ui-monospace, monospace', fontSize: "0.62rem", color: "text.secondary" }}>
              {shortNpub(actionsFor.lawyer.npub)}
            </Typography>
          </MenuItem>,
          <Divider key="divider-top" />,
          <MenuItem key="copy" onClick={() => copyNpub(actionsFor.lawyer.npub)} sx={{ fontSize: "0.82rem", minHeight: 36 }}>
            <ContentCopyIcon sx={{ fontSize: 16, mr: 1.25 }} />
            Copy npub
          </MenuItem>,
          ...(mayDelete(actionsFor.lawyer) ? [
          <Divider key="divider-bottom" />,
          // The description is aria-describedby, not part of the name, so the item is still
          // announced and found as "Delete application…".
          <MenuItem
            key="delete"
            aria-describedby="lawyer-delete-hint"
            onClick={() => askDelete(actionsFor.lawyer.npub)}
            sx={{ color: "error.main", fontSize: "0.82rem", minHeight: 36 }}
          >
            <DeleteOutlineIcon sx={{ fontSize: 16, mr: 1.25 }} />
            <Box sx={{ display: "flex", flexDirection: "column" }}>
              <span>Delete application…</span>
              <Typography id="lawyer-delete-hint" component="span" aria-hidden sx={{ fontSize: "0.68rem", opacity: 0.85 }}>
                {DELETE_HINT}
              </Typography>
            </Box>
          </MenuItem>,
          ] : []),
        ]}
      </Menu>

      <Drawer
        anchor="bottom"
        open={isMobile && filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-labelledby": "lawyer-filter-title",
            sx: { borderRadius: "16px 16px 0 0", px: 2, pt: 1.5, pb: 3 },
          },
        }}
      >
        <Typography id="lawyer-filter-title" variant="h6" sx={{ mb: 1 }}>Show</Typography>
        {TABS.map(({ key, label }) => (
          <Button
            key={key}
            fullWidth
            aria-pressed={tab === key}
            onClick={() => pickTab(key)}
            startIcon={<CheckIcon sx={{ opacity: tab === key ? 1 : 0 }} />}
            sx={{
              minHeight: 52, justifyContent: "flex-start", textTransform: "none", fontSize: "0.95rem",
              color: "text.primary", fontWeight: tab === key ? 600 : 400,
              bgcolor: tab === key ? "action.selected" : "transparent",
            }}
          >
            <Box component="span" sx={{ flex: 1, textAlign: "left" }}>{label}</Box>
            <Box component="span" sx={{ color: "text.secondary", fontSize: "0.85rem" }}>{counts[key]}</Box>
          </Button>
        ))}
      </Drawer>

      <Drawer
        anchor="bottom"
        open={isMobile && actionsFor !== null}
        onClose={() => setActionsFor(null)}
        slotProps={{
          paper: {
            role: "dialog",
            "aria-labelledby": "lawyer-actions-title",
            sx: { borderRadius: "16px 16px 0 0", px: 2, pt: 1.5, pb: 3, display: "flex", flexDirection: "column", gap: 1 },
          },
        }}
      >
        {actionsFor && (
          <Box sx={{ px: 0.5, pb: 0.5 }}>
            <Typography
              id="lawyer-actions-title"
              sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.05rem", lineHeight: 1.2 }}
            >
              {displayName(actionsFor.lawyer)}
            </Typography>
            <Typography sx={{ fontFamily: '"DM Mono", ui-monospace, monospace', fontSize: "0.7rem", color: "text.secondary" }}>
              {shortNpub(actionsFor.lawyer.npub)}
            </Typography>
          </Box>
        )}
        {actionsFor && (
          <>
            <Button
              fullWidth
              onClick={() => copyNpub(actionsFor.lawyer.npub)}
              startIcon={<ContentCopyIcon />}
              sx={{ minHeight: 52, justifyContent: "flex-start", textTransform: "none", fontSize: "0.9rem", color: "text.primary" }}
            >
              Copy npub
            </Button>
            {mayDelete(actionsFor.lawyer) && (
            <>
            <Divider />
            <Button
              fullWidth
              color="error"
              aria-describedby="lawyer-delete-hint-sheet"
              onClick={() => askDelete(actionsFor.lawyer.npub)}
              startIcon={<DeleteOutlineIcon />}
              sx={{ minHeight: 52, justifyContent: "flex-start", textTransform: "none", fontSize: "0.9rem", textAlign: "left" }}
            >
              <Box sx={{ display: "flex", flexDirection: "column" }}>
                <span>Delete application…</span>
                <Typography id="lawyer-delete-hint-sheet" component="span" aria-hidden sx={{ fontSize: "0.68rem", opacity: 0.85 }}>
                  {DELETE_HINT}
                </Typography>
              </Box>
            </Button>
            </>
            )}
          </>
        )}
        <Button fullWidth onClick={() => setActionsFor(null)} sx={{ minHeight: 52, textTransform: "none", fontSize: "0.9rem", color: "text.secondary" }}>
          Cancel
        </Button>
      </Drawer>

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
