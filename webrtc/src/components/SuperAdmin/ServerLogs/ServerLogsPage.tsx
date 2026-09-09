import { useEffect, useState } from "react";
import {
  Box, Card, Chip, MenuItem, Pagination, Select, Stack, Typography,
  useMediaQuery, useTheme,
} from "@mui/material";
import { DataGrid, GridColDef, GridPaginationModel } from "@mui/x-data-grid";
import api from "../../Utils/apiClient";
import { showAlert } from "../../Utils/AlertContext";
import { HostPageHeader } from "../hostChrome";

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

// Mirrors audit_logs_category_check (db/dump.sql) -- keep in sync. A category present in
// the DB constraint but absent from this list is simply unfilterable in the UI, not an
// error, which is how `badge` (040) stayed invisible until it was added here. `session`
// (055) and `attachment` (061) came from two branches that each dropped the other's value
// from the CHECK; migration 065 restores the union this list mirrors. `sla` is retained
// despite its worker being deleted, because historical rows still carry it.
const CATEGORIES = ["all", "auth", "account_admin", "ticket", "sla", "badge", "session", "attachment", "other"];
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
      <Chip
        size="small"
        variant="outlined"
        label={params.value}
        color={SEVERITY_COLOR[params.value as string] ?? "default"}
        sx={{ fontSize: "0.58rem", height: 20, textTransform: "uppercase" }}
      />
    ),
  },
  { field: "actor_role", headerName: "Actor Role", width: 120 },
  { field: "message", headerName: "Message", flex: 1, minWidth: 260 },
];

/**
 * One log entry as a card. The phone path: the grid's six columns are ~1050px of fixed width,
 * so on a phone it could only ever be read by scrolling sideways one column at a time — and
 * `message`, the column that actually says what happened, is the last one.
 *
 * Ordered by what identifies an entry: severity and time first, then what happened, then who.
 */
function LogCard({ item }: { item: AuditLogItem }) {
  return (
    <Card
      elevation={0}
      sx={{ border: "1px solid", borderColor: "divider", borderRadius: 2, p: 1.75 }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", mb: 0.75 }}>
        <Chip
          size="small"
          variant="outlined"
          label={item.severity}
          color={SEVERITY_COLOR[item.severity] ?? "default"}
          sx={{ fontSize: "0.58rem", height: 20, textTransform: "uppercase", flexShrink: 0 }}
        />
        <Typography
          sx={{ fontSize: "0.66rem", color: "text.secondary", fontVariantNumeric: "tabular-nums" }}
        >
          {new Date(item.occurred_at).toLocaleString()}
        </Typography>
      </Box>

      {/* `break-word`, not nowrap: a message is free text and truncating it here would hide the
          only part of the row that explains the event. */}
      <Typography sx={{ fontSize: "0.8rem", mb: 0.75, overflowWrap: "break-word" }}>
        {item.message}
      </Typography>

      <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap", alignItems: "center" }}>
        <Typography
          sx={{
            fontSize: "0.62rem", color: "text.secondary", textTransform: "uppercase",
            letterSpacing: "0.08em",
          }}
        >
          {item.category} · {item.event_type}
        </Typography>
        {item.actor_role && (
          <Chip
            size="small"
            label={item.actor_role}
            sx={{ fontSize: "0.58rem", height: 18, flexShrink: 0 }}
          />
        )}
      </Box>
    </Card>
  );
}

/** MUI DataGrid, same pattern as LawyerScreeningQueuePage.tsx — server-side pagination + filters. */
function ServerLogsPage() {
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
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

  const filterSx = {
    height: 38,
    minWidth: 150,
    bgcolor: "background.paper",
    "& .MuiOutlinedInput-notchedOutline": { borderColor: "divider" },
  };

  return (
    <Box>
      <HostPageHeader
        title="Server logs"
        eyebrow="Audit trail"
        right={
          <Typography sx={{ fontSize: "0.72rem", color: "text.secondary", whiteSpace: "nowrap" }}>
            {rows.length} shown · page {paginationModel.page + 1}
          </Typography>
        }
      />

      <Box sx={{ display: "flex", gap: 1, mb: 2, flexWrap: "wrap" }}>
        <Select size="small" value={category} onChange={(e) => setCategory(e.target.value)} sx={filterSx}>
          {CATEGORIES.map((c) => (
            <MenuItem key={c} value={c} sx={{ fontSize: "0.76rem" }}>
              {c === "all" ? "All categories" : c}
            </MenuItem>
          ))}
        </Select>
        <Select size="small" value={severity} onChange={(e) => setSeverity(e.target.value)} sx={filterSx}>
          {SEVERITIES.map((s) => (
            <MenuItem key={s} value={s} sx={{ fontSize: "0.76rem" }}>
              {s === "all" ? "All severities" : s}
            </MenuItem>
          ))}
        </Select>
      </Box>

      {isPhone ? (
        <Stack spacing={1.25}>
          {loading && (
            <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>
              Loading logs…
            </Typography>
          )}
          {!loading && rows.length === 0 && (
            <Typography sx={{ fontSize: "0.76rem", color: "text.secondary" }}>
              No log entries for this filter.
            </Typography>
          )}
          {rows.map((item) => (
            <LogCard key={item.id} item={item} />
          ))}

          {/* Pagination is server-side with an unknown total, so this offers next/previous
              rather than a page count it cannot know. Disabled forward at a short page, which
              is the only signal available that this is the last one. */}
          {rows.length > 0 && (
            <Pagination
              count={rows.length < paginationModel.pageSize ? paginationModel.page + 1 : paginationModel.page + 2}
              page={paginationModel.page + 1}
              onChange={(_, page) => setPaginationModel((prev) => ({ ...prev, page: page - 1 }))}
              siblingCount={0}
              boundaryCount={1}
              sx={{ alignSelf: "center", mt: 1, "& .MuiPaginationItem-root": { minWidth: 44, height: 44 } }}
            />
          )}
        </Stack>
      ) : (
      <Box
        sx={{
          height: 600,
          bgcolor: "background.paper",
          border: "1px solid",
          borderColor: "divider",
          borderRadius: 2,
          overflow: "hidden",
        }}
      >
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
          sx={{
            border: "none",
            fontSize: "0.72rem",
            // The dark head is the dashboard's table signature; DataGrid paints the header
            // row and each cell separately, so both have to be set.
            "& .MuiDataGrid-columnHeaders, & .MuiDataGrid-columnHeader": {
              bgcolor: "brand.thead",
              color: "brand.onDark",
              borderBottom: "none",
            },
            "& .MuiDataGrid-columnHeaderTitle": {
              fontSize: "0.55rem",
              letterSpacing: "0.16em",
              textTransform: "uppercase",
              fontWeight: 500,
            },
            "& .MuiDataGrid-columnSeparator": { display: "none" },
            "& .MuiDataGrid-cell": { borderColor: "divider" },
            "& .MuiDataGrid-footerContainer": { borderColor: "divider" },
          }}
        />
      </Box>
      )}
    </Box>
  );
}

export default ServerLogsPage;
