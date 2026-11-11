// A lawyer's pro bono codes: generate one for this month, copy the unused ones to give to clients,
// and see which are used. At most 10 unused codes at once and a yearly limit apply, and the
// server's refusal is shown as is. This runs when a lawyer asks why Generate is missing, a code
// will not copy, or their count looks wrong.
import { useState, useEffect } from "react";
import {
  Box,
  Typography,
  TextField,
  Button,
  Alert,
  Chip,
  CircularProgress,
  IconButton,
  Stack,
  List,
  ListItem,
  ListItemText,
  LinearProgress,
} from "@mui/material";
import AddCircleIcon from "@mui/icons-material/AddCircle";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CheckIcon from "@mui/icons-material/Check";
import InboxIcon from "@mui/icons-material/Inbox";
import CalendarMonthIcon from "@mui/icons-material/CalendarMonth";
import EditIcon from "@mui/icons-material/Edit";
import axios from "axios";
import api from "../../Utils/apiClient";
import { useIsEmbedded } from "../../../hooks/useAppNavigate";
import { paywallFetch } from "../../Utils/paywallClient";
import { copyTextToClipboard } from "../../Utils/clipboard";
import { useLawyerDisplayName } from "../../Client/useLawyerDisplayName";

interface MonthlyProBonoCode {
  id: number;
  /** Recomputed server-side; null when it cannot be (e.g. the issuing key is not configured). */
  code: string | null;
  description: string | null;
  valid_month: number;
  valid_year: number;
  valid_period: string;
  is_used: boolean;
  used_by_user_id: number | null;
  created_at: string;
  used_at: string | null;
  /** False for a code given to a client outside the Philippines; optional for an older paywall. */
  counts_toward_limit?: boolean;
  /** Set while the code is held for a client the lawyer approved; optional for an older paywall. */
  reserved_client_npub?: string | null;
}

function GivenTo({ npub }: { npub: string }) {
  const name = useLawyerDisplayName(npub);
  return <>Given to {name ?? "a client you approved"}</>;
}

interface ProBonoSettings {
  annual_limit: number;
  valid_year: number;
  generated_count: number;
  remaining: number;
}

interface ProBonoManagerProps {
  lawyerId: number;
  /** Sage surface behind the current-month card (Lawyer View Gain reference).
   *  Defaults on, so Profile settings shows it too — flip the default to
   *  "plain" and pass "sage" from GainPage to scope it to Gain only. */
  surface?: "sage" | "plain";
}

/** Mirrors MAX_ACTIVE_PROBONO_CODES in the paywall; the server's 409 is the real gate. */
const MAX_ACTIVE_CODES = 10;

const MONTHS = [
  "", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Monthly Pro Bono codes tab: generate form with the active-code count, plus available/history lists. */
export default function MonthlyProBonoCodeManager({ lawyerId, surface = "sage" }: ProBonoManagerProps) {
  const embedded = useIsEmbedded();
  const [codes, setCodes] = useState<MonthlyProBonoCode[]>([]);
  const [settings, setSettings] = useState<ProBonoSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState<string | null>(null);
  const [editingLimit, setEditingLimit] = useState(false);
  const [limitInput, setLimitInput] = useState("");
  const [savingLimit, setSavingLimit] = useState(false);
  // Server-authoritative badge check — the backend refuses generation/redemption
  // for an unbadged lawyer regardless of this UI, but showing an explanatory
  // panel instead of a live-but-doomed form avoids a confusing 403 on submit.
  const [badgeChecked, setBadgeChecked] = useState(false);
  const [isBadged, setIsBadged] = useState(false);

  const now = new Date();
  const validMonth = now.getMonth() + 1;
  const validYear = now.getFullYear();

  const fetchCodes = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await paywallFetch(`/lawyer-monthly-probono-codes/${lawyerId}`);
      if (!response.ok) throw new Error("Failed to fetch codes");
      const data = await response.json();
      setCodes(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch codes");
    } finally {
      setLoading(false);
    }
  };

  const fetchSettings = async () => {
    try {
      const response = await paywallFetch(`/probono-settings/${lawyerId}?year=${validYear}`);
      if (!response.ok) throw new Error("Failed to fetch pro bono settings");
      const data = await response.json();
      setSettings(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to fetch pro bono settings");
    }
  };

  const generateCode = async () => {
    if (generating) return;
    setGenerating(true);
    setError("");
    setSuccessMessage("");
    try {
      const response = await paywallFetch(`/generate-monthly-probono-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lawyer_id: lawyerId,
          description: description || null,
          valid_month: validMonth,
          valid_year: validYear,
        }),
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to generate code");
      }
      const data = await response.json();
      const copied = await copyTextToClipboard(data.code);
      setSuccessMessage(`Code generated for ${data.valid_period}.${copied ? " Copied to clipboard." : ""}`);
      if (copied) setCopiedCode(data.code);
      setDescription("");
      fetchCodes();
      fetchSettings();
      setTimeout(() => setSuccessMessage(""), 6000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate code");
    } finally {
      setGenerating(false);
    }
  };

  const saveLimit = async () => {
    const parsed = parseInt(limitInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 365) {
      setError("Annual limit must be a number between 1 and 365");
      return;
    }
    setSavingLimit(true);
    setError("");
    try {
      const response = await paywallFetch(`/probono-settings/${lawyerId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ annual_limit: parsed }),
      });
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to update limit");
      }
      setEditingLimit(false);
      fetchSettings();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update limit");
    } finally {
      setSavingLimit(false);
    }
  };

  const copyToClipboard = async (code: string | null) => {
    if (!code) return;
    const copied = await copyTextToClipboard(code);
    if (copied) setCopiedCode(code);
    else setCopyFailed(code);
    setTimeout(() => (copied ? setCopiedCode(null) : setCopyFailed(null)), 2500);
  };

  const copyButton = (code: MonthlyProBonoCode) => (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
      <Typography role="status" variant="body2" sx={{ fontWeight: 600, color: copyFailed === code.code ? "error.main" : "success.main" }}>
        {copiedCode === code.code ? "Copied" : copyFailed === code.code ? "Couldn't copy" : ""}
      </Typography>
      <IconButton
        aria-label={code.code ? `Copy code ${code.code}` : "Code unavailable"}
        disabled={!code.code}
        onClick={() => void copyToClipboard(code.code)}
        sx={{
          width: 44,
          height: 44,
          color: copiedCode === code.code ? "success.main" : "text.secondary",
          transition: "color 200ms",
        }}
      >
        {copiedCode === code.code ? <CheckIcon fontSize="small" /> : <ContentCopyIcon fontSize="small" />}
      </IconButton>
    </Stack>
  );

  const isCodeExpired = (code: MonthlyProBonoCode) => {
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    if (code.valid_year < currentYear) return true;
    if (code.valid_year === currentYear && code.valid_month < currentMonth) return true;
    return false;
  };

  const isCounted = (code: MonthlyProBonoCode) => code.counts_toward_limit !== false;

  const getUsageChip = (code: MonthlyProBonoCode) => {
    if (code.is_used) return <Chip label="Used" size="small" color="default" />;
    if (isCodeExpired(code)) return <Chip label="Expired" size="small" color="error" />;
    if (code.valid_month === now.getMonth() + 1 && code.valid_year === now.getFullYear()) {
      return <Chip label="Active" size="small" color="success" />;
    }
    return <Chip label="Scheduled" size="small" color="info" />;
  };

  const getStatusChip = (code: MonthlyProBonoCode) => (
    <>
      {getUsageChip(code)}
      {!isCounted(code) && (
        <Chip label="Outside the Philippines, not counted" size="small" variant="outlined" sx={{ ml: 1 }} />
      )}
    </>
  );

  useEffect(() => {
    fetchCodes();
    fetchSettings();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lawyerId]);

  useEffect(() => {
    let cancelled = false;
    api
      .get("/api/lawyers/badge")
      .then(() => {
        if (!cancelled) setIsBadged(true);
      })
      .catch((err) => {
        if (cancelled) return;
        // A 404 means "badge not yet issued" — the expected unbadged state.
        // Any other failure fails closed (treated the same as unbadged) rather
        // than risk showing a generate form the backend will reject.
        if (!axios.isAxiosError(err) || err.response?.status !== 404) {
          console.error("[ProBonoCodeManager] failed to check badge status:", err);
        }
        setIsBadged(false);
      })
      .finally(() => {
        if (!cancelled) setBadgeChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, [lawyerId]);

  // A code minted for a client outside the Philippines is reserved for that client, and the
  // server leaves reserved codes out of the 10, so the count does too.
  const activeCount = codes.filter((c) => !c.is_used && !isCodeExpired(c) && isCounted(c)).length;
  const activeLimitReached = activeCount >= MAX_ACTIVE_CODES;
  // A held code is not the lawyer's to give again: approval needs one that is free.
  const availableCodes = codes.filter((c) => !c.is_used && !c.reserved_client_npub);
  const givenCodes = codes.filter((c) => !c.is_used && !!c.reserved_client_npub);
  const historyCodes = codes.filter((c) => c.is_used);
  const limitReached = settings != null && settings.remaining <= 0;

  return (
    <Stack spacing={3}>
      {/* Ambient info notice. Inside the app plain grey text: the phone app has no side stripes. */}
      <Box
        sx={embedded ? undefined : {
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "action.hover",
          borderRadius: "0 4px 4px 0",
        }}
      >
        <Typography variant="body2" color="text.secondary">
          Each code is valid for one month, works once for one booking, and only with you. You can
          hold up to {MAX_ACTIVE_CODES} unused codes at a time.
        </Typography>
      </Box>

      {/* Annual limit card */}
      {settings && (
        <Box sx={embedded ? undefined : { border: 1, borderColor: "divider", borderRadius: 2, p: 2 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
              {settings.generated_count} / {settings.annual_limit} codes used in {settings.valid_year}
            </Typography>
            {!editingLimit && isBadged && (
              <IconButton
                size="small"
                onClick={() => {
                  setLimitInput(String(settings.annual_limit));
                  setEditingLimit(true);
                }}
              >
                <EditIcon fontSize="small" />
              </IconButton>
            )}
          </Box>
          <LinearProgress
            variant="determinate"
            value={Math.min(100, (settings.generated_count / settings.annual_limit) * 100)}
            color={limitReached ? "error" : "primary"}
            sx={{ borderRadius: 1, height: 6, mb: editingLimit ? 2 : 0 }}
          />
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
            Codes given to clients outside the Philippines are not counted.
          </Typography>
          {editingLimit && (
            <Box sx={{ display: "flex", gap: 1, alignItems: "center", mt: 2 }}>
              <TextField
                label="Annual limit"
                type="number"
                size="small"
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
                slotProps={{ htmlInput: { min: 1, max: 365 } }}
                disabled={savingLimit}
              />
              <Button
                variant="contained"
                size="small"
                onClick={saveLimit}
                disabled={savingLimit}
                sx={{ textTransform: "none" }}
              >
                {savingLimit ? "Saving…" : "Save"}
              </Button>
              <Button
                size="small"
                onClick={() => setEditingLimit(false)}
                disabled={savingLimit}
                sx={{ textTransform: "none" }}
              >
                Cancel
              </Button>
            </Box>
          )}
        </Box>
      )}

      {loading ? (
        <Box sx={{ textAlign: "center", py: 4 }}>
          <CircularProgress color="primary" />
        </Box>
      ) : (
        <Box
          sx={embedded ? { borderTop: 1, borderColor: "divider", pt: 2.25 } : {
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 2,
            p: 2.5,
            ...(surface === "sage" && { bgcolor: "brand.sage" }),
          }}
        >
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2 }}>
            <CalendarMonthIcon sx={{ color: "primary.main", flexShrink: 0 }} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>
              {MONTHS[validMonth]} {validYear}
            </Typography>
            <Chip
              label={`${activeCount} of ${MAX_ACTIVE_CODES} active`}
              size="small"
              color={activeLimitReached ? "warning" : "default"}
            />
          </Box>

          {badgeChecked && !isBadged && (
            <Alert severity="info">
              Your account needs a verification badge before you can issue pro bono codes.
              Badges are granted by Super Admin/Paralegal approval.
            </Alert>
          )}

          {isBadged && !limitReached && !activeLimitReached && (
            <>
              <TextField
                label="Note (optional)"
                placeholder="e.g., Low-income client assistance"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={generating}
                size="small"
                fullWidth
                helperText={`This code will only be valid during ${MONTHS[validMonth]} ${validYear}.`}
                sx={{ mb: 2 }}
              />
              <Button
                variant="contained"
                size="large"
                fullWidth
                onClick={generateCode}
                disabled={generating}
                startIcon={
                  generating
                    ? <CircularProgress size={16} color="inherit" />
                    : <AddCircleIcon />
                }
                sx={{ textTransform: "none", fontWeight: 600 }}
              >
                {generating
                  ? "Generating…"
                  : `Generate Code for ${MONTHS[validMonth]} ${validYear}`}
              </Button>
            </>
          )}

          {isBadged && !limitReached && activeLimitReached && (
            <Alert severity="info">
              You already have {MAX_ACTIVE_CODES} unused pro bono codes. Give one out or wait until
              one is used or expires.
            </Alert>
          )}

          {limitReached && settings && isBadged && (
            <Alert severity="warning">
              You've reached your annual pro bono code limit of {settings.annual_limit} for{" "}
              {settings.valid_year}.
            </Alert>
          )}
        </Box>
      )}

      {/* Feedback alerts — system responses only */}
      {successMessage && (
        <Alert severity="success" onClose={() => setSuccessMessage("")}>
          {successMessage}
        </Alert>
      )}
      {error && (
        <Alert severity="error" onClose={() => setError("")}>
          {error}
        </Alert>
      )}

      {/* Available — unused, currently redeemable/scheduled codes */}
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
          Available ({availableCodes.length})
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Ready for your next approval.
        </Typography>

        {availableCodes.length === 0 ? (
          <Box
            sx={{
              textAlign: "center",
              py: 3,
              ...(!embedded && { border: 1, borderColor: "divider", borderRadius: 1 }),
            }}
          >
            <InboxIcon sx={{ fontSize: 32, color: "text.disabled", mb: 0.5 }} />
            <Typography variant="body2" color="text.secondary">
              No available codes
            </Typography>
          </Box>
        ) : (
          <List disablePadding sx={embedded ? undefined : { border: 1, borderColor: "divider", borderRadius: 1 }}>
            {availableCodes.map((code, index) => (
              <ListItem
                key={code.id}
                divider={index < availableCodes.length - 1}
                secondaryAction={copyButton(code)}
              >
                <ListItemText
                  primary={
                    <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 600 }}>
                      {code.code ?? "Unavailable"}
                    </Typography>
                  }
                  secondary={
                    <>
                      {code.valid_period} {getStatusChip(code)}
                    </>
                  }
                />
              </ListItem>
            ))}
          </List>
        )}
      </Box>

      {givenCodes.length > 0 && (
        <Box>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            Given to clients ({givenCodes.length})
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            Held for a client you approved until they book.
          </Typography>
          <List disablePadding sx={embedded ? undefined : { border: 1, borderColor: "divider", borderRadius: 1 }}>
            {givenCodes.map((code, index) => (
              <ListItem key={code.id} divider={index < givenCodes.length - 1} secondaryAction={copyButton(code)}>
                <ListItemText
                  primary={
                    <Typography variant="body2" sx={{ fontFamily: "monospace", fontWeight: 600 }}>
                      {code.code ?? "Unavailable"}
                    </Typography>
                  }
                  secondary={
                    <>
                      <GivenTo npub={code.reserved_client_npub!} /> · {code.valid_period}
                    </>
                  }
                />
              </ListItem>
            ))}
          </List>
        </Box>
      )}

      {/* History — compact list of used codes */}
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
          History ({historyCodes.length})
        </Typography>

        {historyCodes.length === 0 ? (
          <Box
            sx={{
              textAlign: "center",
              py: 3,
              ...(!embedded && { border: 1, borderColor: "divider", borderRadius: 1 }),
            }}
          >
            <InboxIcon sx={{ fontSize: 32, color: "text.disabled", mb: 0.5 }} />
            <Typography variant="body2" color="text.secondary">
              No past codes
            </Typography>
          </Box>
        ) : (
          <List disablePadding sx={embedded ? undefined : { border: 1, borderColor: "divider", borderRadius: 1 }}>
            {historyCodes.map((code, index) => (
              <ListItem
                key={code.id}
                divider={index < historyCodes.length - 1}
                secondaryAction={copyButton(code)}
              >
                <ListItemText
                  primary={
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {code.valid_period}
                    </Typography>
                  }
                  secondary={getStatusChip(code)}
                />
              </ListItem>
            ))}
          </List>
        )}
      </Box>
    </Stack>
  );
}
