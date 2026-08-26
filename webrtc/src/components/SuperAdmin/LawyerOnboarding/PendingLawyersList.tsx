import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Chip, Button, Alert,
  ToggleButtonGroup, ToggleButton, Tooltip, IconButton, Avatar,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
  Skeleton, Card, CardContent, useTheme, useMediaQuery,
  Switch, FormControlLabel, CircularProgress,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DeleteIcon from "@mui/icons-material/Delete";
import GavelIcon from "@mui/icons-material/Gavel";
import api, { extractApiError } from "../../Utils/apiClient";
import { lastActiveLabel } from "./lastActive";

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

function classificationColor(label: string | null): "success" | "error" | "warning" | "default" {
  if (!label) return "default";
  const l = label.toLowerCase();
  if (l.includes("approve") || l.includes("compliant")) return "success";
  if (l.includes("reject") || l.includes("non")) return "error";
  return "warning";
}

const toExternalUrl = (url: string) =>
  /^https?:\/\//i.test(url) ? url : `https://${url}`;

const FILTER_CONFIG = [
  { key: "all"      as StatusFilter, label: "All",      paletteKey: "primary"  },
  { key: "pending"  as StatusFilter, label: "Pending",  paletteKey: "warning"  },
  { key: "approved" as StatusFilter, label: "Approved", paletteKey: "success"  },
  { key: "rejected" as StatusFilter, label: "Rejected", paletteKey: "error"    },
] as const;

function SkeletonRows() {
  return (
    <>
      {Array.from({ length: 5 }).map((_, i) => (
        <TableRow key={i}>
          <TableCell sx={{ py: 0.75 }}><Skeleton variant="circular" width={36} height={36} /></TableCell>
          <TableCell><Skeleton variant="text" width="80%" /></TableCell>
          <TableCell><Skeleton variant="text" width="60%" /></TableCell>
          <TableCell><Skeleton variant="text" width="50%" /></TableCell>
          <TableCell><Skeleton variant="text" width="40%" /></TableCell>
          <TableCell><Skeleton variant="text" width="70%" /></TableCell>
          <TableCell><Skeleton variant="text" width="40%" /></TableCell>
          <TableCell><Skeleton variant="text" width="55%" /></TableCell>
          <TableCell><Skeleton variant="text" width="55%" /></TableCell>
          <TableCell><Skeleton variant="text" width="50%" /></TableCell>
          <TableCell><Skeleton variant="text" width="50%" /></TableCell>
          <TableCell><Skeleton variant="text" width="60%" /></TableCell>
          <TableCell><Skeleton variant="text" width={48} /></TableCell>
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
        if (r.data?.role !== "super_admin") return;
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
  const [confirmNpub, setConfirmNpub] = useState<string | null>(null);
  const [deletingNpub, setDeletingNpub] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  useEffect(() => {
    api
      .get("/api/superadmin/lawyers")
      .then((r) => setLawyers(r.data))
      .catch((e) => setError(e.response?.data?.error || "Failed to load lawyer applications"))
      .finally(() => setLoading(false));
  }, []);

  const counts = {
    all:      lawyers.length,
    pending:  lawyers.filter((l) => l.approval_status === "pending").length,
    approved: lawyers.filter((l) => l.approval_status === "approved").length,
    rejected: lawyers.filter((l) => l.approval_status === "rejected").length,
  };

  const visible = filter === "all" ? lawyers : lawyers.filter((l) => l.approval_status === filter);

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

  const tableHead = (
    <TableHead>
      <TableRow sx={{ bgcolor: "grey.100" }}>
        <TableCell sx={{ width: 48 }} />
        <TableCell><strong>Name</strong></TableCell>
        <TableCell><strong>npub</strong></TableCell>
        <TableCell><strong>Country</strong></TableCell>
        <TableCell><strong>Registry</strong></TableCell>
        <TableCell><strong>AI Label</strong></TableCell>
        <TableCell><strong>Confidence</strong></TableCell>
        <TableCell><strong>Status</strong></TableCell>
        <TableCell><strong>Submitted</strong></TableCell>
        <TableCell><strong>Reviewed</strong></TableCell>
        <TableCell><strong>Last Active</strong></TableCell>
        <TableCell><strong>Feedback</strong></TableCell>
        <TableCell />
      </TableRow>
    </TableHead>
  );

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: "bold", mb: 3 }}>
        Lawyer Applications
      </Typography>

      <LawyerCleanupToggle />

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}
      {deleteError && (
        <Alert severity="error" sx={{ mb: 3 }} onClose={() => setDeleteError(null)}>
          {deleteError}
        </Alert>
      )}

      <ToggleButtonGroup
        value={filter}
        exclusive
        onChange={(_, v) => v && setFilter(v)}
        size="small"
        sx={{
          mb: 2,
          gap: 1,
          flexWrap: "wrap",
          "& .MuiToggleButtonGroup-grouped": { borderRadius: "20px !important", border: "1px solid !important", mx: 0 },
        }}
      >
        {FILTER_CONFIG.map(({ key, label, paletteKey }) => (
          <ToggleButton
            key={key}
            value={key}
            sx={(theme) => {
              const color = theme.palette[paletteKey].dark ?? theme.palette[paletteKey].main;
              const isSelected = filter === key;
              return {
                textTransform: "capitalize",
                px: 2,
                fontWeight: 600,
                fontSize: "0.8rem",
                borderColor: `${color} !important`,
                color: isSelected ? "#fff" : color,
                bgcolor: isSelected ? `${color} !important` : "transparent",
                "&:hover": { bgcolor: isSelected ? color : alpha(color, 0.08) },
              };
            }}
          >
            {label}&nbsp;
            <Box component="span" sx={{ fontSize: "0.72rem", fontWeight: 400, opacity: 0.85 }}>
              ({counts[key]})
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      {/* Mobile skeleton */}
      {isMobile && loading && <MobileSkeletonCards />}

      {/* Desktop skeleton */}
      {!isMobile && loading && (
        <TableContainer component={Paper} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <Table size="small" stickyHeader>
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
                  <Avatar src={l.profile_pic_url ?? undefined} sx={{ width: 44, height: 44 }}>
                    {l.full_name?.[0] ?? "?"}
                  </Avatar>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600, lineHeight: 1.3 }}>
                      {l.full_name ?? "Unknown"}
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
                </Box>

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

      {/* Desktop table */}
      {!isMobile && !loading && visible.length > 0 && (
        <TableContainer component={Paper} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <Table size="small" stickyHeader>
            {tableHead}
            <TableBody>
              {visible.map((l) => (
                <TableRow key={l.user_id} hover>
                  <TableCell sx={{ py: 0.75 }}>
                    <Avatar src={l.profile_pic_url ?? undefined} sx={{ width: 36, height: 36 }}>
                      {l.full_name?.[0] ?? "?"}
                    </Avatar>
                  </TableCell>
                  <TableCell>{l.full_name ?? "—"}</TableCell>
                  <TableCell>
                    <Tooltip title={l.npub} placement="top" arrow>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                        <Typography sx={{ fontFamily: "monospace", fontSize: "0.72rem", maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {l.npub}
                        </Typography>
                        <IconButton
                          size="small"
                          onClick={() => navigator.clipboard.writeText(l.npub)}
                          sx={{ p: 0.25, flexShrink: 0 }}
                        >
                          <ContentCopyIcon sx={{ fontSize: 12, color: "text.disabled" }} />
                        </IconButton>
                      </Box>
                    </Tooltip>
                  </TableCell>
                  <TableCell>{l.country ?? "—"}</TableCell>
                  <TableCell>
                    {l.lawyer_registry_website ? (
                      <a href={toExternalUrl(l.lawyer_registry_website)} target="_blank" rel="noreferrer" style={{ fontSize: "0.8rem" }}>
                        <OpenInNewIcon sx={{ fontSize: 14, verticalAlign: "middle", mr: 0.5 }} />
                        Link
                      </a>
                    ) : "—"}
                  </TableCell>
                  <TableCell>
                    {l.classification_label ? (
                      <Chip label={l.classification_label} size="small" color={classificationColor(l.classification_label)} />
                    ) : "—"}
                  </TableCell>
                  <TableCell>
                    {l.classification_confidence != null
                      ? `${(l.classification_confidence * 100).toFixed(1)}%`
                      : "—"}
                  </TableCell>
                  <TableCell>{statusChip(l.approval_status)}</TableCell>
                  <TableCell sx={{ fontSize: "0.8rem", whiteSpace: "nowrap" }}>
                    {l.created_at ? new Date(l.created_at).toLocaleDateString() : "—"}
                  </TableCell>
                  <TableCell sx={{ fontSize: "0.8rem", whiteSpace: "nowrap" }}>
                    {l.reviewed_at ? new Date(l.reviewed_at).toLocaleDateString() : "—"}
                  </TableCell>
                  <TableCell sx={{ fontSize: "0.8rem", whiteSpace: "nowrap" }}>
                    {lastActiveLabel(l.last_login_at, l.account_created_at)}
                  </TableCell>
                  <TableCell sx={{ maxWidth: 180 }}>
                    {l.rejection_feedback ? (
                      <Tooltip title={l.rejection_feedback} placement="top" arrow>
                        <Typography
                          variant="body2"
                          sx={{
                            fontSize: "0.75rem",
                            color: "text.secondary",
                            fontStyle: "italic",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            maxWidth: 180,
                            cursor: "default",
                          }}
                        >
                          {l.rejection_feedback}
                        </Typography>
                      </Tooltip>
                    ) : l.submission_id === null ? (
                      <Tooltip title="Registered before the affidavit screening feature existed. No submission on file." placement="top" arrow>
                        <Chip label="Legacy" size="small" variant="outlined" sx={{ color: "text.disabled", borderColor: "text.disabled", fontSize: "0.7rem" }} />
                      </Tooltip>
                    ) : "—"}
                  </TableCell>
                  <TableCell>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                      <Button
                        size="small"
                        variant={l.approval_status === "pending" ? "outlined" : "text"}
                        onClick={() => navigate(`/superadmin/lawyers/${encodeURIComponent(l.npub)}`)}
                      >
                        {l.approval_status === "pending" ? "Review" : "View"}
                      </Button>
                      <Tooltip title="Delete application" placement="top" arrow>
                        <span>
                          <IconButton
                            size="small"
                            color="error"
                            disabled={deletingNpub === l.npub}
                            onClick={() => setConfirmNpub(l.npub)}
                            sx={{ p: 0.5 }}
                          >
                            <DeleteIcon sx={{ fontSize: 16 }} />
                          </IconButton>
                        </span>
                      </Tooltip>
                    </Box>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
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
    </Box>
  );
}

export default PendingLawyersList;
