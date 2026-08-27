import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, MenuItem, Select,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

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

/**
 * Super Admin ("Host") account provisioning: create Tech Admin / Paralegal invites and
 * hand the generated link to the new hire out-of-band. The raw token is shown here once,
 * embedded in the link, and is never retrievable again afterward.
 */
function CreateInvitePage() {
  const [invitedRole, setInvitedRole] = useState("paralegal");
  const [fullName, setFullName] = useState("");
  const [department, setDepartment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastLink, setLastLink] = useState<string | null>(null);
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(false);

  const loadInvites = async () => {
    setLoadingInvites(true);
    try {
      const resp = await api.get<InviteItem[]>("/api/superadmin/invites");
      setInvites(resp.data);
    } catch (err) {
      console.error("[CreateInvitePage] failed to load invites:", err);
    } finally {
      setLoadingInvites(false);
    }
  };

  useEffect(() => {
    loadInvites();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setLastLink(null);
    try {
      const resp = await api.post("/api/superadmin/invites", {
        invited_role: invitedRole,
        full_name: fullName,
        department: department || undefined,
      });
      setLastLink(resp.data.invite_link);
      setFullName("");
      setDepartment("");
      showAlert("Invite created", "success");
      loadInvites();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (id: number) => {
    try {
      await api.post(`/api/superadmin/invites/${id}/revoke`);
      showAlert("Invite revoked", "success");
      loadInvites();
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    }
  };

  const copy = (text: string) => {
    navigator.clipboard.writeText(text);
    showAlert("Copied to clipboard!", "success");
  };

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>
        Account Invites
      </Typography>

      <Card sx={{ p: 3, mb: 3 }} component="form" onSubmit={handleCreate}>
        <Stack spacing={2} sx={{ maxWidth: 420 }}>
          {/* Paralegal is the only invitable persona since the Tech Admin role was removed
              (issue #272 / AD-100). Kept as a Select rather than hardcoded so a future
              invite-created persona is a one-line addition here. */}
          <Select value={invitedRole} onChange={(e) => setInvitedRole(e.target.value)} size="small">
            <MenuItem value="paralegal">Paralegal</MenuItem>
          </Select>
          <TextField label="Full Name" required value={fullName} onChange={(e) => setFullName(e.target.value)} />
          <TextField label="Department (optional)" value={department} onChange={(e) => setDepartment(e.target.value)} />
          {error && <Alert severity="error">{error}</Alert>}
          <Button
            type="submit"
            variant="contained"
            disabled={submitting}
            startIcon={submitting ? <CircularProgress size={18} color="inherit" /> : undefined}
          >
            {submitting ? "Creating…" : "Create Invite"}
          </Button>
          {lastLink && (
            <Alert severity="success" onClick={() => copy(lastLink)} sx={{ cursor: "pointer", wordBreak: "break-all" }}>
              {lastLink} (click to copy)
            </Alert>
          )}
        </Stack>
      </Card>

      <Typography variant="h6" sx={{ mb: 1 }}>Outstanding Invites</Typography>
      {loadingInvites ? (
        <CircularProgress size={24} />
      ) : (
        // Six columns of `size="small"` cells are ~192px of padding alone, so this runs
        // well past a phone viewport. Its sibling lists (PendingLawyersList,
        // PendingScreeningsList) already wrap theirs; this one was the outlier and pushed
        // the whole page sideways instead of scrolling itself.
        <TableContainer sx={{ overflowX: "auto" }}>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Role</TableCell>
              <TableCell>Name</TableCell>
              <TableCell>Department</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Expires</TableCell>
              <TableCell>Action</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {invites.map((inv) => (
              <TableRow key={inv.id}>
                <TableCell>{inv.invited_role}</TableCell>
                <TableCell>{inv.full_name}</TableCell>
                <TableCell>{inv.department ?? "—"}</TableCell>
                <TableCell>
                  <Chip size="small" label={inv.status} color={STATUS_COLOR[inv.status] ?? "default"} />
                </TableCell>
                <TableCell>{new Date(inv.expires_at).toLocaleString()}</TableCell>
                <TableCell>
                  {inv.status === "pending" && (
                    <Button size="small" color="error" onClick={() => handleRevoke(inv.id)}>
                      Revoke
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </TableContainer>
      )}
    </Box>
  );
}

export default CreateInvitePage;
