import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, Chip, CircularProgress, MenuItem, Select,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from "@mui/material";
import api, { extractApiError } from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader, Pager, SectionRule } from "../hostChrome";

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
  const [invites, setInvites] = useState<InviteItem[]>([]);
  const [loadingInvites, setLoadingInvites] = useState(false);
  const [page, setPage] = useState(0);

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

  const pageCount = Math.max(1, Math.ceil(invites.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const pageRows = invites.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);
  const rangeStart = invites.length === 0 ? 0 : safePage * PAGE_SIZE + 1;
  const rangeEnd = safePage * PAGE_SIZE + pageRows.length;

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

      <SectionRule
        label="Outstanding invites"
        right={
          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <Typography sx={{ fontSize: "0.66rem", color: "text.secondary", whiteSpace: "nowrap" }}>
              {rangeStart}–{rangeEnd} of {invites.length}
            </Typography>
            <Pager page={safePage} pageCount={pageCount} onChange={setPage} />
          </Box>
        }
      />

      {loadingInvites ? (
        <CircularProgress size={24} />
      ) : invites.length === 0 ? (
        <Typography variant="body2" color="text.secondary">No invites yet.</Typography>
      ) : (
        <TableContainer component={Card} sx={{ overflowX: "auto" }}>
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
              {pageRows.map((inv) => (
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
      )}
    </Box>
  );
}

export default CreateInvitePage;
