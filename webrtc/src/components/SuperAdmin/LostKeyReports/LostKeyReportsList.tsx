import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert, Box, Button, Chip, Skeleton, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Paper, ToggleButton, ToggleButtonGroup, Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import { extractApiError } from "../../Utils/apiClient";
import { HostPageHeader } from "../hostChrome";
import {
  fetchLostKeyReports, LOST_KEYS_PATH, LostKeyFilter, LostKeyReportItem, shortNpub, STATUS_LABEL, statusColor,
} from "./lostKeyReportsApi";

const FILTERS: { key: LostKeyFilter; label: string }[] = [
  { key: "pending", label: "Pending" },
  { key: "approved", label: "Approved" },
  { key: "declined", label: "Declined" },
];

/** The Host/paralegal queue of lawyers' lost-key reports, filtered by review outcome. */
export default function LostKeyReportsList() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<LostKeyFilter>("pending");
  const [rows, setRows] = useState<LostKeyReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchLostKeyReports(filter)
      .then((r) => { if (!cancelled) setRows(r); })
      .catch((e) => { if (!cancelled) setError(extractApiError(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [filter]);

  return (
    <Box>
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/superadmin/lawyers")}
        sx={{ mb: 2, textTransform: "none", ml: -1 }}
      >
        Back to applications
      </Button>
      <HostPageHeader title="Lost-key reports" eyebrow="Lawyer key review" />

      <ToggleButtonGroup
        value={filter}
        exclusive
        onChange={(_, v) => { if (v) setFilter(v); }}
        size="small"
        sx={{
          mb: 2, gap: 1, flexWrap: "wrap",
          "& .MuiToggleButtonGroup-grouped": { borderRadius: "40px !important", border: "1px solid !important", mx: 0 },
        }}
      >
        {FILTERS.map(({ key, label }) => (
          <ToggleButton key={key} value={key} sx={{ textTransform: "none", px: 2 }}>
            {label}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {loading ? (
        <Skeleton variant="rounded" height={160} />
      ) : rows.length === 0 ? (
        <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
          No {filter === "approved" ? "approved" : filter} reports.
        </Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Lawyer</TableCell>
                <TableCell>Reported key</TableCell>
                <TableCell>Reported</TableCell>
                <TableCell>Status</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} hover>
                  <TableCell>{r.lawyer_name ?? shortNpub(r.current_npub)}</TableCell>
                  <TableCell title={r.reported_npub}>{shortNpub(r.reported_npub)}</TableCell>
                  <TableCell>{new Date(r.reported_at).toLocaleString()}</TableCell>
                  <TableCell>
                    <Chip size="small" label={STATUS_LABEL[r.status]} color={statusColor(r.status)} />
                  </TableCell>
                  <TableCell align="right">
                    <Button
                      size="small"
                      sx={{ textTransform: "none" }}
                      onClick={() => navigate(`${LOST_KEYS_PATH}/${r.id}`)}
                    >
                      Review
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
