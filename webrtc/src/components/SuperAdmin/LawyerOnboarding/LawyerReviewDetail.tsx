// Lets a Host review one lawyer application: the ID card and photos, the checks run so far,
// and the approve or reject buttons, which stay in view beside the list or at the screen bottom.
// This runs when the user opens an application from the onboarding queue, and reports
// a missing photo, a check that never ran, or a decision that would not save.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Box, Typography, Button, Stack, Chip, LinearProgress,
  Card, CardContent, Divider, TextField, Alert,
  Grid, Dialog, DialogContent, DialogTitle, DialogActions, IconButton, Slider, Skeleton, List,
  MenuItem, useMediaQuery, Checkbox, FormControl, FormControlLabel, FormGroup, FormLabel,
} from "@mui/material";
import { useTheme } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import CancelIcon from "@mui/icons-material/Cancel";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import BadgeIcon from "@mui/icons-material/Badge";
import CameraAltIcon from "@mui/icons-material/CameraAlt";
import PersonIcon from "@mui/icons-material/Person";
import DescriptionIcon from "@mui/icons-material/Description";
import CloseIcon from "@mui/icons-material/Close";
import ZoomInIcon from "@mui/icons-material/ZoomIn";
import ZoomOutIcon from "@mui/icons-material/ZoomOut";
import api, { extractApiError, extractApiErrorCode } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { copyTextToClipboard } from "../../Utils/clipboard";
import { lastActiveLabel } from "./lastActive";
import { HostPageHeader } from "../hostChrome";
import { MAX_AFFIDAVIT_ATTEMPTS } from "../../Screening/affidavitApi";

// What a rejected lawyer may be asked to change; the phone app resumes at the first one.
const REJECT_PARTS = [
  { key: "affidavit", label: "Affidavit" },
  { key: "id_card", label: "ID card" },
  { key: "details", label: "Details (name, country, address)" },
] as const;
import { EvidenceViewer } from "./EvidenceViewer";
import { ReviewChecklistPanel } from "./ReviewChecklistPanel";
import { buildReviewChecks, summarise, FACE_MATCH_THRESHOLD } from "./reviewChecklist";

interface SubmissionHistoryItem {
  id: number;
  status: string;
  reviewer_notes: string | null;
  created_at: string;
  id_card_url: string | null;
  affidavit_url: string | null;
  selfie_url: string | null;
  face_match_distance: number | null;
  verified_registry_url: string | null;
}

interface LawyerDetail {
  user_id: number;
  npub: string;
  approval_status: string;
  rejection_feedback: string | null;
  reviewed_at: string | null;
  verification_status?: string | null;
  revoked_reason?: string | null;
  revoked_note?: string | null;
  revoked_at?: string | null;
  /** Newest lost-key report for this account, when one exists. */
  lost_key_report_id?: number | null;
  lost_key_report_status?: string | null;
  last_renewed_at?: string | null;
  verification_expires_at?: string | null;
  /** Approved: files went to the lawyer as the watermarked copy; only the hash is kept. */
  evidence_released?: boolean;
  approved_hash?: string | null;
  /** When the lawyer's VD app first downloaded the watermarked copy; null until it has. */
  watermark_fetched_at?: string | null;
  watermark_fetch_count?: number;
  full_name: string | null;
  country: string | null;
  lawyer_registry_website: string | null;
  created_at: string | null;
  account_created_at: string | null;
  last_login_at: string | null;
  submission_id: number | null;
  submission_status: string | null;
  profile_pic_url: string | null;
  id_card_url: string | null;
  affidavit_url: string | null;
  selfie_url: string | null;
  /** The three URLs point at the decrypting endpoint, not presigned links. */
  evidence_encrypted?: boolean;
  face_match_distance: number | null;
  verified_registry_url: string | null;
  generic_verification_state?: string | null;
  generic_verification_matched?: boolean | null;
  generic_verification_confidence?: number | null;
  generic_verification_source_url?: string | null;
  generic_verification_checked_at?: string | null;
  /** The approved stamped copy this submission's files match (hash, or a verified stamp QR). */
  watermark_match?: WatermarkMatch | null;
  submissions: SubmissionHistoryItem[];
}

interface WatermarkMatch {
  /** Null when another instance issued the stamp. */
  npub: string | null;
  approval_status: string | null;
  verification_status: string | null;
  same_account: boolean;
  issuer?: string | null;
  issuer_this_instance: boolean;
}

interface UpcomingBooking {
  slot_id: number;
  client_id: number;
  start_time: string;
  end_time: string;
  status: string;
}

interface IbpCheckResult {
  valid: boolean;
  name: string | null;
  roll_number: string | null;
  photo_base64: string | null;
  registry_url: string | null;
  linking_enabled: boolean;
  existing_account: null | { npub: string; approval_status: string; verification_status: string };
}

/** Revoke categories the server accepts, with the label the Host sees. */
const REVOKE_CATEGORIES: { value: string; label: string }[] = [
  { value: "licence_suspended", label: "Licence suspended" },
  { value: "licence_revoked", label: "Licence revoked" },
  { value: "disbarred", label: "Disbarred" },
  { value: "forged_documents", label: "Forged documents" },
  { value: "identity_unconfirmed", label: "Identity not confirmed" },
  { value: "misconduct", label: "Misconduct" },
  { value: "requested_by_lawyer", label: "Requested by the lawyer" },
  { value: "lost_device", label: "Lost or stolen key" },
  { value: "other", label: "Other" },
];

/** The reason line of the red revoked state. */
function revokedReasonText(l: { revoked_reason?: string | null; revoked_note?: string | null }) {
  if (l.revoked_reason === "inactive") return "inactive for too long";
  if (l.revoked_reason === "lost_device") return l.revoked_note || "Lost or stolen key";
  return l.revoked_note || "no reason recorded";
}

const KEY_COMPROMISED_MESSAGE =
  "This key was reported lost and can't be verified again. Ask the lawyer to verify with a new key, then link this account.";

const REOPEN_ERRORS: Record<string, string> = {
  EVIDENCE_DESTROYED: "The evidence for this submission has been deleted, so it can no longer be reopened.",
  NOT_REOPENABLE: "This submission can't be reopened (it is not rejected, or the appeal window has passed).",
  KEY_COMPROMISED: KEY_COMPROMISED_MESSAGE,
};

const IBP_ERRORS: Record<string, string> = {
  EVIDENCE_DESTROYED: "The evidence for this submission has been deleted, so the IBP check can't run.",
};

const LINK_ERRORS: Record<string, string> = {
  NOT_LINKABLE: "The existing account can't be linked right now.",
  ROLL_NUMBER_MISMATCH: "The roll numbers of the two accounts don't match.",
  NEW_ACCOUNT_NOT_EMPTY: "This new account already has data, so it can't be replaced.",
  ROLL_LINKING_DISABLED: "Roll-number linking is turned off on this server.",
  KEY_COMPROMISED: "That new account's key was reported lost, so it can't be linked.",
};

const toExternalUrl = (url: string) =>
  /^https?:\/\//i.test(url) ? url : `https://${url}`;

function statusChip(status: string) {
  const map: Record<string, { label: string; color: "warning" | "success" | "error" | "default" }> = {
    pending:  { label: "Pending",  color: "warning" },
    approved: { label: "Approved", color: "success" },
    rejected: { label: "Rejected", color: "error" },
  };
  const cfg = map[status] ?? { label: status, color: "default" };
  return <Chip label={cfg.label} size="small" color={cfg.color} />;
}

/** Face-match result chip: null distance means the comparison never ran (older submissions,
 * or the lawyer never reached that step yet) rather than a comparison that failed. */
function FaceMatchChip({ distance }: { distance: number | null }) {
  if (distance == null) {
    return <Chip label="Not yet compared" size="small" variant="outlined" />;
  }
  const passed = distance < FACE_MATCH_THRESHOLD;
  return (
    <Chip
      label={`${passed ? "Match" : "No match"} (distance ${distance.toFixed(3)})`}
      size="small"
      color={passed ? "success" : "error"}
    />
  );
}

function ImageCard({
  label,
  src,
  icon,
  onImageClick,
  compact = false,
  aspectRatio = "4/3",
}: {
  label: string;
  src: string | null | undefined;
  icon: React.ReactNode;
  onImageClick: (src: string) => void;
  /** Fills the height its parent gives it instead of holding an aspect ratio, so a missing photo
   * takes a small dashed box rather than a block as tall as a real one. */
  compact?: boolean;
  aspectRatio?: string;
}) {
  const frame = compact
    ? { flex: 1, minHeight: 88, width: "100%" }
    : { width: "100%", aspectRatio };
  return (
    <Card variant="outlined" sx={{ height: "100%" }}>
      <CardContent
        sx={{
          p: 1.5, "&:last-child": { pb: 1.5 },
          ...(compact && { height: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column" }),
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1, fontWeight: 600, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {label}
        </Typography>
        {src ? (
          <Box
            component="img"
            src={src}
            alt={label}
            onClick={() => onImageClick(src)}
            sx={{
              ...frame,
              objectFit: "cover",
              borderRadius: 1,
              cursor: "zoom-in",
              display: "block",
              "&:hover": { opacity: 0.88 },
            }}
          />
        ) : (
          <Box
            sx={{
              ...frame,
              // grey.* is a fixed light ramp that does not flip with the theme, so this
              // read as a near-white block in dark mode.
              bgcolor: "brand.surface2",
              borderRadius: 1,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              color: "text.disabled",
              gap: 0.5,
              ...(compact && { border: "1.5px dashed", borderColor: "divider", boxSizing: "border-box" }),
            }}
          >
            {icon}
            <Typography variant="caption">Not provided</Typography>
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

function DetailSkeleton() {
  return (
    <Box sx={{ maxWidth: 1180, mx: "auto", px: { xs: 2, sm: 3, md: 0 }, py: { xs: 2, sm: 3, md: 4 } }}>
      <Skeleton variant="text" width={120} sx={{ mb: 3 }} />
      <Skeleton variant="text" width={280} height={36} sx={{ mb: 3 }} />
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) 320px" }, columnGap: 3.5, rowGap: 2, alignItems: "start" }}>
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1.6fr 1fr" }, gap: 2 }}>
            {[0, 1].map((i) => (
              <Card key={i} variant="outlined">
                <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                  <Skeleton variant="text" width="60%" sx={{ mb: 1 }} />
                  <Skeleton variant="rectangular" sx={{ width: "100%", aspectRatio: i === 0 ? "16/10" : "4/3", borderRadius: 1 }} />
                </CardContent>
              </Card>
            ))}
          </Box>
          <Card variant="outlined">
            <CardContent>
              <Stack spacing={1.5}>
                <Skeleton variant="text" width="90%" />
                <Skeleton variant="text" width="60%" />
                <Skeleton variant="text" width="40%" />
              </Stack>
            </CardContent>
          </Card>
        </Box>
        <Card variant="outlined">
          <CardContent>
            <Skeleton variant="text" width="50%" sx={{ mb: 1.5 }} />
            <Skeleton variant="rectangular" height={8} sx={{ borderRadius: 4 }} />
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
}

function LawyerReviewDetail() {
  const { npub } = useParams<{ npub: string }>();
  const navigate = useNavigate();
  const theme = useTheme();
  // `md` is where the dashboard shell swaps its sidebar for a drawer. `noSsr` reads the real
  // width on the first render, so a phone never flashes the desktop layout.
  const isMobile = useMediaQuery(theme.breakpoints.down("md"), { noSsr: true });

  const [lawyer, setLawyer] = useState<LawyerDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [evidenceMissing, setEvidenceMissing] = useState(false);

  const [lightbox, setLightbox] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef({ active: false, startX: 0, startY: 0 });
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [rejectParts, setRejectParts] = useState<string[]>([]);
  const [acting, setActing] = useState(false);
  // Bumped after a revoke/reopen so the page re-reads without flashing the skeleton.
  const [reloadKey, setReloadKey] = useState(0);

  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState("");
  const [revokeCategory, setRevokeCategory] = useState("");
  const [revoking, setRevoking] = useState(false);
  const [heldBookings, setHeldBookings] = useState<UpcomingBooking[] | null>(null);
  const [reopening, setReopening] = useState(false);
  const [ibpChecking, setIbpChecking] = useState(false);
  const [ibpResult, setIbpResult] = useState<IbpCheckResult | null>(null);
  const [ibpError, setIbpError] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linking, setLinking] = useState(false);

  useEffect(() => {
    if (zoomLevel === 1) setOffset({ x: 0, y: 0 });
  }, [zoomLevel]);

  const closeLightbox = () => {
    setLightbox(null);
    setZoomLevel(1);
    setOffset({ x: 0, y: 0 });
    setIsDragging(false);
    dragRef.current.active = false;
  };

  const handleDragStart = (clientX: number, clientY: number) => {
    if (zoomLevel <= 1) return;
    dragRef.current = { active: true, startX: clientX - offset.x, startY: clientY - offset.y };
    setIsDragging(true);
  };

  const handleDragMove = (clientX: number, clientY: number) => {
    if (!dragRef.current.active) return;
    setOffset({ x: clientX - dragRef.current.startX, y: clientY - dragRef.current.startY });
  };

  const handleDragEnd = () => {
    dragRef.current.active = false;
    setIsDragging(false);
  };

  useEffect(() => {
    if (!npub) return;
    // Encrypted evidence is decrypted by an authed endpoint, which <img src> can't call, so it
    // is fetched here and shown through object URLs that are revoked on leave.
    const objectUrls: string[] = [];
    let cancelled = false;
    const toObjectUrl = async (url: string | null) => {
      if (!url) return null;
      const blob = (await api.get<Blob>(url, { responseType: "blob" })).data;
      const objectUrl = URL.createObjectURL(blob);
      objectUrls.push(objectUrl);
      return objectUrl;
    };
    api
      .get<LawyerDetail>(`/api/host/lawyers/${encodeURIComponent(npub)}`)
      .then(async ({ data }) => {
        if (data.evidence_encrypted) {
          // Settled, not all-or-nothing: one destroyed or missing file must not blank the page.
          const results = await Promise.allSettled(
            [data.id_card_url, data.affidavit_url, data.selfie_url].map(toObjectUrl),
          );
          [data.id_card_url, data.affidavit_url, data.selfie_url] = results.map((r) =>
            r.status === "fulfilled" ? r.value : null,
          );
          if (!cancelled) setEvidenceMissing(results.some((r) => r.status === "rejected"));
        }
        if (cancelled) objectUrls.forEach(URL.revokeObjectURL);
        else setLawyer(data);
      })
      .catch((e) => { if (!cancelled) setFetchError(extractApiError(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => {
      cancelled = true;
      objectUrls.forEach(URL.revokeObjectURL);
    };
  }, [npub, reloadKey]);

  const handleApprove = async () => {
    if (!npub || !lawyer) return;
    setActing(true);
    try {
      await api.post(`/api/host/lawyers/${encodeURIComponent(npub)}/approve`, {
        submission_id: lawyer.submission_id,
      });
      showAlert(`${lawyer.full_name ?? npub} approved successfully.`, "success");
      navigate("/host/lawyers");
    } catch (e: unknown) {
      showAlert(
        extractApiErrorCode(e) === "KEY_COMPROMISED" ? KEY_COMPROMISED_MESSAGE : extractApiError(e),
        "danger",
      );
    } finally {
      setActing(false);
    }
  };

  const handleReject = async () => {
    if (!npub || !lawyer) return;
    if (!rejectFeedback.trim()) {
      showAlert("Please provide a rejection reason.", "warning");
      return;
    }
    setActing(true);
    try {
      await api.post(`/api/host/lawyers/${encodeURIComponent(npub)}/reject`, {
        feedback: rejectFeedback.trim(),
        submission_id: lawyer.submission_id,
        parts: lastAttempt ? [] : rejectParts,
      });
      showAlert(`${lawyer.full_name ?? npub} rejected.`, "warning");
      setRejectOpen(false);
      navigate("/host/lawyers");
    } catch (e: unknown) {
      showAlert(extractApiError(e), "danger");
    } finally {
      setActing(false);
    }
  };

  const handleCopyNpub = async () => {
    if (!lawyer) return;
    const copied = await copyTextToClipboard(lawyer.npub);
    showAlert(copied ? "npub copied." : "Couldn't copy the npub. Select it and copy by hand.", copied ? "success" : "warning");
  };

  const handleRevoke = async () => {
    if (!npub || !revokeCategory) return;
    setRevoking(true);
    try {
      const { data } = await api.post<{ status: string; upcoming_bookings: UpcomingBooking[] }>(
        `/api/host/lawyers/${encodeURIComponent(npub)}/revoke`,
        {
          category: revokeCategory,
          ...(revokeReason.trim() ? { reason: revokeReason.trim() } : {}),
        },
      );
      setHeldBookings(data.upcoming_bookings ?? []);
      setReloadKey((k) => k + 1);
    } catch (e: unknown) {
      showAlert(
        extractApiErrorCode(e) === "NOT_VERIFIED" ? "This lawyer is not currently verified." : extractApiError(e),
        "danger",
      );
    } finally {
      setRevoking(false);
    }
  };

  const closeRevoke = () => {
    if (revoking) return;
    setRevokeOpen(false);
    setRevokeReason("");
    setRevokeCategory("");
    setHeldBookings(null);
  };

  const handleReopen = async (submissionId: number) => {
    if (!npub) return;
    setReopening(true);
    try {
      await api.post(
        `/api/host/lawyers/${encodeURIComponent(npub)}/submissions/${submissionId}/reopen`,
      );
      showAlert("Submission reopened for appeal.", "success");
      setReloadKey((k) => k + 1);
    } catch (e: unknown) {
      showAlert(REOPEN_ERRORS[extractApiErrorCode(e) ?? ""] ?? extractApiError(e), "danger");
    } finally {
      setReopening(false);
    }
  };

  const handleIbpCheck = async (submissionId: number) => {
    if (!npub) return;
    setIbpChecking(true);
    setIbpError(null);
    try {
      const { data } = await api.post<IbpCheckResult>(
        `/api/host/lawyers/${encodeURIComponent(npub)}/submissions/${submissionId}/ibp_check`,
      );
      setIbpResult(data);
    } catch (e: unknown) {
      setIbpError(IBP_ERRORS[extractApiErrorCode(e) ?? ""] ?? extractApiError(e));
    } finally {
      setIbpChecking(false);
    }
  };

  // The account to link: the IBP roll-number match, else the owner of a matching stamped copy
  // issued by this instance under another key.
  const wm = lawyer?.watermark_match;
  const watermarkLinkNpub =
    wm && wm.issuer_this_instance && !wm.same_account ? wm.npub : null;
  const linkTargetNpub = ibpResult?.existing_account?.npub ?? watermarkLinkNpub;

  const handleLink = async () => {
    const existing = linkTargetNpub ? { npub: linkTargetNpub } : null;
    if (!npub || !lawyer || !existing || lawyer.submission_id == null) return;
    setLinking(true);
    try {
      const { data } = await api.post<{ status: string; npub: string }>(
        `/api/host/lawyers/${encodeURIComponent(existing.npub)}/link`,
        { new_npub: npub, submission_id: lawyer.submission_id },
      );
      setLinkOpen(false);
      setIbpResult(null);
      showAlert("Accounts linked.", "success");
      navigate(`/host/lawyers/${encodeURIComponent(data.npub)}`);
    } catch (e: unknown) {
      showAlert(LINK_ERRORS[extractApiErrorCode(e) ?? ""] ?? extractApiError(e), "danger");
    } finally {
      setLinking(false);
    }
  };

  if (loading) return <DetailSkeleton />;

  if (fetchError || !lawyer) {
    return (
      <Box sx={{ p: 4 }}>
        <Alert severity="error">{fetchError ?? "Lawyer not found"}</Alert>
        <Button startIcon={<ArrowBackIcon />} sx={{ mt: 2 }} onClick={() => navigate("/host/lawyers")}>
          Back to list
        </Button>
      </Box>
    );
  }

  const isPending = lawyer.approval_status === "pending";
  // Counted as the server's cap counts them: submissions since the last approval.
  const sinceApproval = lawyer.submissions.findIndex((s) => s.status === "approved");
  const attempt = sinceApproval === -1 ? lawyer.submissions.length : sinceApproval;
  const lastAttempt = attempt >= MAX_AFFIDAVIT_ATTEMPTS;
  const timesLeft = MAX_AFFIDAVIT_ATTEMPTS - attempt;
  const toggleRejectPart = (key: string) =>
    setRejectParts((ps) => (ps.includes(key) ? ps.filter((p) => p !== key) : [...ps, key]));

  const isApproved = lawyer.approval_status === "approved";
  const isCompromised = lawyer.verification_status === "compromised";
  const isRevoked = lawyer.verification_status === "revoked";
  const expiresAt = lawyer.verification_expires_at ? new Date(lawyer.verification_expires_at) : null;
  // Lapsed is not revoked: the next lawyer login renews it.
  const isLapsed = isApproved && !!expiresAt && expiresAt.getTime() < Date.now();
  // The detail payload's top-level submission fields describe the latest submission.
  const canReopen =
    lawyer.submission_status === "rejected" &&
    lawyer.submission_id != null &&
    !evidenceMissing &&
    !!(lawyer.id_card_url || lawyer.selfie_url || lawyer.affidavit_url);

  const warnText = (t: Theme) => (t.palette.mode === "dark" ? t.palette.warning.main : t.palette.warning.dark);
  // `null` hides the IBP item: the page shows no IBP card then, and "not checked" would never clear.
  const ibpOutcome =
    isPending && lawyer.submission_id != null
      ? { checked: ibpResult != null || ibpError != null, valid: ibpResult?.valid, error: ibpError != null }
      : null;
  const checks = buildReviewChecks(lawyer, ibpOutcome);
  const { open: openChecks } = summarise(checks);
  const openWarning =
    openChecks > 0
      ? `${openChecks} ${openChecks === 1 ? "check" : "checks"} still open. Approving skips ${openChecks === 1 ? "it" : "them"}.`
      : null;

  const approveButton = (height: number, withIcon: boolean) => (
    <Button
      fullWidth
      variant="contained"
      color="success"
      startIcon={withIcon ? <CheckCircleIcon /> : undefined}
      onClick={handleApprove}
      disabled={acting}
      sx={{ textTransform: "none", fontWeight: 600, height, px: withIcon ? 2 : 1 }}
    >
      {acting ? "Approving…" : "Approve application"}
    </Button>
  );
  const rejectButton = (height: number, withIcon: boolean) => (
    <Button
      fullWidth
      variant="outlined"
      color="error"
      startIcon={withIcon ? <CancelIcon /> : undefined}
      onClick={() => setRejectOpen(true)}
      disabled={acting}
      sx={{ textTransform: "none", fontWeight: 600, height, px: withIcon ? 2 : 1 }}
    >
      Reject application
    </Button>
  );

  const canRevoke = (isApproved || isRevoked) && !isCompromised;
  // Once a decision exists the checklist no longer applies; what is left is the outcome and the
  // actions that can still follow it. A revoked lawyer can be back at "pending" with a new
  // submission, so reopen and revoke show whatever the status, as they did before.
  const afterDecision = (!isPending || canReopen || canRevoke) && (
    <Stack spacing={2}>
      {!isPending && (
        <Alert severity={lawyer.approval_status === "approved" ? "success" : "error"}>
          This application was {lawyer.approval_status}
          {lawyer.reviewed_at ? ` on ${new Date(lawyer.reviewed_at).toLocaleDateString()}` : ""}.
          {isApproved && expiresAt && (
            <>
              {" "}
              {isLapsed
                ? `Verification lapsed on ${expiresAt.toLocaleDateString()}; it renews at the lawyer's next login.`
                : `Verified until ${expiresAt.toLocaleDateString()}, renewed at each lawyer login.`}
            </>
          )}
        </Alert>
      )}
      {canReopen && (
        <Button
          fullWidth
          variant="outlined"
          onClick={() => handleReopen(lawyer.submission_id!)}
          disabled={reopening}
          sx={{ textTransform: "none" }}
        >
          {reopening ? "Reopening…" : "Reopen for appeal"}
        </Button>
      )}
      {canRevoke && (
        <Button
          fullWidth
          variant="outlined"
          color="error"
          onClick={() => {
            // A revoked lawyer can only be escalated, so the category is fixed.
            if (isRevoked) setRevokeCategory("lost_device");
            setRevokeOpen(true);
          }}
          sx={{ textTransform: "none" }}
        >
          {isRevoked ? "Mark key lost or stolen" : "Revoke verification"}
        </Button>
      )}
    </Stack>
  );

  return (
    // No page padding or centring of its own: this renders inside the dashboard shell,
    // which already supplies both. It used to render bare, hence the self-contained layout.
    // The bottom padding on a phone keeps the fixed decision bar off the last card.
    <Box sx={{ maxWidth: 1180, pb: isMobile && isPending ? 16 : 0 }}>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/host/lawyers")}
        sx={{ mb: 2, textTransform: "none", ml: -1 }}
      >
        Back to applications
      </Button>

      <HostPageHeader
        title={lawyer.full_name ?? "Unnamed legacy record"}
        eyebrow="Application review"
        right={
          <Stack direction="row" spacing={1}>
            {statusChip(lawyer.approval_status)}
            {isCompromised && <Chip label="Key reported lost" size="small" color="error" />}
            {isRevoked && <Chip label="Revoked" size="small" color="error" variant="outlined" />}
            {isLapsed && <Chip label="Lapsed" size="small" color="warning" variant="outlined" />}
          </Stack>
        }
      />

      {isCompromised && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            lawyer.lost_key_report_id != null ? (
              <Button
                color="inherit"
                size="small"
                onClick={() => navigate(`/host/lawyers/lost-keys/${lawyer.lost_key_report_id}`)}
              >
                Open lost-key report
              </Button>
            ) : undefined
          }
        >
          This key can't be verified again. Ask the lawyer to verify with a new key, then link this account.
        </Alert>
      )}
      {(isRevoked || isCompromised) && (
        <Alert severity="error" sx={{ mb: 2 }}>
          Verification revoked
          {lawyer.revoked_at ? ` on ${new Date(lawyer.revoked_at).toLocaleDateString()}` : ""}:{" "}
          {revokedReasonText(lawyer)}
          {isRevoked && ". Only a new submission can be approved."}
        </Alert>
      )}

      {isMobile && isPending && (
        <Box sx={{ mb: 2 }}>
          <ReviewChecklistPanel variant="summary" checks={checks} />
        </Box>
      )}

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 1fr) 320px" },
          columnGap: 3.5,
          alignItems: "start",
        }}
      >
        <Box sx={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          {/* Evidence: the ID card is the main exhibit, so it gets the width; the two photos that
              are usually missing stay small beside it. */}
          {lawyer.evidence_released ? (
            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1.6fr 1fr" }, gap: 2 }}>
              <Card variant="outlined">
                <CardContent>
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>
                    Documents released to the lawyer
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    This application was approved
                    {lawyer.reviewed_at ? ` on ${new Date(lawyer.reviewed_at).toLocaleDateString()}` : ""}. A{" "}
                    <strong>watermarked copy</strong> of the lawyer's affidavit and IBP card was prepared
                    for their VD app. The original files are no longer stored here. The platform keeps
                    only the fingerprint below, so it can check that any copy the lawyer presents later
                    is genuine.
                  </Typography>
                  <Typography
                    variant="body2"
                    data-testid="watermark-delivery"
                    sx={{ mb: 1.5, fontWeight: 600, color: lawyer.watermark_fetched_at ? "success.main" : "text.secondary" }}
                  >
                    {lawyer.watermark_fetched_at
                      ? `Delivered to the lawyer's VD app on ${new Date(lawyer.watermark_fetched_at).toLocaleDateString()}${
                          (lawyer.watermark_fetch_count ?? 0) > 1 ? ` · downloaded ${lawyer.watermark_fetch_count} times` : ""
                        }`
                      : "Waiting for the lawyer's VD app to download it."}
                  </Typography>
                  <Typography
                    component="code"
                    sx={{ display: "block", fontFamily: "monospace", fontSize: "0.8rem", wordBreak: "break-all", bgcolor: "brand.surface2", p: 1, borderRadius: 1 }}
                  >
                    {lawyer.approved_hash ?? "Not recorded (approved before encrypted submissions)"}
                  </Typography>
                </CardContent>
              </Card>
              <ImageCard compact label="Profile Photo" src={lawyer.profile_pic_url} icon={<PersonIcon sx={{ fontSize: 32 }} />} onImageClick={setLightbox} />
            </Box>
          ) : (
            <>
              {evidenceMissing && (
                <Alert severity="info">
                  Some verification files couldn't be shown. They are removed from the platform after a
                  decision, or storage was unavailable.
                </Alert>
              )}
              <EvidenceViewer
                onOpen={setLightbox}
                photos={[
                  { key: "id", label: "ID Card / Registry Photo", short: "ID card", src: lawyer.id_card_url, emptyText: "The applicant has not uploaded an ID card." },
                  { key: "live", label: "Live-check Photo", short: "Live-check", src: lawyer.selfie_url, emptyText: "The applicant has not taken a live-check photo, so face match can't run." },
                  { key: "profile", label: "Profile Photo", short: "Profile photo", src: lawyer.profile_pic_url, emptyText: "The applicant has not added a profile photo." },
                ]}
              />
              <Card variant="outlined">
                <CardContent sx={{ py: 1.5, "&:last-child": { pb: 1.5 }, display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap" }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>Face match</Typography>
                  <FaceMatchChip distance={lawyer.face_match_distance} />
                  {lawyer.face_match_distance == null && !lawyer.selfie_url && (
                    <Typography variant="body2" color="text.secondary">
                      Needs a live-check photo to compare with the ID card.
                    </Typography>
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {/* Submission details */}
          <Card variant="outlined">
            <CardContent>
              <Stack spacing={1.5}>
                <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                  <Box sx={{ minWidth: 0, flexGrow: 1 }}>
                    <Typography variant="caption" color="text.secondary">npub</Typography>
                    <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                      {lawyer.npub}
                    </Typography>
                  </Box>
                  <Button
                    size="small"
                    variant="outlined"
                    aria-label="Copy npub"
                    onClick={handleCopyNpub}
                    sx={{ textTransform: "none", flexShrink: 0 }}
                  >
                    Copy
                  </Button>
                </Box>
                <Divider />
                {/* Two up on a phone, three from `sm`: at three columns these fields get about
                    90px each, which wraps a date onto three lines. */}
                <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr 1fr" }, gap: 2 }}>
                  <Box>
                    <Typography variant="caption" color="text.secondary">Country</Typography>
                    <Typography variant="body2">{lawyer.country ?? "—"}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">Submitted</Typography>
                    <Typography variant="body2">
                      {lawyer.created_at ? new Date(lawyer.created_at).toLocaleDateString() : "—"}
                    </Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">Last Active</Typography>
                    <Typography variant="body2">
                      {lastActiveLabel(lawyer.last_login_at, lawyer.account_created_at)}
                    </Typography>
                  </Box>
                </Box>
                {(lawyer.verified_registry_url || lawyer.lawyer_registry_website) && (
                  <Box>
                    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="caption" color="text.secondary">Registry URL</Typography>
                      <Chip
                        label={lawyer.verified_registry_url ? "Verified" : "Self-reported"}
                        size="small"
                        color={lawyer.verified_registry_url ? "success" : "default"}
                        variant={lawyer.verified_registry_url ? "filled" : "outlined"}
                      />
                    </Stack>
                    <Box>
                      <Button
                        variant="outlined"
                        size="small"
                        endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />}
                        href={toExternalUrl(lawyer.verified_registry_url || lawyer.lawyer_registry_website!)}
                        target="_blank"
                        rel="noreferrer"
                        sx={{ textTransform: "none", mt: 0.5, maxWidth: "100%", justifyContent: "flex-start" }}
                      >
                        <Box component="span" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 360 }}>
                          {lawyer.verified_registry_url || lawyer.lawyer_registry_website}
                        </Box>
                      </Button>
                    </Box>
                  </Box>
                )}
                {!lawyer.evidence_released && lawyer.affidavit_url && (
                  <Box>
                    <Button
                      variant="outlined"
                      size="small"
                      startIcon={<DescriptionIcon />}
                      onClick={() => setLightbox(lawyer.affidavit_url!)}
                      sx={{ textTransform: "none", alignSelf: "flex-start" }}
                    >
                      View affidavit document
                    </Button>
                  </Box>
                )}
              </Stack>
            </CardContent>
          </Card>

          {/* Web verification (supplementary evidence) and the IBP registry check share one card:
              both answer "is this person on a bar register?". */}
          <Card variant="outlined">
            <CardContent>
              <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
                Web verification
              </Typography>
              {(!lawyer.generic_verification_state || lawyer.generic_verification_state === "not_applicable") && (
                <Typography variant="body2" color="text.secondary">
                  Not applicable (Philippines lawyers are verified via the dedicated IBP bar registry integration).
                </Typography>
              )}
              {lawyer.generic_verification_state === "queued" && (
                <Typography variant="body2" color="text.secondary">
                  Queued for background web search verification.
                </Typography>
              )}
              {lawyer.generic_verification_state === "running" && (
                <Typography variant="body2" color="text.secondary">
                  Currently running web search verification...
                </Typography>
              )}
              {lawyer.generic_verification_state === "completed" && (
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
                    <Typography variant="body2" color="text.secondary">Match Verdict:</Typography>
                    <Chip
                      label={lawyer.generic_verification_matched ? "Match Found" : "No High-Confidence Match"}
                      size="small"
                      color={lawyer.generic_verification_matched ? "success" : "warning"}
                    />
                  </Stack>
                  {lawyer.generic_verification_confidence != null && (
                    <Box>
                      <Typography variant="body2" color="text.secondary" sx={{ mb: 0.5 }}>
                        Match confidence
                      </Typography>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5 }}>
                        {/* A neutral track: the default track is a tint of the bar colour, which made a
                            0% result look like a full gold bar. */}
                        <LinearProgress
                          variant="determinate"
                          value={lawyer.generic_verification_confidence * 100}
                          color={lawyer.generic_verification_matched ? "success" : "warning"}
                          sx={{ flexGrow: 1, height: 8, borderRadius: 4, bgcolor: "divider" }}
                        />
                        <Typography variant="body2">
                          {(lawyer.generic_verification_confidence * 100).toFixed(1)}%
                        </Typography>
                      </Box>
                    </Box>
                  )}
                  {lawyer.generic_verification_source_url && (
                    <Box>
                      <Typography variant="body2" color="text.secondary">Source URL:</Typography>
                      <Button
                        size="small"
                        endIcon={<OpenInNewIcon fontSize="small" />}
                        component="a"
                        href={toExternalUrl(lawyer.generic_verification_source_url)}
                        target="_blank"
                        rel="noreferrer"
                        sx={{ textTransform: "none", p: 0 }}
                      >
                        {lawyer.generic_verification_source_url}
                      </Button>
                    </Box>
                  )}
                </Stack>
              )}

              {/* IBP registry check: compares the registry record against this submission. */}
              {isPending && lawyer.submission_id != null && (
                <>
                  <Divider sx={{ my: 2 }} />
                  <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: ibpResult || ibpError ? 1.5 : 0 }}>
                    <Typography variant="subtitle2">IBP registry</Typography>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => handleIbpCheck(lawyer.submission_id!)}
                      disabled={ibpChecking}
                      sx={{ textTransform: "none" }}
                    >
                      {ibpChecking ? "Checking…" : ibpResult ? "Re-check IBP registry" : "Check IBP registry"}
                    </Button>
                  </Stack>
                  {ibpError && <Alert severity="error">{ibpError}</Alert>}
                  {ibpResult && (
                    <Stack spacing={2}>
                      {!ibpResult.valid && (
                        <Alert severity="warning">No valid registry record was found for this submission.</Alert>
                      )}
                      <Grid container spacing={2}>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <ImageCard
                            label="Registry Photo"
                            src={ibpResult.photo_base64 ? `data:image/jpeg;base64,${ibpResult.photo_base64}` : null}
                            icon={<PersonIcon sx={{ fontSize: 40 }} />}
                            onImageClick={setLightbox}
                          />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <ImageCard label="ID Card" src={lawyer.id_card_url} icon={<BadgeIcon sx={{ fontSize: 40 }} />} onImageClick={setLightbox} />
                        </Grid>
                        <Grid size={{ xs: 12, sm: 4 }}>
                          <ImageCard label="Live-check Photo" src={lawyer.selfie_url} icon={<CameraAltIcon sx={{ fontSize: 40 }} />} onImageClick={setLightbox} />
                        </Grid>
                      </Grid>
                      <Box sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 2 }}>
                        <Box>
                          <Typography variant="caption" color="text.secondary">Registry name</Typography>
                          <Typography variant="body2">{ibpResult.name ?? "—"}</Typography>
                        </Box>
                        <Box>
                          <Typography variant="caption" color="text.secondary">Roll number</Typography>
                          <Typography variant="body2">{ibpResult.roll_number ?? "—"}</Typography>
                        </Box>
                      </Box>
                      {ibpResult.registry_url && (
                        <Box>
                          <Button
                            size="small"
                            variant="outlined"
                            endIcon={<OpenInNewIcon sx={{ fontSize: 14 }} />}
                            href={toExternalUrl(ibpResult.registry_url)}
                            target="_blank"
                            rel="noreferrer"
                            sx={{ textTransform: "none" }}
                          >
                            Open registry record
                          </Button>
                        </Box>
                      )}
                      {ibpResult.existing_account && (
                        <Alert
                          severity="warning"
                          action={
                            <Button
                              color="inherit"
                              size="small"
                              onClick={() => setLinkOpen(true)}
                              sx={{ textTransform: "none", fontWeight: 600 }}
                            >
                              Link to this account
                            </Button>
                          }
                        >
                          <Typography variant="subtitle2">Possible existing account</Typography>
                          <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                            {ibpResult.existing_account.npub}
                          </Typography>
                          <Typography variant="body2">
                            Approval: {ibpResult.existing_account.approval_status} · Verification:{" "}
                            {ibpResult.existing_account.verification_status}
                          </Typography>
                        </Alert>
                      )}
                      {!ibpResult.linking_enabled && (
                        <Typography variant="caption" color="text.secondary">
                          Roll-number matching is off, so existing accounts are not looked up.
                        </Typography>
                      )}
                    </Stack>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* The files are a copy this instance stamped: the fresh selfie is the check. */}
          {lawyer.watermark_match &&
            (lawyer.watermark_match.issuer_this_instance ? (
              <Alert
                severity="info"
                action={
                  isPending && watermarkLinkNpub ? (
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => setLinkOpen(true)}
                      sx={{ textTransform: "none", fontWeight: 600 }}
                    >
                      Link to this account
                    </Button>
                  ) : undefined
                }
              >
                <Typography variant="subtitle2">
                  Matches the approved watermarked copy of{" "}
                  <Box component="span" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
                    {lawyer.watermark_match.npub}
                  </Box>
                  {lawyer.watermark_match.same_account ? " (this account)" : ""}
                </Typography>
                <Typography variant="body2">Compare the fresh selfie with the stamped ID.</Typography>
              </Alert>
            ) : (
              <Alert severity="warning">
                <Typography variant="subtitle2">
                  Watermark issued by another instance (
                  {(lawyer.watermark_match.issuer ?? "unknown key").slice(0, 12)}…) — verify with that Host.
                </Typography>
                <Typography variant="body2">Compare the fresh selfie with the stamped ID.</Typography>
              </Alert>
            ))}

          {/* Submission history — most recent first, so a resubmission after
              rejection doesn't erase the prior attempt's review context. */}
          {(lawyer.submissions.length > 1 || ((isRevoked || isCompromised) && lawyer.submissions.length > 0)) && (
            <Card variant="outlined">
              <CardContent>
                <Typography variant="subtitle2" sx={{ mb: 1.5 }}>
                  Submission History ({lawyer.submissions.length} attempts)
                </Typography>
                <Stack spacing={1.5} divider={<Divider />}>
                  {lawyer.submissions.map((s, i) => {
                    // Only the most recent attempt can genuinely be "awaiting review" — an
                    // older attempt still sitting at the default 'pending' was abandoned
                    // (AI-classifier failure during the wizard, or a newer resubmission)
                    // without ever reaching a human decision. Showing "Pending" there reads
                    // as if it still needs action, which it doesn't.
                    const isSuperseded = i > 0 && s.status === "pending";
                    return (
                      <Box key={s.id}>
                        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", mb: s.reviewer_notes ? 0.5 : 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            Attempt {lawyer.submissions.length - i}
                          </Typography>
                          {isSuperseded ? (
                            <Chip label="Superseded" size="small" />
                          ) : i === 0 && s.status === "approved" && (isRevoked || isCompromised) ? (
                            <Chip label="Approved · revoked" size="small" color="error" />
                          ) : (
                            statusChip(s.status)
                          )}
                          <Typography variant="caption" color="text.secondary">
                            {new Date(s.created_at).toLocaleString()}
                          </Typography>
                        </Stack>
                        {s.reviewer_notes && (
                          <Typography variant="body2" color="text.secondary">
                            {s.reviewer_notes}
                          </Typography>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              </CardContent>
            </Card>
          )}

          {isMobile && afterDecision}
        </Box>

        {!isMobile &&
          (isPending ? (
            <ReviewChecklistPanel variant="rail" checks={checks}>
              {openWarning && (
                <Typography variant="body2" sx={{ color: warnText, mt: 2 }}>
                  {openWarning}
                </Typography>
              )}
              <Stack spacing={1.25} sx={{ mt: 1.5 }}>
                {approveButton(44, true)}
                {rejectButton(44, true)}
              </Stack>
              {afterDecision && <Box sx={{ mt: 2 }}>{afterDecision}</Box>}
            </ReviewChecklistPanel>
          ) : (
            <Box
              component="aside"
              aria-label="Decision"
              sx={{ position: "sticky", top: 16, p: 2.25, bgcolor: "brand.card", border: "1px solid", borderColor: "divider", borderRadius: "12px" }}
            >
              <Typography variant="h6" sx={{ fontSize: "1.35rem", mb: 1.5 }}>Decision</Typography>
              {afterDecision}
            </Box>
          ))}
      </Box>

      {isMobile && isPending && (
        <Box
          role="region"
          aria-label="Decision"
          sx={{
            position: "fixed", left: 0, right: 0, bottom: 0,
            zIndex: (t) => t.zIndex.appBar,
            bgcolor: "background.paper",
            borderTop: "1px solid", borderColor: "divider",
            px: 2, pt: 1.25, pb: "calc(12px + env(safe-area-inset-bottom))",
          }}
        >
          {openWarning && (
            <Typography variant="caption" sx={{ color: warnText, display: "block", mb: 1 }}>
              {openWarning}
            </Typography>
          )}
          <Box sx={{ display: "flex", gap: 1.25 }}>
            {rejectButton(48, false)}
            {approveButton(48, false)}
          </Box>
        </Box>
      )}

      <Dialog open={rejectOpen} onClose={() => !acting && setRejectOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Reject application</DialogTitle>
        <DialogContent>
          {lastAttempt ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              This is their last attempt ({attempt} of {MAX_AFFIDAVIT_ATTEMPTS}). Rejecting ends self-service
              resubmission; they would have to contact support.
            </Alert>
          ) : attempt > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              This is attempt {attempt} of {MAX_AFFIDAVIT_ATTEMPTS}. They can resubmit {timesLeft} more{" "}
              {timesLeft === 1 ? "time" : "times"}.
            </Typography>
          )}
          <FormControl component="fieldset" disabled={lastAttempt} sx={{ mb: 2 }}>
            <FormLabel component="legend" sx={{ fontSize: 14 }}>
              {lastAttempt
                ? "What must they change? Not asked: they have no attempts left to resubmit with."
                : "What must they change? Pick at least one."}
            </FormLabel>
            <FormGroup>
              {REJECT_PARTS.map((p) => (
                <FormControlLabel
                  key={p.key}
                  label={p.label}
                  control={
                    <Checkbox
                      checked={!lastAttempt && rejectParts.includes(p.key)}
                      onChange={() => toggleRejectPart(p.key)}
                    />
                  }
                />
              ))}
            </FormGroup>
          </FormControl>
          <TextField
            autoFocus
            fullWidth
            multiline
            minRows={3}
            label="Reason (required)"
            placeholder="Explain why this application is being rejected…"
            value={rejectFeedback}
            onChange={(e) => setRejectFeedback(e.target.value)}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectOpen(false)} disabled={acting} sx={{ textTransform: "none" }}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleReject}
            disabled={acting || !rejectFeedback.trim() || (!lastAttempt && rejectParts.length === 0)}
            sx={{ textTransform: "none" }}
          >
            {acting ? "Rejecting…" : "Confirm rejection"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={revokeOpen} onClose={closeRevoke} fullWidth maxWidth="sm">
        <DialogTitle>
          {heldBookings ? "Verification revoked" : isRevoked ? "Mark key lost or stolen" : "Revoke verification"}
        </DialogTitle>
        <DialogContent>
          {heldBookings ? (
            <Stack spacing={1.5}>
              <Alert severity="success">Verification revoked.</Alert>
              {heldBookings.length === 0 ? (
                <Typography variant="body2">This lawyer had no upcoming bookings.</Typography>
              ) : (
                <>
                  <Typography variant="body2">
                    These bookings are on hold — handle them manually.
                  </Typography>
                  <List disablePadding sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
                    {heldBookings.map((b) => (
                      <Box key={b.slot_id} sx={{ p: 1.5 }}>
                        <Typography variant="body2">
                          {new Date(b.start_time).toLocaleString()} – {new Date(b.end_time).toLocaleTimeString()}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Slot {b.slot_id} · client {b.client_id} · {b.status}
                        </Typography>
                      </Box>
                    ))}
                  </List>
                </>
              )}
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Alert severity="warning">
                This ends the lawyer's sessions, publishes a revoked badge, and requires them to
                submit a new verification before they can act as a lawyer again.
              </Alert>
              <TextField
                select
                required
                label="Reason"
                fullWidth
                value={revokeCategory}
                onChange={(e) => setRevokeCategory(e.target.value)}
                disabled={isRevoked}
              >
                {REVOKE_CATEGORIES.map((c) => (
                  <MenuItem key={c.value} value={c.value}>{c.label}</MenuItem>
                ))}
              </TextField>
              <TextField
                label={revokeCategory === "other" ? "Details" : "Details (optional)"}
                required={revokeCategory === "other"}
                helperText="This is shown to the lawyer in the MoreInLaw app, word for word."
                fullWidth
                multiline
                minRows={2}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                slotProps={{ htmlInput: { maxLength: 450 } }}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {heldBookings ? (
            <Button onClick={closeRevoke} sx={{ textTransform: "none" }}>Close</Button>
          ) : (
            <>
              <Button onClick={closeRevoke} disabled={revoking} sx={{ textTransform: "none" }}>Cancel</Button>
              <Button color="error" variant="contained" onClick={handleRevoke} disabled={revoking || !revokeCategory || (revokeCategory === "other" && !revokeReason.trim())} sx={{ textTransform: "none" }}>
                {revoking ? "Revoking…" : "Revoke"}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      <Dialog open={linkOpen} onClose={() => !linking && setLinkOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Link to existing account</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5} sx={{ pt: 1 }}>
            <Typography variant="body2">
              The existing account, with its bookings, payments and matters, moves to this new key.
              This new, empty account is removed.
            </Typography>
            <Alert severity="warning">
              The old key's badge is revoked, and E2E chat history encrypted to the old key is lost.
            </Alert>
            <Typography variant="body2" sx={{ fontFamily: "monospace", wordBreak: "break-all" }}>
              {linkTargetNpub}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLinkOpen(false)} disabled={linking} sx={{ textTransform: "none" }}>Cancel</Button>
          <Button variant="contained" onClick={handleLink} disabled={linking} sx={{ textTransform: "none" }}>
            {linking ? "Linking…" : "Link accounts"}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Lightbox. Deliberately theme-independent: a scanned ID or affidavit is read against
          black in either mode, the same as any image viewer, so these literals are the design
          rather than an un-themed leftover. */}
      <Dialog open={!!lightbox} onClose={closeLightbox} maxWidth={false}>
        <DialogContent
          sx={{
            p: 0,
            bgcolor: "#000",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <IconButton
            onClick={closeLightbox}
            aria-label="Close preview"
            sx={{
              position: "absolute",
              top: 8,
              right: 8,
              zIndex: 2,
              bgcolor: "rgba(255,255,255,0.18)",
              color: "white",
              "&:hover": { bgcolor: "rgba(255,255,255,0.35)" },
            }}
          >
            <CloseIcon />
          </IconButton>

          {lightbox?.startsWith("data:application/pdf") ? (
            <Box
              component="embed"
              src={lightbox}
              type="application/pdf"
              sx={{ width: "85vw", height: "90vh", display: "block" }}
            />
          ) : (
            <>
              <Box
                onMouseDown={(e) => { e.preventDefault(); handleDragStart(e.clientX, e.clientY); }}
                onMouseMove={(e) => handleDragMove(e.clientX, e.clientY)}
                onMouseUp={handleDragEnd}
                onMouseLeave={handleDragEnd}
                onTouchStart={(e) => { if (e.touches.length === 1) handleDragStart(e.touches[0].clientX, e.touches[0].clientY); }}
                onTouchMove={(e) => { if (e.touches.length === 1) { e.preventDefault(); handleDragMove(e.touches[0].clientX, e.touches[0].clientY); } }}
                onTouchEnd={handleDragEnd}
                sx={{
                  overflow: "hidden",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "90vw",
                  maxHeight: "calc(90vh - 64px)",
                  mb: "64px",
                  userSelect: "none",
                  touchAction: zoomLevel > 1 ? "none" : "auto",
                  cursor: zoomLevel > 1 ? (isDragging ? "grabbing" : "grab") : "default",
                }}
              >
                <Box
                  component="img"
                  src={lightbox ?? ""}
                  alt="Full size preview"
                  draggable={false}
                  sx={{
                    maxWidth: "90vw",
                    objectFit: "contain",
                    display: "block",
                    m: 1,
                    transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoomLevel})`,
                    transformOrigin: "center",
                    transition: isDragging ? "none" : "transform 0.15s ease",
                    pointerEvents: "none",
                  }}
                />
              </Box>

              <Box
                sx={{
                  position: "absolute",
                  bottom: 12,
                  left: "50%",
                  transform: "translateX(-50%)",
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  bgcolor: "rgba(0,0,0,0.65)",
                  backdropFilter: "blur(6px)",
                  borderRadius: 4,
                  px: 2,
                  py: 0.75,
                  zIndex: 2,
                }}
              >
                <IconButton
                  size="small"
                  aria-label="Zoom out"
                  onClick={() => setZoomLevel((z) => Math.max(0.25, parseFloat((z - 0.25).toFixed(2))))}
                  disabled={zoomLevel <= 0.25}
                  sx={{ color: "white", "&:hover": { bgcolor: "rgba(255,255,255,0.12)" }, "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" } }}
                >
                  <ZoomOutIcon fontSize="small" />
                </IconButton>
                <Slider
                  value={zoomLevel}
                  min={0.25}
                  max={3}
                  step={0.05}
                  onChange={(_, v) => setZoomLevel(v as number)}
                  aria-label="Zoom level"
                  sx={{
                    width: 130,
                    color: "white",
                    "& .MuiSlider-thumb": { bgcolor: "white" },
                    "& .MuiSlider-rail": { bgcolor: "rgba(255,255,255,0.3)" },
                  }}
                />
                <IconButton
                  size="small"
                  aria-label="Zoom in"
                  onClick={() => setZoomLevel((z) => Math.min(3, parseFloat((z + 0.25).toFixed(2))))}
                  disabled={zoomLevel >= 3}
                  sx={{ color: "white", "&:hover": { bgcolor: "rgba(255,255,255,0.12)" }, "&.Mui-disabled": { color: "rgba(255,255,255,0.3)" } }}
                >
                  <ZoomInIcon fontSize="small" />
                </IconButton>
                <Typography
                  variant="caption"
                  sx={{ color: "rgba(255,255,255,0.85)", minWidth: 40, textAlign: "center", fontVariantNumeric: "tabular-nums" }}
                >
                  {Math.round(zoomLevel * 100)}%
                </Typography>
              </Box>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}

export default LawyerReviewDetail;
