import { useEffect, useState } from "react";
import { Box, Chip, MenuItem, Select, Stack, Typography } from "@mui/material";
import { DataGrid, GridColDef, GridPaginationModel } from "@mui/x-data-grid";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";

interface AuditLogItem {
  id: number;
  occurred_at: string;
  category: string;
  event_type: string;
  severity: string;
  actor_user_id: number | null;
  actor_npub: string | null;
  actor_role: string | null;
  message: string;
  details: Record<string, unknown> | null;
}

// Must cover every value in audit_logs' category CHECK constraint — a category missing
// here is written to the DB but unreachable from this filter, which is how `badge` (added
// by migration 040) stayed invisible until now. `sla` is retained despite its worker being
// deleted, because historical rows still carry it.
const CATEGORIES = ["all", "auth", "account_admin", "ticket", "sla", "badge", "session", "other"];
const SEVERITIES = ["all", "debug", "info", "warning", "error", "critical"];

const SEVERITY_COLOR: Record<string, "default" | "info" | "warning" | "error"> = {
  debug: "default",
  info: "info",
  warning: "warning",
  error: "error",
  critical: "error",
};

const columns: GridColDef<AuditLogItem>[] = [
  { field: "occurred_at", headerName: "Time", width: 190, valueFormatter: (v) => new Date(v as string).toLocaleString() },
  { field: "category", headerName: "Category", width: 130 },
  { field: "event_type", headerName: "Event", width: 240 },
  {
    field: "severity",
    headerName: "Severity",
    width: 110,
    renderCell: (params) => (
      <Chip size="small" label={params.value} color={SEVERITY_COLOR[params.value as string] ?? "default"} />
    ),
  },
  { field: "actor_role", headerName: "Actor Role", width: 120 },
  { field: "message", headerName: "Message", flex: 1, minWidth: 260 },
];

/** MUI DataGrid, same pattern as LawyerScreeningQueuePage.tsx — server-side pagination + filters. */
function ServerLogsPage() {
  const [rows, setRows] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({ page: 0, pageSize: 50 });

  useEffect(() => {
    const fetchLogs = async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (category !== "all") params.set("category", category);
        if (severity !== "all") params.set("severity", severity);
        params.set("limit", String(paginationModel.pageSize));
        params.set("offset", String(paginationModel.page * paginationModel.pageSize));

        const resp = await api.get<AuditLogItem[]>(`/api/audit_logs?${params.toString()}`);
        setRows(resp.data);
      } catch (err) {
        console.error("[ServerLogsPage] failed to load audit logs:", err);
        showAlert("Could not load server logs. Please refresh to try again.", "warning");
      } finally {
        setLoading(false);
      }
    };
    fetchLogs();
  }, [category, severity, paginationModel]);

  return (
    <Box>
      <Typography variant="h5" sx={{ fontWeight: 700, mb: 2 }}>
        Server Logs
      </Typography>
      <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
        <Select size="small" value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATEGORIES.map((c) => (
            <MenuItem key={c} value={c}>{c}</MenuItem>
          ))}
        </Select>
        <Select size="small" value={severity} onChange={(e) => setSeverity(e.target.value)}>
          {SEVERITIES.map((s) => (
            <MenuItem key={s} value={s}>{s}</MenuItem>
          ))}
        </Select>
      </Stack>
      <Box sx={{ height: 600, bgcolor: "background.paper" }}>
        <DataGrid
          rows={rows}
          columns={columns}
          loading={loading}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          paginationMode="server"
          pageSizeOptions={[25, 50, 100]}
          rowCount={-1}
          disableRowSelectionOnClick
        />
      </Box>
    </Box>
  );
}

export default ServerLogsPage;
