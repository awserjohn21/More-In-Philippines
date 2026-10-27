import { useId, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, Drawer, TextField, Typography,
  useMediaQuery, useTheme,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

interface CreatedInvite {
  invite_link: string;
  expires_at: string;
}

const BUTTON_SX = { textTransform: "none", minHeight: 44, px: 2.5 } as const;

/**
 * The form, then the link. Lives only while the dialog is open, so every opening starts on an
 * empty form and a link from the previous invite is never shown again.
 */
function InviteDialogBody({
  titleId, onCreated, onClose,
}: { titleId: string; onCreated: () => void; onClose: (createdFor?: string) => void }) {
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<(CreatedInvite & { name: string }) | null>(null);
  const [copied, setCopied] = useState(false);

  const name = fullName.trim();

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name) return;
    setSubmitting(true);
    setError(null);
    try {
      const resp = await api.post<CreatedInvite>("/api/host/invites", {
        // Paralegal is the only invitable persona since the Tech Admin role was removed
        // (issue #272 / AD-100).
        invited_role: "paralegal",
        full_name: name,
        department: department.trim() || undefined,
      });
      setCreated({ ...resp.data, name });
      onCreated();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const copy = (link: string) => {
    // The clipboard API is missing outside a secure context, such as a LAN address over http.
    Promise.resolve(navigator.clipboard?.writeText(link))
      .then(() => setCopied(true))
      .catch(() => showAlert("Couldn't copy. Select the link and copy it by hand.", "warning"));
  };

  return (
    <Box sx={{ p: { xs: 2.5, sm: 3 }, display: "flex", flexDirection: "column", gap: 2 }}>
      <Typography id={titleId} component="h2" sx={{ fontFamily: '"Cormorant Garamond", Georgia, serif', fontSize: "1.6rem" }}>
        Invite a paralegal
      </Typography>

      {created ? (
        <>
          <Typography variant="body2">
            Send this link to {created.name}. It's shown only once.
          </Typography>
          <Box sx={{ display: "flex", gap: 1, flexDirection: { xs: "column", sm: "row" } }}>
            <TextField
              value={created.invite_link}
              size="small"
              fullWidth
              slotProps={{ htmlInput: { readOnly: true, "aria-label": "Invite link" } }}
              onFocus={(e) => e.target.select()}
            />
            <Button variant="contained" onClick={() => copy(created.invite_link)} sx={{ ...BUTTON_SX, whiteSpace: "nowrap" }}>
              {copied ? "Copied" : "Copy link"}
            </Button>
          </Box>
          <Typography variant="caption" color="text.secondary">
            It works once and expires {new Date(created.expires_at).toLocaleString(undefined, {
              day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
            })}.
          </Typography>
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
            <Button variant="outlined" onClick={() => onClose(created.name)} sx={{ ...BUTTON_SX, width: { xs: "100%", sm: "auto" } }}>
              Done
            </Button>
          </Box>
        </>
      ) : (
        <Box component="form" onSubmit={create} sx={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <TextField
            label="Full name"
            required
            autoFocus
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
          <TextField
            label="Department (optional)"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
          />
          <Typography variant="caption" color="text.secondary">
            You'll get a link to send them. It works only once.
          </Typography>
          {error && <Alert severity="error">{error}</Alert>}
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "auto auto" }, justifyContent: { sm: "end" }, gap: 1 }}>
            <Button variant="outlined" onClick={() => onClose()} sx={BUTTON_SX}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={!name || submitting}
              startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
              sx={BUTTON_SX}
            >
              {submitting ? "Creating…" : "Create invite"}
            </Button>
          </Box>
        </Box>
      )}
    </Box>
  );
}

/**
 * Creates a paralegal invite and shows its link once; the raw token is never retrievable again.
 * A centred dialog on a desktop, a bottom sheet on a phone. `onClose` gets the invitee's name when
 * an invite was created, so the page can say so.
 */
function InviteDialog({
  open, onCreated, onClose,
}: { open: boolean; onCreated: () => void; onClose: (createdFor?: string) => void }) {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const titleId = useId();
  const [linkShowing, setLinkShowing] = useState(false);
  const created = () => {
    setLinkShowing(true);
    onCreated();
  };
  const close = (createdFor?: string) => {
    setLinkShowing(false);
    onClose(createdFor);
  };
  // The link is shown only once, so a stray click outside or Escape must not throw it away.
  const dismiss = () => {
    if (!linkShowing) close();
  };
  const body = <InviteDialogBody titleId={titleId} onCreated={created} onClose={close} />;

  if (isPhone) {
    return (
      <Drawer
        anchor="bottom"
        open={open}
        onClose={dismiss}
        slotProps={{ paper: { "aria-labelledby": titleId, sx: { borderRadius: "16px 16px 0 0" } } }}
      >
        {open && body}
      </Drawer>
    );
  }
  return (
    <Dialog open={open} onClose={dismiss} aria-labelledby={titleId} fullWidth maxWidth="sm">
      {open && body}
    </Dialog>
  );
}

export default InviteDialog;
