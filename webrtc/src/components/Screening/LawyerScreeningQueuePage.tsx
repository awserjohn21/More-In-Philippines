import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Container,
  Divider,
  Stack,
  TextField,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import {
  DataGrid,
  GridColDef,
  GridColumnVisibilityModel,
  GridPaginationModel,
  GridRenderCellParams,
} from "@mui/x-data-grid";
import { extractApiError } from "../Utils/apiClient";
import { resolveDocumentUrl } from "../Utils/documentViewer";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { listScreeningSubmissions, updateScreeningDecision } from "./screeningApi";
import { getAiDisplay, getAiDisplayCompact } from "./aiClassificationDisplay";
import { ScreeningStatus, ScreeningSubmission } from "./types";
import { notifyClient, probonoApprovedDmBody } from "../Utils/notifyMessaging";

type QueueFilter = ScreeningStatus | "all";

const STATUS_FILTERS: Array<{ label: string; value: QueueFilter }> = [
  { label: "Pending", value: "pending" },
  { label: "Approved", value: "approved" },
  { label: "Rejected", value: "rejected" },
  { label: "All", value: "all" },
];

type ChipColor = "default" | "success" | "warning" | "error" | "info";
type FilterButtonColor = "warning" | "success" | "error" | "info";

function getStatusColor(status: ScreeningStatus): ChipColor {
  if (status === "approved") return "success";
  if (status === "rejected") return "error";
  return "warning";
}

function getFilterButtonColor(filter: QueueFilter): FilterButtonColor {
  if (filter === "pending") return "warning";
  if (filter === "approved") return "success";
  if (filter === "rejected") return "error";
  return "info";
}

function getProcessingStateMeta(state: string | null | undefined): {
  label: string;
  color: ChipColor;
  showSpinner: boolean;
} {
  if (state === "running") return { label: "Running", color: "info", showSpinner: true };
  if (state === "completed") return { label: "Completed", color: "success", showSpinner: false };
  if (state === "failed") return { label: "Failed", color: "error", showSpinner: false };
  return { label: "Queued", color: "default", showSpinner: false };
}

function mapAiVariantToChipColor(variant: string): ChipColor {
  if (variant === "success") return "success";
  if (variant === "warning") return "warning";
  if (variant === "danger") return "error";
  if (variant === "info") return "info";
  return "default";
}

/** Lawyer queue page for reviewing Certificate of Indigency submissions. */
export default function LawyerScreeningQueuePage() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const [items, setItems] = useState<ScreeningSubmission[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [openingId, setOpeningId] = useState<number | null>(null);
  const [activeFilter, setActiveFilter] = useState<QueueFilter>("pending");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [notesById, setNotesById] = useState<Record<number, string>>({});
  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({
    page: 0,
    pageSize: 10,
  });

  const columnVisibilityModel = useMemo<GridColumnVisibilityModel>(
    () => ({
      client_id: !isMobile,
      classification_label: !isMobile,
    }),
    [isMobile],
  );

  const loadQueue = async () => {
    try {
      setLoading(true);
      // Fetch all submissions without a status filter so counts are always accurate
      // and filtering is done client-side.
      const data = await listScreeningSubmissions("lawyer");
      setItems(data);
      setNotesById(
        data.reduce<Record<number, string>>((acc, item) => {
          acc[item.id] = item.reviewer_notes ?? "";
          return acc;
        }, {}),
      );
      setError(null);
    } catch (err) {
      const message = extractApiError(err);
      setError(message);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to fetch queue:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, []);

  const filteredItems = useMemo(() => {
    const statusFiltered =
      activeFilter === "all" ? items : items.filter((item) => item.status === activeFilter);

    const query = searchQuery.trim().toLowerCase();
    if (!query) return statusFiltered;

    return statusFiltered.filter((item) => {
      const aiMessage = getAiDisplay(item.classification_label, item.classification_confidence).message;
      const haystack = [
        String(item.id),
        String(item.client_id ?? ""),
        item.status,
        item.processing_state ?? "",
        item.reviewer_notes ?? "",
        aiMessage,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [activeFilter, items, searchQuery]);

  const openDocument = async (submissionId: number, fileKey: string) => {
    setOpeningId(submissionId);
    try {
      const url = await resolveDocumentUrl(fileKey);
      if (!url) {
        showAlert("Unable to fetch document preview URL.", "danger");
        return;
      }
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      const message = extractApiError(err);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to open certificate image:", err);
    } finally {
      setOpeningId(null);
    }
  };

  const decide = async (submissionId: number, status: "approved" | "rejected", reviewerNotes: string) => {
    const actionLabel = status === "approved" ? "Approve" : "Reject";
    const confirmed = await showConfirm(
      `${actionLabel} Submission?`,
      `This will mark the submission as ${status}.`,
      actionLabel,
      "Cancel"
    );

    if (!confirmed) return;

    try {
      setProcessingId(submissionId);
      const updated = await updateScreeningDecision(submissionId, {
        status,
        reviewer_notes: reviewerNotes.trim() || undefined,
      });

      setItems((prev) => prev.map((item) => (item.id === submissionId ? updated : item)));
      setNotesById((prev) => ({
        ...prev,
        [submissionId]: updated.reviewer_notes ?? reviewerNotes,
      }));
      showAlert(`Submission ${status} successfully.`, "success");

      if (status === "approved" && updated.pro_bono_code && updated.client_npub) {
        void notifyClient(updated.client_npub, probonoApprovedDmBody(updated.pro_bono_code));
      }
    } catch (err) {
      const message = extractApiError(err);
      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to update decision:", err);
    } finally {
      setProcessingId(null);
    }
  };

  const counts = useMemo(() => {
    return {
      pending: items.filter((item) => item.status === "pending").length,
      approved: items.filter((item) => item.status === "approved").length,
      rejected: items.filter((item) => item.status === "rejected").length,
      all: items.length,
    };
  }, [items]);

  const columns = useMemo<GridColDef<ScreeningSubmission>[]>(
    () => [
      {
        field: "id",
        headerName: "Submission",
        minWidth: 110,
        flex: 0.45,
        valueFormatter: (value) => `#${value}`,
      },
      {
        field: "client_id",
        headerName: "Client ID",
        minWidth: 110,
        flex: 0.4,
        valueGetter: (_, row) => row.client_id ?? "-",
      },
      {
        field: "created_at",
        headerName: "Created",
        minWidth: 170,
        flex: 0.75,
        valueFormatter: (value: string) => new Date(value).toLocaleString(),
      },
      {
        field: "status",
        headerName: "Status",
        minWidth: 130,
        flex: 0.45,
        renderCell: (params: GridRenderCellParams<ScreeningSubmission, ScreeningStatus>) => (
          <Chip
            size="small"
            color={getStatusColor(params.value ?? "pending")}
            label={params.value ?? "pending"}
            sx={{ textTransform: "capitalize", fontWeight: 600 }}
          />
        ),
      },
      {
        field: "processing_state",
        headerName: "AI State",
        minWidth: 150,
        flex: 0.55,
        renderCell: (params: GridRenderCellParams<ScreeningSubmission, string | null>) => {
          const meta = getProcessingStateMeta(params.value);
          return (
            <Chip
              size="small"
              color={meta.color}
              label={meta.label}
              icon={meta.showSpinner ? <CircularProgress size={14} /> : undefined}
            />
          );
        },
      },
      {
        field: "classification_label",
        headerName: "AI Classification",
        minWidth: 260,
        flex: 1.2,
        sortable: false,
        renderCell: (params: GridRenderCellParams<ScreeningSubmission, string | null>) => {
          const ai = getAiDisplayCompact(params.value, params.row.classification_confidence);
          return (
            <Chip
              size="small"
              color={mapAiVariantToChipColor(ai.variant)}
              label={ai.message}
              variant={ai.variant === "secondary" ? "outlined" : "filled"}
            />
          );
        },
      },
      {
        field: "reviewer_notes",
        headerName: "Reviewer Notes",
        minWidth: 220,
        flex: 1.05,
        sortable: false,
        renderCell: (params: GridRenderCellParams<ScreeningSubmission, string | null>) => {
          const noteValue = notesById[params.row.id] ?? params.row.reviewer_notes ?? "";
          const noteCount = noteValue.length;

          if (params.row.status !== "pending") {
            return (
              <Typography variant="body2" color="text.secondary">
                {params.row.reviewer_notes?.trim() || "No reviewer notes provided."}
              </Typography>
            );
          }

          return (
            <Box sx={{ width: "100%" }} onClick={(event) => event.stopPropagation()}>
              <TextField
                value={noteValue}
                onChange={(event) => {
                  const next = event.target.value;
                  setNotesById((prev) => ({ ...prev, [params.row.id]: next }));
                }}
                onKeyDown={(event) => event.stopPropagation()}
                size="small"
                fullWidth
                multiline
                minRows={1}
                maxRows={3}
                placeholder="Optional decision notes"
                aria-label={`Reviewer notes for submission #${params.row.id}`}
                slotProps={{ htmlInput: { maxLength: 500 } }}
              />
              {noteCount > 0 && (
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                  {noteCount}/500
                </Typography>
              )}
            </Box>
          );
        },
      },
      {
        field: "actions",
        headerName: "Actions",
        minWidth: isMobile ? 180 : 220,
        flex: isMobile ? 0.8 : 1,
        sortable: false,
        filterable: false,
        renderCell: (params: GridRenderCellParams<ScreeningSubmission>) => {
          const rowId = params.row.id;
          const isProcessing = processingId === rowId;
          const isOpening = openingId === rowId;
          const notes = notesById[rowId] ?? params.row.reviewer_notes ?? "";

          return (
            <Stack direction={isMobile ? "column" : "row"} spacing={0.75} sx={{ width: "100%" }}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => openDocument(rowId, params.row.certificate_key)}
                disabled={isOpening || isProcessing}
                aria-label={`Open certificate for submission #${rowId}`}
              >
                {isOpening ? "Opening..." : "Open"}
              </Button>
              {params.row.status === "pending" ? (
                <>
                  <Button
                    size="small"
                    color="success"
                    variant="contained"
                    onClick={() => decide(rowId, "approved", notes)}
                    disabled={isProcessing || isOpening}
                    aria-label={`Approve submission #${rowId}`}
                  >
                    {isProcessing ? "Saving..." : "Approve"}
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    variant="contained"
                    onClick={() => decide(rowId, "rejected", notes)}
                    disabled={isProcessing || isOpening}
                    aria-label={`Reject submission #${rowId}`}
                  >
                    {isProcessing ? "Saving..." : "Reject"}
                  </Button>
                </>
              ) : null}
            </Stack>
          );
        },
      },
    ],
    [isMobile, notesById, openingId, processingId],
  );

  return (
    <Container maxWidth={false} sx={{ py: 4, px: { xs: 2, sm: 3, md: 4 } }}>
      {/* This route is not one of LawyerTopBar's tabs, so the top bar offers no
          way back to the dashboard from here. */}
      <Button
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/admin/dashboard")}
        sx={{ mb: 2, textTransform: "none", color: "text.secondary" }}
      >
        Back to Dashboard
      </Button>

      <Box
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: { xs: "flex-start", md: "center" },
          flexDirection: { xs: "column", md: "row" },
          gap: 2,
          mb: 3,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ mb: 0.5 }}>
            Certificate of Indigency Screening Queue
          </Typography>
          <Typography variant="body2" color="text.secondary">
            AI pre-screening
          </Typography>
        </Box>
        <Button variant="outlined" onClick={loadQueue} disabled={loading}>
          Refresh
        </Button>
      </Box>

      <Box
        sx={{
          p: 2,
          mb: 2,
          border: 1,
          borderColor: "divider",
          borderRadius: 2,
          background: `linear-gradient(180deg, ${alpha(theme.palette.primary.light, 0.08)} 0%, ${alpha(theme.palette.background.paper, 0.9)} 100%)`,
        }}
      >
        {/* Search + filter buttons on one row on desktop (Serial Position Effect — less vertical chrome before the data) */}
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          useFlexGap
          sx={{ flexWrap: "wrap", alignItems: { md: "center" } }}
        >
          <TextField
            size="small"
            label="Search"
            placeholder="Search by submission, client, status, AI result"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            sx={{ flex: { md: 1 }, minWidth: { xs: "100%", md: 300 }, maxWidth: { md: 480 } }}
          />
          <Button
            variant="outlined"
            color="inherit"
            onClick={() => setSearchQuery("")}
            disabled={!searchQuery.trim()}
            sx={{ whiteSpace: "nowrap" }}
          >
            Clear
          </Button>

          {/* Divider between search and filter group on desktop */}
          <Box sx={{ display: { xs: "none", md: "block" }, width: "1px", height: 32, bgcolor: "divider", mx: 0.5 }} />

          {STATUS_FILTERS.map((filter) => {
            const isActive = activeFilter === filter.value;
            const buttonColor = getFilterButtonColor(filter.value);

            return (
              <Button
                key={filter.value}
                variant={isActive ? "contained" : "outlined"}
                color={buttonColor}
                onClick={() => setActiveFilter(filter.value)}
                aria-pressed={isActive}
                startIcon={
                  <Box
                    component="span"
                    sx={{
                      width: 8,
                      height: 8,
                      borderRadius: "50%",
                      backgroundColor: "currentColor",
                    }}
                  />
                }
                sx={{
                  textTransform: "none",
                  fontWeight: isActive ? 700 : 600,
                  borderWidth: isActive ? 2 : 1,
                  boxShadow: isActive ? 1 : 0,
                }}
              >
                {filter.label} ({counts[filter.value]})
              </Button>
            );
          })}
        </Stack>  {/* end combined search + filter row */}
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

      {isPhone ? (
        <Stack spacing={1.25}>
          {loading ? (
            <Box sx={{ py: 4, display: "flex", justifyContent: "center" }}>
              <CircularProgress size={28} />
            </Box>
          ) : (
            filteredItems.map((item) => {
              const ai = getAiDisplay(item.classification_label, item.classification_confidence);
              const processingMeta = getProcessingStateMeta(item.processing_state);
              const isProcessing = processingId === item.id;
              const isOpening = openingId === item.id;
              const noteValue = notesById[item.id] ?? item.reviewer_notes ?? "";
              const noteCount = noteValue.length;

              return (
                <Card key={item.id} variant="outlined" sx={{ borderRadius: 2 }}>
                  <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                    <Stack spacing={1.2}>
                      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, alignItems: "flex-start" }}>
                        <Box>
                          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                            Submission #{item.id}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            Created {new Date(item.created_at).toLocaleString()}
                          </Typography>
                        </Box>
                        <Chip
                          size="small"
                          color={getStatusColor(item.status)}
                          label={item.status}
                          sx={{ textTransform: "capitalize", fontWeight: 600 }}
                        />
                      </Box>

                      <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap" }}>
                        <Chip
                          size="small"
                          color={processingMeta.color}
                          label={processingMeta.label}
                          icon={processingMeta.showSpinner ? <CircularProgress size={14} /> : undefined}
                        />
                        <Chip
                          size="small"
                          color={mapAiVariantToChipColor(ai.variant)}
                          label={ai.message}
                          variant={ai.variant === "secondary" ? "outlined" : "filled"}
                        />
                      </Stack>

                      <Divider />

                      {item.status === "pending" ? (
                        <Box>
                          <TextField
                            value={noteValue}
                            onChange={(event) => {
                              const next = event.target.value;
                              setNotesById((prev) => ({ ...prev, [item.id]: next }));
                            }}
                            size="small"
                            fullWidth
                            multiline
                            minRows={1}
                            maxRows={3}
                            placeholder="Optional decision notes"
                            aria-label={`Reviewer notes for submission #${item.id}`}
                            slotProps={{ htmlInput: { maxLength: 500 } }}
                          />
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            {noteCount}/500
                          </Typography>
                        </Box>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          {item.reviewer_notes?.trim() || "No reviewer notes provided."}
                        </Typography>
                      )}

                      <Stack spacing={0.75}>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => openDocument(item.id, item.certificate_key)}
                          disabled={isOpening || isProcessing}
                          aria-label={`Open certificate for submission #${item.id}`}
                          fullWidth
                        >
                          {isOpening ? "Opening..." : "Open"}
                        </Button>
                        {item.status === "pending" ? (
                          <>
                            <Button
                              size="small"
                              color="success"
                              variant="contained"
                              onClick={() => decide(item.id, "approved", noteValue)}
                              disabled={isProcessing || isOpening}
                              aria-label={`Approve submission #${item.id}`}
                              fullWidth
                            >
                              {isProcessing ? "Saving..." : "Approve"}
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              variant="contained"
                              onClick={() => decide(item.id, "rejected", noteValue)}
                              disabled={isProcessing || isOpening}
                              aria-label={`Reject submission #${item.id}`}
                              fullWidth
                            >
                              {isProcessing ? "Saving..." : "Reject"}
                            </Button>
                          </>
                        ) : null}
                      </Stack>
                    </Stack>
                  </CardContent>
                </Card>
              );
            })
          )}
        </Stack>
      ) : (
        <DataGrid
          autoHeight
          rows={filteredItems}
          columns={columns}
          loading={loading}
          disableRowSelectionOnClick
          getRowHeight={() => "auto"}
          pageSizeOptions={[10, 25, 50]}
          paginationModel={paginationModel}
          onPaginationModelChange={setPaginationModel}
          columnVisibilityModel={columnVisibilityModel}
          showToolbar
          slotProps={{
            toolbar: {
              showQuickFilter: true,
              quickFilterProps: {
                debounceMs: 300,
                slotProps: {
                  root: {
                    placeholder: "Quick filter table...",
                  },
                },
              },
              sx: {
                px: 1,
                py: 0.75,
                borderBottom: 1,
                borderColor: "divider",
                backgroundColor: alpha(theme.palette.background.default, 0.55),
              },
            },
          }}
          initialState={{
            sorting: {
              sortModel: [{ field: "created_at", sort: "desc" }],
            },
          }}
          sx={{
            borderRadius: 2,
            overflow: "hidden",
            "& .MuiDataGrid-columnHeaders": {
              backgroundColor: alpha(theme.palette.primary.main, 0.06),
            },
            "& .MuiDataGrid-cell": {
              py: 1,
              alignItems: "flex-start",
            },
          }}
        />
      )}

      {!loading && filteredItems.length === 0 && (
        <Alert severity="info" sx={{ mt: 2 }}>
          No submissions found for this filter.
        </Alert>
      )}
    </Container>
  );
}
