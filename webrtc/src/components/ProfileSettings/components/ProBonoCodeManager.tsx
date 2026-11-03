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
  Dialog,
  DialogTitle,
  DialogContent,
  DialogContentText,
  DialogActions,
  LinearProgress,
  alpha,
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

const MONTHS = [
  "", "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** Monthly Pro Bono codes tab: status card for current month + available/history lists. */
export default function MonthlyProBonoCodeManager({ lawyerId, surface = "sage" }: ProBonoManagerProps) {
  const [codes, setCodes] = useState<MonthlyProBonoCode[]>([]);
  const [settings, setSettings] = useState<ProBonoSettings | null>(null);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const embedded = useIsEmbedded();
  const [confirmOpen, setConfirmOpen] = useState(false);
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
      setSuccessMessage(`Code generated for ${data.valid_period}. Copied to clipboard.`);
      navigator.clipboard.writeText(data.code);
      setCopiedCode(data.code);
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

  const copyToClipboard = (code: string | null) => {
    if (!code) return;
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const isCodeActive = (code: MonthlyProBonoCode) => {
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    return code.valid_month === currentMonth && code.valid_year === currentYear;
  };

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
    if (isCodeActive(code)) return <Chip label="Active" size="small" color="success" />;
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

  // A code minted for a client outside the Philippines is already reserved for that client, so it
  // is never the lawyer's own code to hand out this month.
  const activeCode = codes.find((c) => isCodeActive(c) && isCounted(c));
  const availableCodes = codes.filter((c) => !c.is_used);
  const historyCodes = codes.filter((c) => c.is_used);
  const limitReached = settings != null && settings.remaining <= 0;

  const thisMonthBorderColor = activeCode
    ? activeCode.is_used
      ? "text.disabled"
      : "success.main"
    : "divider";

  return (
    <Stack spacing={3}>
      {/* Ambient info notice */}
      <Box
        sx={{
          borderLeft: "3px solid",
          borderColor: "primary.light",
          pl: 1.5,
          py: 0.75,
          bgcolor: "action.hover",
          borderRadius: "0 4px 4px 0",
        }}
      >
        <Typography variant="body2" color="text.secondary">
          Each code is valid for one month only and can be redeemed once per client per month,
          across all lawyers.
        </Typography>
      </Box>

      {/* Annual limit card */}
      {settings && (
        <Box sx={{ border: 1, borderColor: "divider", borderRadius: 2, p: 2 }}>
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

      {/* This Month card */}
      {loading ? (
        <Box sx={{ textAlign: "center", py: 4 }}>
          <CircularProgress color="primary" />
        </Box>
      ) : (
        <Box
          sx={{
            border: "1px solid",
            borderColor: thisMonthBorderColor,
            borderRadius: 2,
            p: 2.5,
            transition: "border-color 300ms",
            ...(surface === "sage" && { bgcolor: "brand.sage" }),
          }}
        >
          {/* Header row */}
          <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2 }}>
            <CalendarMonthIcon sx={{ color: "primary.main", flexShrink: 0 }} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>
              {MONTHS[validMonth]} {validYear}
            </Typography>
            {activeCode
              ? getStatusChip(activeCode)
              : <Chip label="No Code Yet" size="small" color="default" />}
          </Box>

          {/* State: active and available */}
          {activeCode && !activeCode.is_used && (
            <>
              <Box sx={{ display: "flex", gap: 1, alignItems: "center", mb: 1 }}>
                <TextField
                  value={activeCode.code ?? "Unavailable"}
                  fullWidth
                  size="small"
                  slotProps={{
                    input: {
                      readOnly: true,
                      style: { fontFamily: "monospace", fontSize: "0.78rem" },
                    },
                  }}
                />
                <IconButton
                  size="small"
                  disabled={!activeCode.code}
                  onClick={() => copyToClipboard(activeCode.code)}
                  sx={{
                    ...(embedded
                      ? { bgcolor: (t) => alpha(copiedCode === activeCode.code ? t.palette.success.main : t.palette.text.primary, 0.12) }
                      : { border: "1px solid", borderColor: copiedCode === activeCode.code ? "success.main" : "divider" }),
                    borderRadius: 1,
                    px: 1.5,
                    flexShrink: 0,
                    color: copiedCode === activeCode.code ? "success.main" : "text.secondary",
                    transition: "color 200ms, border-color 200ms",
                  }}
                >
                  {copiedCode === activeCode.code
                    ? <CheckIcon fontSize="small" />
                    : <ContentCopyIcon fontSize="small" />}
                </IconButton>
              </Box>
              <Typography variant="caption" color="text.secondary">
                Valid this month only · One redemption per client
              </Typography>
            </>
          )}

          {/* State: already redeemed */}
          {activeCode && activeCode.is_used && (
            <Typography variant="body2" color="text.secondary">
              This month's code has already been redeemed.
            </Typography>
            )}

            {activeCode && !limitReached && isBadged && (
              <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
                <Button
                  variant="text"
                  size="small"
                  onClick={() => setConfirmOpen(true)}
                  sx={{ textTransform: "none", mt: 1.5, alignSelf: "flex-end" }}
                >
                  Generate another code for {MONTHS[validMonth]}
                </Button>
              </Box>
            )}

          {/* State: not verified — needs a badge before any code can be issued */}
          {badgeChecked && !isBadged && (
            <Alert severity="info" sx={{ mt: activeCode ? 1.5 : 0 }}>
              Your account needs a verification badge before you can issue pro bono codes.
              Badges are granted by Super Admin/Paralegal approval.
            </Alert>
          )}

          {/* State: no code yet — show generate form */}
          {!activeCode && !limitReached && isBadged && (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                No code generated for this month yet.
              </Typography>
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

          {/* State: annual limit reached — no generate action available */}
          {limitReached && settings && isBadged && (
            <Alert severity="warning" sx={{ mt: activeCode ? 1.5 : 0 }}>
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
        <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
          Available ({availableCodes.length})
        </Typography>

        {availableCodes.length === 0 ? (
          <Box
            sx={{
              textAlign: "center",
              py: 3,
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
            }}
          >
            <InboxIcon sx={{ fontSize: 32, color: "text.disabled", mb: 0.5 }} />
            <Typography variant="body2" color="text.secondary">
              No available codes
            </Typography>
          </Box>
        ) : (
          <List disablePadding sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
            {availableCodes.map((code, index) => (
              <ListItem
                key={code.id}
                divider={index < availableCodes.length - 1}
                secondaryAction={
                  <IconButton
                    size="small"
                    disabled={!code.code}
                    onClick={() => copyToClipboard(code.code)}
                    sx={{
                      color: copiedCode === code.code ? "success.main" : "text.secondary",
                      transition: "color 200ms",
                    }}
                  >
                    {copiedCode === code.code
                      ? <CheckIcon fontSize="small" />
                      : <ContentCopyIcon fontSize="small" />}
                  </IconButton>
                }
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
              border: 1,
              borderColor: "divider",
              borderRadius: 1,
            }}
          >
            <InboxIcon sx={{ fontSize: 32, color: "text.disabled", mb: 0.5 }} />
            <Typography variant="body2" color="text.secondary">
              No past codes
            </Typography>
          </Box>
        ) : (
          <List disablePadding sx={{ border: 1, borderColor: "divider", borderRadius: 1 }}>
            {historyCodes.map((code, index) => (
              <ListItem
                key={code.id}
                divider={index < historyCodes.length - 1}
                secondaryAction={
                  <IconButton
                    size="small"
                    disabled={!code.code}
                    onClick={() => copyToClipboard(code.code)}
                    sx={{
                      color: copiedCode === code.code ? "success.main" : "text.secondary",
                      transition: "color 200ms",
                    }}
                  >
                    {copiedCode === code.code
                      ? <CheckIcon fontSize="small" />
                      : <ContentCopyIcon fontSize="small" />}
                  </IconButton>
                }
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
      <Dialog open={confirmOpen} onClose={() => setConfirmOpen(false)}>
        <DialogTitle>Generate another pro bono code?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            You've already generated your pro bono code for {MONTHS[validMonth]} {validYear}.
            Are you sure you want to generate another one?
          </DialogContentText>
          <TextField
            label="Note (optional)"
            placeholder="e.g., Low-income client assistance"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            disabled={generating}
            size="small"
            fullWidth
            sx={{ mt: 2 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmOpen(false)} disabled={generating}>
            No
          </Button>
          <Button
            variant="contained"
            onClick={async () => {
              await generateCode();
              setConfirmOpen(false);
            }}
            disabled={generating}
          >
            {generating ? "Generating…" : "Yes, generate"}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
