import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Chip, Button, CircularProgress, Alert,
  ToggleButtonGroup, ToggleButton, Tooltip, IconButton, Avatar,
} from "@mui/material";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import api from "../../Utils/apiClient";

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

function PendingLawyersList() {
  const [lawyers, setLawyers] = useState<LawyerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const navigate = useNavigate();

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

  if (loading) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", mt: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: "bold", mb: 3 }}>
        Lawyer Applications
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}

      <ToggleButtonGroup
        value={filter}
        exclusive
        onChange={(_, v) => v && setFilter(v)}
        size="small"
        sx={{ mb: 2, gap: 1, "& .MuiToggleButtonGroup-grouped": { borderRadius: "20px !important", border: "1px solid !important", mx: 0 } }}
      >
        {(
          [
            { key: "all",      label: "All",      color: "#1565c0", bg: "#e3f2fd" },
            { key: "pending",  label: "Pending",  color: "#e65100", bg: "#fff3e0" },
            { key: "approved", label: "Approved", color: "#2e7d32", bg: "#e8f5e9" },
            { key: "rejected", label: "Rejected", color: "#c62828", bg: "#ffebee" },
          ] as { key: StatusFilter; label: string; color: string; bg: string }[]
        ).map(({ key, label, color, bg }) => (
          <ToggleButton
            key={key}
            value={key}
            sx={{
              textTransform: "capitalize",
              px: 2,
              fontWeight: 600,
              fontSize: "0.8rem",
              borderColor: `${color} !important`,
              color: filter === key ? "#fff" : color,
              bgcolor: filter === key ? `${color} !important` : "transparent",
              "&:hover": { bgcolor: filter === key ? color : bg },
            }}
          >
            {label}&nbsp;
            <Box
              component="span"
              sx={{
                fontSize: "0.72rem",
                fontWeight: 400,
                opacity: 0.85,
              }}
            >
              ({counts[key]})
            </Box>
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      {!error && visible.length === 0 && (
        <Alert severity="info">No {filter === "all" ? "" : filter} applications.</Alert>
      )}

      {visible.length > 0 && (
        <TableContainer component={Paper} elevation={0} sx={{ border: "1px solid", borderColor: "divider" }}>
          <Table size="small">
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
                <TableCell><strong>Feedback</strong></TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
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
                    <Button
                      size="small"
                      variant={l.approval_status === "pending" ? "outlined" : "text"}
                      onClick={() => navigate(`/superadmin/lawyers/${encodeURIComponent(l.npub)}`)}
                    >
                      {l.approval_status === "pending" ? "Review" : "View"}
                    </Button>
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

export default PendingLawyersList;
