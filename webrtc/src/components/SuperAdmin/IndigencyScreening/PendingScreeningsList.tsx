import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Box, Typography, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, Chip, Button, Alert,
  ToggleButtonGroup, ToggleButton,
  Skeleton, Card, CardContent, useTheme, useMediaQuery,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import AssignmentIcon from "@mui/icons-material/Assignment";
import api from "../../Utils/apiClient";

/** If value is a raw npub (no name on file), abbreviate it for display. */
function formatLawyerName(value: string | null): string {
  if (!value) return "—";
  if (value.startsWith("npub1") && value.length > 20) {
    return `${value.slice(0, 10)}…${value.slice(-6)}`;
  }
  return value;
}

interface ScreeningItem {
  id: number;
  client_id: number;
  lawyer_id: number;
  lawyer_name: string | null;
  status: string;
  reviewer_notes: string | null;
  created_at: string | null;
  updated_at: string | null;
  classification_label: string | null;
  classification_confidence: number | null;
  processing_state: string | null;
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
  if (l.includes("approve") || l.includes("compliant") || l.includes("genuine")) return "success";
  if (l.includes("reject") || l.includes("non") || l.includes("fake")) return "error";
  return "warning";
}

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
          <TableCell><Skeleton variant="text" width={40} /></TableCell>
          <TableCell><Skeleton variant="text" width={60} /></TableCell>
          <TableCell><Skeleton variant="text" width={60} /></TableCell>
          <TableCell><Skeleton variant="text" width="70%" /></TableCell>
          <TableCell><Skeleton variant="text" width={48} /></TableCell>
          <TableCell><Skeleton variant="rounded" width={72} height={24} /></TableCell>
          <TableCell><Skeleton variant="text" width={80} /></TableCell>
          <TableCell><Skeleton variant="text" width={64} /></TableCell>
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
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
              <Box>
                <Skeleton variant="text" width={80} />
                <Skeleton variant="text" width={120} />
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

function PendingScreeningsList() {
  const [screenings, setScreenings] = useState<ScreeningItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));

  useEffect(() => {
    api
      .get("/api/superadmin/screenings")
      .then((r) => setScreenings(r.data))
      .catch((e) => setError(e.response?.data?.error || "Failed to load screenings"))
      .finally(() => setLoading(false));
  }, []);

  const counts = {
    all:      screenings.length,
    pending:  screenings.filter((s) => s.status === "pending").length,
    approved: screenings.filter((s) => s.status === "approved").length,
    rejected: screenings.filter((s) => s.status === "rejected").length,
  };

  const visible = filter === "all" ? screenings : screenings.filter((s) => s.status === filter);

  const tableHead = (
    <TableHead>
      <TableRow sx={{ bgcolor: "grey.100" }}>
        <TableCell><strong>ID</strong></TableCell>
        <TableCell><strong>Client ID</strong></TableCell>
        <TableCell><strong>Assigned Lawyer</strong></TableCell>
        <TableCell><strong>AI Label</strong></TableCell>
        <TableCell><strong>Confidence</strong></TableCell>
        <TableCell><strong>Status</strong></TableCell>
        <TableCell><strong>Submitted</strong></TableCell>
        <TableCell />
      </TableRow>
    </TableHead>
  );

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: "bold", mb: 3 }}>
        Certificate of Indigency Screenings
      </Typography>

      {error && <Alert severity="error" sx={{ mb: 3 }}>{error}</Alert>}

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

      {/* Empty state */}
      {!loading && !error && visible.length === 0 && (
        <Box sx={{ textAlign: "center", py: 8 }}>
          <AssignmentIcon sx={{ fontSize: 56, mb: 1.5, color: "text.disabled" }} />
          <Typography variant="h6" color="text.secondary">
            No {filter === "all" ? "" : filter} screenings
          </Typography>
          <Typography variant="body2" color="text.disabled" sx={{ mt: 0.5 }}>
            {filter === "pending"
              ? "All caught up — no screenings awaiting review."
              : `No ${filter === "all" ? "" : filter} screenings to display.`}
          </Typography>
        </Box>
      )}

      {/* Mobile card list */}
      {isMobile && !loading && visible.length > 0 && (
        <Box>
          {visible.map((s) => (
            <Card key={s.id} sx={{ mb: 2, boxShadow: "0 2px 8px rgba(0,0,0,0.06)" }}>
              <CardContent sx={{ pb: "12px !important" }}>
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", mb: 1 }}>
                  <Box>
                    <Typography variant="subtitle2" sx={{ fontWeight: 600 }}>
                      #{s.id}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Client {s.client_id} · {formatLawyerName(s.lawyer_name)}
                    </Typography>
                  </Box>
                  {statusChip(s.status)}
                </Box>

                {s.classification_label && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
                    <Chip label={s.classification_label} size="small" color={classificationColor(s.classification_label)} />
                    {s.classification_confidence != null && (
                      <Typography variant="caption" color="text.secondary">
                        {(s.classification_confidence * 100).toFixed(1)}%
                      </Typography>
                    )}
                  </Box>
                )}

                {s.reviewer_notes && (
                  <Typography variant="caption" color="text.secondary" sx={{ fontStyle: "italic", display: "block", mb: 1 }}>
                    {s.reviewer_notes}
                  </Typography>
                )}

                <Button
                  fullWidth
                  size="small"
                  variant={s.status === "pending" ? "outlined" : "text"}
                  onClick={() => navigate(`/superadmin/screenings/${s.id}`)}
                  sx={{ mt: 1 }}
                >
                  {s.status === "pending" ? "Review" : "View"}
                </Button>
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
              {visible.map((s) => (
                <TableRow key={s.id} hover>
                  <TableCell sx={{ fontFamily: "monospace", fontWeight: 600 }}>#{s.id}</TableCell>
                  <TableCell>{s.client_id}</TableCell>
                  <TableCell>{formatLawyerName(s.lawyer_name)}</TableCell>
                  <TableCell>
                    {s.classification_label ? (
                      <Chip label={s.classification_label} size="small" color={classificationColor(s.classification_label)} />
                    ) : "—"}
                  </TableCell>
                  <TableCell>
                    {s.classification_confidence != null
                      ? `${(s.classification_confidence * 100).toFixed(1)}%`
                      : "—"}
                  </TableCell>
                  <TableCell>{statusChip(s.status)}</TableCell>
                  <TableCell sx={{ fontSize: "0.8rem", whiteSpace: "nowrap" }}>
                    {s.created_at ? new Date(s.created_at).toLocaleDateString() : "—"}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="small"
                      variant={s.status === "pending" ? "outlined" : "text"}
                      onClick={() => navigate(`/superadmin/screenings/${s.id}`)}
                    >
                      {s.status === "pending" ? "Review" : "View"}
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

export default PendingScreeningsList;
