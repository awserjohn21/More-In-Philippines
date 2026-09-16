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
  Tooltip,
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
import { extractApiError, extractApiErrorCode } from "../Utils/apiClient";
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { resolveDocumentUrl } from "../Utils/documentViewer";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { notifyClient, probonoApprovedDmBody } from "../Utils/notifyMessaging";
import { HostPageHeader, SoftChip } from "../SuperAdmin/hostChrome";
import {
  decideLegacyApproval,
  listLegacyApprovals,
  listScreeningSubmissions,
  updateScreeningDecision,
} from "./screeningApi";
import { getAiDisplay, getAiDisplayCompact } from "./aiClassificationDisplay";
import SubmittedFormDialog from "./SubmittedFormDialog";
import { renderAnnexB1, annexB1FileName } from "./annexB1";
import { downloadBlob } from "../Utils/downloadFile";
import { buildQueue, QueueRow } from "./queueRows";
import { ScreeningStatus } from "./types";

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

/**
 * Best available name for the applicant, in descending order of usefulness: their Nostr
 * profile name, then a truncated npub, then the numeric id. Legacy rows have none of these —
 * `approval` records no client at all.
 */
function applicantLabel(row: QueueRow, namesByNpub: Record<string, string>): string {
  if (row.source === "legacy_approval") return "—";
  if (row.clientNpub) {
    const resolved = namesByNpub[row.clientNpub];
    if (resolved) return resolved;
    return `${row.clientNpub.slice(0, 12)}…`;
  }
  return row.clientId != null ? `Client #${row.clientId}` : "—";
}

/** Label for the Type column. `hasForm` is what distinguishes the two submission kinds. */
function typeChip(row: QueueRow) {
  if (row.source === "legacy_approval") return <SoftChip label="Legacy pro bono" tone="caution" />;
  if (row.hasForm) return <SoftChip label="Pro-bono application" tone="sage" />;
  return <SoftChip label="Certificate of indigency" tone="default" />;
}

/** One button per document — a legacy request carries up to two. */
function DocumentButtons({
  row,
  fullWidth,
  busy,
  opening,
  onOpen,
}: {
  row: QueueRow;
  fullWidth: boolean;
  busy: boolean;
  opening: boolean;
  onOpen: (row: QueueRow, fileKey: string) => void;
}) {
  if (row.documentKeys.length === 0) {
    return (
      <Typography variant="caption" color="text.secondary">
        No document attached
      </Typography>
    );
  }

  const many = row.documentKeys.length > 1;
  return (
    <>
      {row.documentKeys.map((fileKey, index) => (
        <Button
          key={fileKey}
          size="small"
          variant="outlined"
          fullWidth={fullWidth}
          onClick={() => onOpen(row, fileKey)}
          disabled={busy}
          aria-label={
            many
              ? `Open document ${index + 1} for request #${row.id}`
              : `Open document for request #${row.id}`
          }
        >
          {opening ? "Opening..." : many ? `Doc ${index + 1}` : "Open"}
        </Button>
      ))}
    </>
  );
}

/**
 * The lawyer's eligibility inbox: certificate-of-indigency submissions and legacy pro-bono
 * requests in one queue. Merged from the former `/lawyer/screening` and `/admin/approvals`
 * pages, which asked the same question against two tables. Row shapes reconcile in `queueRows.ts`.
 */
export default function LawyerScreeningQueuePage() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));

  const [items, setItems] = useState<QueueRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  // Set only by a 409 NO_PROBONO_CODE_AVAILABLE — a blocked approval the lawyer can unblock
  // themselves, so it gets a persistent banner rather than a toast that scrolls away.
  const [codeShortage, setCodeShortage] = useState<string | null>(null);
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  // The row whose application form is open for reading. Held by key, not by value, so a
  // refresh behind the dialog shows the reloaded row instead of a stale copy of it.
  const [formKey, setFormKey] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<QueueFilter>("pending");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [notesByKey, setNotesByKey] = useState<Record<string, string>>({});
  const [namesByNpub, setNamesByNpub] = useState<Record<string, string>>({});
  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({
    page: 0,
    pageSize: 10,
  });

  const columnVisibilityModel = useMemo<GridColumnVisibilityModel>(
    () => ({
      applicant: !isMobile,
      aiLabel: !isMobile,
    }),
    [isMobile],
  );

  const loadQueue = async () => {
    try {
      setLoading(true);
      // Settled, not all-or-nothing: one source failing must not empty the whole queue.
      const [submissionsResult, approvalsResult] = await Promise.allSettled([
        listScreeningSubmissions("lawyer"),
        listLegacyApprovals(),
      ]);

      const submissions = submissionsResult.status === "fulfilled" ? submissionsResult.value : [];
      const approvals = approvalsResult.status === "fulfilled" ? approvalsResult.value : [];
      const rows = buildQueue(submissions, approvals);

      setItems(rows);
      setNotesByKey(
        rows.reduce<Record<string, string>>((acc, row) => {
          acc[row.key] = row.reviewerNotes ?? "";
          return acc;
        }, {}),
      );

      if (submissionsResult.status === "rejected" && approvalsResult.status === "rejected") {
        const message = extractApiError(submissionsResult.reason);
        setError(message);
        showAlert(message, "danger");
        console.error("[LawyerScreeningQueuePage] both queue sources failed:", submissionsResult.reason);
      } else if (submissionsResult.status === "rejected") {
        setError("Certificate submissions could not be loaded. Legacy requests are shown below.");
        console.error("[LawyerScreeningQueuePage] submissions failed:", submissionsResult.reason);
      } else if (approvalsResult.status === "rejected") {
        setError("Legacy pro-bono requests could not be loaded. Submissions are shown below.");
        console.error("[LawyerScreeningQueuePage] legacy approvals failed:", approvalsResult.reason);
      } else {
        setError(null);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
  }, []);

  // Names live on Nostr, not in our DB (`users` has no name column), so they resolve
  // client-side after the rows land. Deduped by npub, and each lookup fails independently so
  // one unreachable relay cannot blank every name.
  useEffect(() => {
    const npubs = Array.from(
      new Set(items.map((row) => row.clientNpub).filter((npub): npub is string => !!npub)),
    ).filter((npub) => !(npub in namesByNpub));
    if (npubs.length === 0) return;

    let mounted = true;
    (async () => {
      const resolved = await Promise.all(
        npubs.map(async (npub) => {
          const meta = (await fetchMetadata(convertToHex(npub) as string).catch(() => null)) as
            | { display_name?: string; name?: string }
            | null;
          return [npub, meta?.display_name || meta?.name || ""] as const;
        }),
      );
      if (!mounted) return;
      setNamesByNpub((prev) => {
        const next = { ...prev };
        for (const [npub, name] of resolved) if (name) next[npub] = name;
        return next;
      });
    })();
    return () => {
      mounted = false;
    };
    // `namesByNpub` is intentionally not a dependency: it is written by this effect, and
    // reading it here only serves to skip npubs already resolved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);

  const filteredItems = useMemo(() => {
    const statusFiltered =
      activeFilter === "all" ? items : items.filter((item) => item.status === activeFilter);

    const query = searchQuery.trim().toLowerCase();
    if (!query) return statusFiltered;

    return statusFiltered.filter((item) => {
      const aiMessage = getAiDisplay(item.aiLabel, item.aiConfidence).message;
      const haystack = [
        String(item.id),
        applicantLabel(item, namesByNpub),
        item.source === "legacy_approval" ? "legacy pro bono" : "certificate of indigency",
        item.status,
        item.processingState ?? "",
        item.reviewerNotes ?? "",
        aiMessage,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [activeFilter, items, searchQuery, namesByNpub]);

  const openDocument = async (row: QueueRow, fileKey: string) => {
    setOpeningKey(row.key);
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
      console.error("[LawyerScreeningQueuePage] failed to open document:", err);
    } finally {
      setOpeningKey(null);
    }
  };

  /**
   * Annex "B-1" — the lawyer's own certification, produced once they have accepted the
   * application. A download to print and sign, not an in-app form: it needs their Bar Roll
   * Number, which the app does not hold, and it is their signature on it either way.
   *
   * Pre-filled from what the submission already carries, so only the Roll Number, signature
   * and date are left in pen.
   */
  const downloadAnnexB1 = async (row: QueueRow) => {
    const form = (row.formData ?? {}) as Record<string, unknown>;
    const applicantName = typeof form.full_name === "string" ? form.full_name : "";
    // Imported on demand: `pdfDocument` is the only module that loads jspdf, which is ESM and
    // large. A top-level import pulls it into this page's test module graph, where Jest cannot
    // parse it, and into the initial bundle for a button most reviews never press.
    const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
    const doc = renderAnnexB1(createPdfDoc(), {
      lawyerName: "",
      applicantName,
      interviewDate: new Date().toLocaleDateString(undefined, {
        year: "numeric", month: "long", day: "numeric",
      }),
    });
    downloadBlob(pdfToBlob(doc), annexB1FileName(applicantName));
  };

  const decide = async (row: QueueRow, status: "approved" | "rejected", reviewerNotes: string) => {
    const actionLabel = status === "approved" ? "Approve" : "Reject";
    const confirmed = await showConfirm(
      `${actionLabel} Request?`,
      `This will mark the request as ${status}.`,
      actionLabel,
      "Cancel",
    );

    if (!confirmed) return;

    try {
      setProcessingKey(row.key);

      if (row.source === "legacy_approval") {
        // Legacy endpoints return only a message, so patch the row locally.
        await decideLegacyApproval(row.id, status);
        setItems((prev) => prev.map((item) => (item.key === row.key ? { ...item, status } : item)));
      } else {
        const updated = await updateScreeningDecision(row.id, {
          status,
          reviewer_notes: reviewerNotes.trim() || undefined,
        });
        setItems((prev) =>
          prev.map((item) =>
            item.key === row.key
              ? { ...item, status: updated.status, reviewerNotes: updated.reviewer_notes ?? null }
              : item,
          ),
        );
        setNotesByKey((prev) => ({
          ...prev,
          [row.key]: updated.reviewer_notes ?? reviewerNotes,
        }));

        // An approval claims a pro-bono code, and the code is useless to the applicant unless
        // they are told it. The decision response is the only place it appears, so the DM is
        // sent from here — best-effort and unawaited, because a relay that will not take the
        // message must not make a recorded decision look like it failed.
        // `.catch` rather than a bare `void`: an unreachable relay or a 500 from /api/chat/send
        // would otherwise reject unhandled, and the app's `unhandledrejection` listener buffers
        // those into the escalation widget's diagnostic context — a failed DM would start
        // showing up as an app error in unrelated bug reports.
        if (status === "approved" && updated.pro_bono_code && updated.client_npub) {
          void notifyClient(
            updated.client_npub,
            probonoApprovedDmBody(updated.pro_bono_code),
          ).catch((err) => {
            console.error("[LawyerScreeningQueuePage] failed to send the pro-bono code:", err);
          });
        }
      }

      setCodeShortage(null);
      showAlert(`Request ${status} successfully.`, "success");
    } catch (err) {
      const message = extractApiError(err);

      // Approving claims one of the lawyer's monthly pro-bono codes; with none left the
      // backend refuses the whole transaction with 409 NO_PROBONO_CODE_AVAILABLE. That is a
      // supply problem the lawyer fixes themselves, not a rejected review — so point at the
      // generator instead of dead-ending. The row stays pending and `notesByKey` is
      // deliberately left untouched, so notes typed before the failed approve survive it.
      if (extractApiErrorCode(err) === "NO_PROBONO_CODE_AVAILABLE") {
        setCodeShortage(message);
        showAlert(message, "warning");
        return;
      }

      showAlert(message, "danger");
      console.error("[LawyerScreeningQueuePage] failed to update decision:", err);
    } finally {
      setProcessingKey(null);
    }
  };

  // Resolved from `items` rather than `filteredItems`: switching the status filter while the
  // dialog is open must not yank the form out from under the reviewer reading it.
  const formRow = useMemo(
    () => items.find((item) => item.key === formKey) ?? null,
    [items, formKey],
  );

  const counts = useMemo(() => {
    return {
      pending: items.filter((item) => item.status === "pending").length,
      approved: items.filter((item) => item.status === "approved").length,
      rejected: items.filter((item) => item.status === "rejected").length,
      all: items.length,
    };
  }, [items]);

  const columns = useMemo<GridColDef<QueueRow>[]>(
    () => [
      {
        field: "id",
        headerName: "Request",
        minWidth: 110,
        flex: 0.45,
        // Formatted, not derived, so the column still sorts numerically.
        valueFormatter: (value: number) => `#${value}`,
      },
      {
        field: "source",
        headerName: "Type",
        minWidth: 170,
        flex: 0.6,
        sortable: false,
        renderCell: (params: GridRenderCellParams<QueueRow>) => typeChip(params.row),
      },
      {
        field: "applicant",
        headerName: "Applicant",
        minWidth: 130,
        flex: 0.5,
        valueGetter: (_, row) => applicantLabel(row, namesByNpub),
        renderCell: (params: GridRenderCellParams<QueueRow>) =>
          params.row.source === "legacy_approval" ? (
            <Tooltip title="Legacy request — the applicant was not recorded on this table.">
              <span>—</span>
            </Tooltip>
          ) : (
            <span>{applicantLabel(params.row, namesByNpub)}</span>
          ),
      },
      {
        field: "createdAt",
        headerName: "Created",
        minWidth: 170,
        flex: 0.75,
        valueFormatter: (value: string | null) => (value ? new Date(value).toLocaleString() : "—"),
      },
      {
        field: "status",
        headerName: "Status",
        minWidth: 130,
        flex: 0.45,
        renderCell: (params: GridRenderCellParams<QueueRow, ScreeningStatus>) => (
          <Chip
            size="small"
            color={getStatusColor(params.value ?? "pending")}
            label={params.value ?? "pending"}
            sx={{ textTransform: "capitalize", fontWeight: 600 }}
          />
        ),
      },
      {
        field: "processingState",
        headerName: "AI State",
        minWidth: 150,
        flex: 0.55,
        renderCell: (params: GridRenderCellParams<QueueRow, string | null>) => {
          // Legacy rows never entered the AI worker's queue.
          if (params.row.source === "legacy_approval") {
            return (
              <Typography variant="caption" color="text.secondary">
                Not screened
              </Typography>
            );
          }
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
        field: "aiLabel",
        headerName: "AI Classification",
        minWidth: 260,
        flex: 1.2,
        sortable: false,
        description:
          "Identifies the uploaded image only. It does not assess eligibility, and a certificate is not one of the statutory grounds.",
        renderCell: (params: GridRenderCellParams<QueueRow>) => {
          if (params.row.source === "legacy_approval") {
            return (
              <Typography variant="caption" color="text.secondary">
                —
              </Typography>
            );
          }
          const ai = getAiDisplayCompact(params.row.aiLabel, params.row.aiConfidence);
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
        field: "reviewerNotes",
        headerName: "Reviewer Notes",
        minWidth: 220,
        flex: 1.05,
        sortable: false,
        renderCell: (params: GridRenderCellParams<QueueRow>) => {
          // Legacy endpoints accept no notes; an editable box would silently discard them.
          if (params.row.source === "legacy_approval") {
            return (
              <Typography variant="body2" color="text.secondary">
                Not supported for legacy requests.
              </Typography>
            );
          }

          const noteValue = notesByKey[params.row.key] ?? params.row.reviewerNotes ?? "";
          const noteCount = noteValue.length;

          if (params.row.status !== "pending") {
            return (
              <Typography variant="body2" color="text.secondary">
                {params.row.reviewerNotes?.trim() || "No reviewer notes provided."}
              </Typography>
            );
          }

          return (
            <Box sx={{ width: "100%" }} onClick={(event) => event.stopPropagation()}>
              <TextField
                value={noteValue}
                onChange={(event) => {
                  const next = event.target.value;
                  setNotesByKey((prev) => ({ ...prev, [params.row.key]: next }));
                }}
                onKeyDown={(event) => event.stopPropagation()}
                size="small"
                fullWidth
                multiline
                minRows={1}
                maxRows={3}
                placeholder="Optional decision notes"
                // Through `htmlInput`, not as a bare prop: TextField spreads unrecognised
                // props onto its FormControl root, so a top-level aria-label names a wrapper
                // <div> and leaves the textarea itself unnamed to a screen reader.
                slotProps={{
                  htmlInput: {
                    maxLength: 500,
                    "aria-label": `Reviewer notes for request #${params.row.id}`,
                  },
                }}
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
        renderCell: (params: GridRenderCellParams<QueueRow>) => {
          const row = params.row;
          const isProcessing = processingKey === row.key;
          const isOpening = openingKey === row.key;
          const notes = notesByKey[row.key] ?? row.reviewerNotes ?? "";

          return (
            <Stack direction={isMobile ? "column" : "row"} spacing={0.75} sx={{ width: "100%" }}>
              <DocumentButtons
                row={row}
                fullWidth={false}
                busy={isProcessing || isOpening}
                opening={isOpening}
                onOpen={openDocument}
              />
              {row.hasForm && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setFormKey(row.key)}
                  disabled={isProcessing}
                  aria-label={`View application form for request #${row.id}`}
                >
                  Form
                </Button>
              )}
              {row.hasForm && row.status === "approved" && (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => void downloadAnnexB1(row)}
                  aria-label={`Download Annex B-1 certification for request #${row.id}`}
                >
                  Annex B-1
                </Button>
              )}
              {row.status === "pending" ? (
                <>
                  <Button
                    size="small"
                    color="success"
                    variant="contained"
                    onClick={() => decide(row, "approved", notes)}
                    disabled={isProcessing || isOpening}
                    aria-label={`Approve request #${row.id}`}
                  >
                    {isProcessing ? "Saving..." : "Approve"}
                  </Button>
                  <Button
                    size="small"
                    color="error"
                    variant="contained"
                    onClick={() => decide(row, "rejected", notes)}
                    disabled={isProcessing || isOpening}
                    aria-label={`Reject request #${row.id}`}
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
    [isMobile, notesByKey, openingKey, processingKey, namesByNpub],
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

      <HostPageHeader
        title="Eligibility Review"
        eyebrow="PRO BONO & INDIGENCY"
        right={
          <Button variant="outlined" onClick={loadQueue} disabled={loading}>
            Refresh
          </Button>
        }
      />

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
        {/* Search + filters on one desktop row, so the table starts near the top */}
        <Stack
          direction={{ xs: "column", md: "row" }}
          spacing={1.5}
          useFlexGap
          sx={{ flexWrap: "wrap", alignItems: { md: "center" } }}
        >
          <TextField
            size="small"
            label="Search"
            placeholder="Search by request, applicant, type, status, AI result"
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

        {/* Stated once, where both the grid and the phone cards are below it: the classifier
            answers a document-identification question, and a reviewer reading its chip as a
            recommendation would be reading in something that is not there. */}
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1.5 }}>
          The AI check only identifies whether the uploaded image is a Certificate of Indigency.
          It does not assess eligibility — decide on the application itself.
        </Typography>
      </Box>

      {error && <Alert severity="warning" sx={{ mb: 2 }}>{error}</Alert>}

      {codeShortage && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => navigate("/admin/gain")}
              sx={{ whiteSpace: "nowrap" }}
            >
              Generate codes
            </Button>
          }
        >
          {/* The server's own sentence already says to generate a code (see
              `update_screening_decision`), so this adds only what it cannot know: that nothing
              was recorded and the row is still waiting. */}
          {codeShortage} The request is still pending.
        </Alert>
      )}

      {isPhone ? (
        <Stack spacing={1.25}>
          {loading ? (
            <Box sx={{ py: 4, display: "flex", justifyContent: "center" }}>
              <CircularProgress size={28} />
            </Box>
          ) : (
            filteredItems.map((item) => {
              const isLegacy = item.source === "legacy_approval";
              const ai = getAiDisplay(item.aiLabel, item.aiConfidence);
              const processingMeta = getProcessingStateMeta(item.processingState);
              const isProcessing = processingKey === item.key;
              const isOpening = openingKey === item.key;
              const noteValue = notesByKey[item.key] ?? item.reviewerNotes ?? "";
              const noteCount = noteValue.length;

              return (
                <Card key={item.key} variant="outlined" sx={{ borderRadius: 2 }}>
                  <CardContent sx={{ p: 1.5, "&:last-child": { pb: 1.5 } }}>
                    <Stack spacing={1.2}>
                      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, alignItems: "flex-start" }}>
                        <Box>
                          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                            Request #{item.id}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {item.createdAt
                              ? `Created ${new Date(item.createdAt).toLocaleString()}`
                              : "Created date not recorded"}
                          </Typography>
                        </Box>
                        <Chip
                          size="small"
                          color={getStatusColor(item.status)}
                          label={item.status}
                          sx={{ textTransform: "capitalize", fontWeight: 600 }}
                        />
                      </Box>

                      <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
                        {typeChip(item)}
                        <Typography variant="caption" color="text.secondary">
                          {applicantLabel(item, namesByNpub)}
                        </Typography>
                      </Stack>

                      {!isLegacy && (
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
                      )}

                      <Divider />

                      {isLegacy ? (
                        <Typography variant="body2" color="text.secondary">
                          Legacy request — the applicant was not recorded, and reviewer notes are
                          not supported.
                        </Typography>
                      ) : item.status === "pending" ? (
                        <Box>
                          <TextField
                            value={noteValue}
                            onChange={(event) => {
                              const next = event.target.value;
                              setNotesByKey((prev) => ({ ...prev, [item.key]: next }));
                            }}
                            size="small"
                            fullWidth
                            multiline
                            minRows={1}
                            maxRows={3}
                            placeholder="Optional decision notes"
                            // See the grid's notes column: a bare aria-label lands on the
                            // wrapper, not the textarea.
                            slotProps={{
                              htmlInput: {
                                maxLength: 500,
                                "aria-label": `Reviewer notes for request #${item.id}`,
                              },
                            }}
                          />
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            {noteCount}/500
                          </Typography>
                        </Box>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          {item.reviewerNotes?.trim() || "No reviewer notes provided."}
                        </Typography>
                      )}

                      <Stack spacing={0.75}>
                        <DocumentButtons
                          row={item}
                          fullWidth
                          busy={isProcessing || isOpening}
                          opening={isOpening}
                          onOpen={openDocument}
                        />
                        {item.hasForm && (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => setFormKey(item.key)}
                            disabled={isProcessing}
                            aria-label={`View application form for request #${item.id}`}
                            fullWidth
                          >
                            View application form
                          </Button>
                        )}
                        {item.status === "pending" ? (
                          <>
                            <Button
                              size="small"
                              color="success"
                              variant="contained"
                              onClick={() => decide(item, "approved", noteValue)}
                              disabled={isProcessing || isOpening}
                              aria-label={`Approve request #${item.id}`}
                              fullWidth
                            >
                              {isProcessing ? "Saving..." : "Approve"}
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              variant="contained"
                              onClick={() => decide(item, "rejected", noteValue)}
                              disabled={isProcessing || isOpening}
                              aria-label={`Reject request #${item.id}`}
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
          getRowId={(row) => row.key}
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
              sortModel: [{ field: "createdAt", sort: "desc" }],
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
          No requests found for this filter.
        </Alert>
      )}

      <SubmittedFormDialog
        row={formRow}
        applicant={formRow ? applicantLabel(formRow, namesByNpub) : "—"}
        open={formRow !== null}
        onClose={() => setFormKey(null)}
        onOpenDocument={openDocument}
      />
    </Container>
  );
}
