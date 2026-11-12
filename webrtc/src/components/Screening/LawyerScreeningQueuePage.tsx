// The lawyer's list of pro bono and indigency requests to approve or deny, with each applicant's
// form and documents. This runs when the user opens Eligibility Review, or Screening in the app. If a
// request is missing, a document will not open, or Approve does nothing, look here.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAppNavigate, useIsEmbedded } from "../../hooks/useAppNavigate";
import { embedEmptySx, embedFilterSx, embedTitleSx } from "../Routes/embedPatterns";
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
  Link,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { alpha, useTheme } from "@mui/material/styles";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import WarningRoundedIcon from "@mui/icons-material/WarningRounded";
import ChatOutlinedIcon from "@mui/icons-material/ChatOutlined";
import {
  DataGrid,
  GridColDef,
  GridColumnVisibilityModel,
  GridPaginationModel,
  GridRenderCellParams,
} from "@mui/x-data-grid";
import api, { extractApiError, extractApiErrorCode } from "../Utils/apiClient";
import { paywallFetch } from "../Utils/paywallClient";
import { convertToHex, fetchMetadata } from "../Utils/NostrUtilsGlobal";
import { fetchDocumentBlob, fileNameFor } from "../Utils/documentViewer";
import DocumentViewerDialog, { type ViewedFile } from "./DocumentViewerDialog";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { HostPageHeader, SoftChip } from "../SuperAdmin/hostChrome";
import {
  decideLegacyApproval,
  listLegacyApprovals,
  listScreeningSubmissions,
  markFormDownloaded,
  updateScreeningDecision,
} from "./screeningApi";
import SubmittedFormDialog from "./SubmittedFormDialog";
import { renderAnnexB1, annexB1FileName } from "./annexB1";
import { renderAnnexB, annexBFileName } from "./annexB";
import { EMPTY_DECLARATION, type DeclarationDraft } from "./declarationForm";
import { savableFiles } from "./queueRows";
import { downloadStoredDocument } from "../Utils/documentViewer";
import { downloadBlob } from "../Utils/downloadFile";
import { abroadWording, approveConfirmMessage, buildQueue, needsMonthlyCode, QueueRow } from "./queueRows";
import { ScreeningStatus } from "./types";
import { usePageTitle } from "../Chat/unreadTitle";
import { setChatAllowed } from "../Chat/chatGate";

type QueueFilter = ScreeningStatus | "all";

/** Allow chat / Close chat for one client: a pro bono client only reads until the lawyer allows it. */
function ChatGateRow({ allowed, busy, onToggle }: { allowed: boolean; busy: boolean; onToggle: () => void }) {
  return (
    <Stack direction="row" spacing={1.25} sx={{ alignItems: "center", minHeight: 44 }}>
      {allowed ? (
        <ChatOutlinedIcon color="success" sx={{ fontSize: 18 }} />
      ) : (
        <LockOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
      )}
      <Typography variant="body2" sx={{ flex: 1 }}>
        {allowed ? "Client can message you" : "Client can't message you"}
      </Typography>
      <Button color="inherit" size="small" disabled={busy} onClick={onToggle} sx={{ whiteSpace: "nowrap", minHeight: 44 }}>
        {allowed ? "Close chat" : "Allow chat"}
      </Button>
    </Stack>
  );
}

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

/** Fire-and-forget: a failed stamp must never block or fail the download the lawyer just asked
 *  for, since the file is already on their machine either way. Legacy `approval` rows have no
 *  `form_downloaded_at` column (they predate forms entirely), so only submissions are stamped.
 *  Exported for its own test: the three download handlers that call it all go through jsPDF or
 *  the document-storage flow, which are expensive to exercise just to check this one line. */
export function stampFormDownloaded(row: QueueRow) {
  if (row.source !== "submission") return;
  markFormDownloaded(row.id).catch((err) => {
    console.error("[LawyerScreeningQueuePage] failed to stamp form downloaded:", err);
  });
}

/** Label for the Type column. `hasForm` is what distinguishes the two submission kinds. */
const LOCATION_WORDS: Record<string, string> = {
  in_philippines: "in the Philippines",
  outside_philippines: "outside the Philippines",
  not_checked: "not checked",
};

function typeChip(row: QueueRow) {
  if (row.source === "legacy_approval") return <SoftChip label="Legacy pro bono" tone="caution" />;
  // No certificate: the lawyer decides on the country, the device's location when asking (a
  // client in the Philippines choosing another country shows here) and the reason.
  if (row.withoutCertificate) {
    const { label, caption, warning } = abroadWording(row);
    return (
      <Stack spacing={0.25} sx={{ py: 0.5 }}>
        <SoftChip label={label} tone="sage" />
        <Typography variant="caption" color="text.secondary">
          {caption} Location when asking: {LOCATION_WORDS[row.locationCheck ?? "not_checked"]}
        </Typography>
        {warning && (
          <Typography variant="caption" color="warning.main" sx={{ maxWidth: 260, whiteSpace: "normal" }}>
            {warning}
          </Typography>
        )}
        {row.reason && (
          <Tooltip title={row.reason}>
            <Typography variant="caption" noWrap sx={{ maxWidth: 260 }}>
              “{row.reason}”
            </Typography>
          </Tooltip>
        )}
      </Stack>
    );
  }
  if (row.hasForm) return <SoftChip label="Pro-bono application" tone="sage" />;
  return <SoftChip label="Certificate of indigency" tone="default" />;
}

/**
 * The lawyer's eligibility inbox: certificate-of-indigency submissions and legacy pro-bono
 * requests in one queue. Merged from the former `/lawyer/screening` and `/admin/approvals`
 * pages, which asked the same question against two tables. Row shapes reconcile in `queueRows.ts`.
 */
export default function LawyerScreeningQueuePage() {
  const navigate = useAppNavigate();
  const embedded = useIsEmbedded();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  // The embed is always a phone, whatever width the host's webview reports.
  const isPhone = useMediaQuery(theme.breakpoints.down("sm")) || embedded;

  const [items, setItems] = useState<QueueRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  // Set only by a 409 NO_PROBONO_CODE_AVAILABLE — a blocked approval the lawyer can unblock
  // themselves, so it gets a persistent banner rather than a toast that scrolls away.
  const [codeShortage, setCodeShortage] = useState<string | null>(null);
  // Whether a free code is left this month. null = unknown: Approve stays live and the server decides.
  const [hasFreeCode, setHasFreeCode] = useState<boolean | null>(null);
  const [processingKey, setProcessingKey] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [viewed, setViewed] = useState<ViewedFile | null>(null);
  // The row whose application form is open for reading. Held by key, not by value, so a
  // refresh behind the dialog shows the reloaded row instead of a stale copy of it.
  const [formKey, setFormKey] = useState<string | null>(null);
  const [searchParams] = useSearchParams();
  // `?filter=approved` is where the download reminder sends the lawyer.
  const [activeFilter, setActiveFilter] = useState<QueueFilter>(() => {
    const requested = searchParams.get("filter");
    return STATUS_FILTERS.some((f) => f.value === requested) ? (requested as QueueFilter) : "pending";
  });
  usePageTitle(`Eligibility Review - ${STATUS_FILTERS.find((f) => f.value === activeFilter)?.label ?? "Pending"}`);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [notesByKey, setNotesByKey] = useState<Record<string, string>>({});
  const [namesByNpub, setNamesByNpub] = useState<Record<string, string>>({});

  // Per client, not per row: several requests from one client share one chat.
  const [chatAllowedByNpub, setChatAllowedByNpub] = useState<Record<string, boolean>>({});
  const [chatBusyNpub, setChatBusyNpub] = useState<string | null>(null);
  const chatAllowedFor = (row: QueueRow) => chatAllowedByNpub[row.clientNpub ?? ""] ?? row.chatAllowed;

  // The lawyer's Allow chat / Close chat on a request's row.
  const toggleChat = async (row: QueueRow) => {
    if (!row.clientNpub) return;
    const npub = row.clientNpub;
    setChatBusyNpub(npub);
    try {
      const gate = await setChatAllowed(npub, !chatAllowedFor(row));
      setChatAllowedByNpub((prev) => ({ ...prev, [npub]: !gate.silenced }));
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setChatBusyNpub(null);
    }
  };

  const [paginationModel, setPaginationModel] = useState<GridPaginationModel>({
    page: 0,
    pageSize: 10,
  });

  const columnVisibilityModel = useMemo<GridColumnVisibilityModel>(
    () => ({
      applicant: !isMobile,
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
    const statusFiltered = activeFilter === "all" ? items : items.filter((item) => item.status === activeFilter);

    const query = searchQuery.trim().toLowerCase();
    if (!query) return statusFiltered;

    return statusFiltered.filter((item) => {
      const haystack = [
        String(item.id),
        applicantLabel(item, namesByNpub),
        item.source === "legacy_approval" ? "legacy pro bono" : "certificate of indigency",
        item.status,
        item.reviewerNotes ?? "",
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    });
  }, [activeFilter, items, searchQuery, namesByNpub]);

  const openDocument = async (row: QueueRow, fileKey: string) => {
    setOpeningKey(row.key);
    try {
      const blob = await fetchDocumentBlob(fileKey);
      if (!blob) {
        showAlert("Unable to fetch document preview URL.", "danger");
        return;
      }
      const label = savableFiles(row).find((f) => f.key === fileKey)?.label ?? "document";
      const title = label.replace(/-/g, " ");
      setViewed({
        blob,
        title: label === "certificate" ? "Certificate of Indigency" : title.charAt(0).toUpperCase() + title.slice(1),
        subtitle: `${applicantLabel(row, namesByNpub)} · request #${row.id}`,
        fileName: fileNameFor(blob, `request-${row.id}-${label}`),
      });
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
    stampFormDownloaded(row);
  };

  /**
   * The platform clears the form shortly after a decision, so this is the lawyer's copy.
   * `EMPTY_DECLARATION` as the base so a submission that predates a field still renders it blank.
   */
  const downloadForm = async (row: QueueRow) => {
    const draft = { ...EMPTY_DECLARATION, ...((row.formData ?? {}) as Partial<DeclarationDraft>) };
    const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
    downloadBlob(pdfToBlob(renderAnnexB(createPdfDoc(), draft)), annexBFileName(draft.full_name));
    stampFormDownloaded(row);
  };

  const downloadFiles = async (row: QueueRow) => {
    setOpeningKey(row.key);
    try {
      for (const file of savableFiles(row)) {
        if (!(await downloadStoredDocument(file.key, `request-${row.id}-${file.label}`))) {
          showAlert(`Unable to fetch the ${file.label.replace("-", " ")}.`, "danger");
        }
      }
      stampFormDownloaded(row);
    } catch (err) {
      showAlert(extractApiError(err), "danger");
      console.error("[LawyerScreeningQueuePage] failed to download files:", err);
    } finally {
      setOpeningKey(null);
    }
  };

  const checkFreeCode = useCallback(async () => {
    try {
      const { data } = await api.get("/db_api/user");
      const res = await paywallFetch(`/lawyer-monthly-probono-codes/${data.user.id}`);
      if (!res.ok) return;
      const codes = (await res.json()) as {
        is_used: boolean;
        reserved_client_npub?: string | null;
        valid_month: number;
        valid_year: number;
      }[];
      const now = new Date();
      setHasFreeCode(
        codes.some(
          (c) =>
            !c.is_used &&
            !c.reserved_client_npub &&
            c.valid_month === now.getMonth() + 1 &&
            c.valid_year === now.getFullYear(),
        ),
      );
    } catch (err) {
      console.warn("[LawyerScreeningQueuePage] could not check for a free code:", err);
    }
  }, []);

  useEffect(() => {
    void checkFreeCode();
  }, [checkFreeCode]);

  const approveBlocked = (row: QueueRow) => hasFreeCode === false && needsMonthlyCode(row);

  const noCodeReason = (
    <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start", bgcolor: alpha(theme.palette.warning.main, 0.1), borderRadius: 2, px: 1.5, py: 1.25 }}>
      <WarningRoundedIcon sx={{ color: "warning.main", fontSize: 20, mt: 0.25 }} />
      <Typography variant="body2" sx={{ color: "text.primary" }}>
        No free code left for {new Date().toLocaleDateString(undefined, { month: "long" })}. Approving gives this client one of your codes.{" "}
        <Link component="button" type="button" onClick={() => navigate("/admin/gain")} sx={{ verticalAlign: "baseline" }}>
          Generate a code
        </Link>
      </Typography>
    </Stack>
  );

  const decide = async (row: QueueRow, status: "approved" | "rejected", reviewerNotes: string) => {
    const actionLabel = status === "approved" ? "Approve" : "Reject";
    const confirmed = await showConfirm(
      `${actionLabel} Request?`,
      status === "approved" ? approveConfirmMessage(row) : `This will mark the request as ${status}.`,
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
              ? {
                  ...item,
                  status: updated.status,
                  reviewerNotes: updated.reviewer_notes ?? null,
                  formDeletedAt: updated.form_soft_deleted_at ?? null,
                }
              : item,
          ),
        );
        setNotesByKey((prev) => ({
          ...prev,
          [row.key]: updated.reviewer_notes ?? reviewerNotes,
        }));
        // Straight to the downloads: the form is removed shortly after this decision.
        if (status === "approved") setFormKey(row.key);
      }

      setCodeShortage(null);
      if (status === "approved") void checkFreeCode();
      const label = applicantLabel(row, namesByNpub);
      const client = label === "—" ? "The client" : label;
      showAlert(
        status === "approved"
          ? `Approved. ${client} gets a notification and a pro bono code to book with.`
          : `Declined. ${client} gets a notification with your note.`,
        "success",
      );
    } catch (err) {
      const message = extractApiError(err);

      // Approving claims one of the lawyer's monthly pro-bono codes; with none left the
      // backend refuses the whole transaction with 409 NO_PROBONO_CODE_AVAILABLE. That is a
      // supply problem the lawyer fixes themselves, not a rejected review — so point at the
      // generator instead of dead-ending. The row stays pending and `notesByKey` is
      // deliberately left untouched, so notes typed before the failed approve survive it.
      if (extractApiErrorCode(err) === "NO_PROBONO_CODE_AVAILABLE") {
        setCodeShortage(message);
        setHasFreeCode(false);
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
        renderCell: (params: GridRenderCellParams<QueueRow>) => (
          <Stack spacing={0.25} sx={{ py: 0.5 }}>
            {params.row.source === "legacy_approval" ? (
              <Tooltip title="Legacy request — the applicant was not recorded on this table.">
                <span>—</span>
              </Tooltip>
            ) : (
              <span>{applicantLabel(params.row, namesByNpub)}</span>
            )}
            {/* A link, not a button: the row's only action buttons are the decision. */}
            <Link
              component="button"
              variant="caption"
              onClick={() => setFormKey(params.row.key)}
              aria-label={`View application for request #${params.row.id}`}
              sx={{ alignSelf: "flex-start" }}
            >
              View application
            </Link>
          </Stack>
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
            <Stack spacing={0.75} sx={{ width: "100%", py: row.clientNpub ? 0.75 : 0 }}>
            {row.clientNpub && (
              <ChatGateRow
                allowed={chatAllowedFor(row)}
                busy={chatBusyNpub === row.clientNpub}
                onToggle={() => void toggleChat(row)}
              />
            )}
            {row.status === "pending" && approveBlocked(row) && noCodeReason}
            <Stack direction={isMobile ? "column" : "row"} spacing={0.75} sx={{ width: "100%" }}>
              {row.status === "pending" ? (
                <>
                  <Button
                    size="small"
                    color="success"
                    variant="contained"
                    onClick={() => decide(row, "approved", notes)}
                    disabled={isProcessing || isOpening || approveBlocked(row)}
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
                    aria-label={`Deny request #${row.id}`}
                  >
                    {isProcessing ? "Saving..." : "Deny"}
                  </Button>
                </>
              ) : row.status === "approved" ? (
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setFormKey(row.key)}
                  aria-label={`Downloads for request #${row.id}`}
                >
                  Downloads
                </Button>
              ) : null}
            </Stack>
            </Stack>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isMobile, notesByKey, openingKey, processingKey, namesByNpub, chatAllowedByNpub, chatBusyNpub, hasFreeCode],
  );

  return (
    <Container maxWidth={false} sx={{ maxWidth: 1600, py: embedded ? 2 : 4, px: { xs: 2, sm: 3, md: 4 } }}>
      {/* In the app, its own menu is the way back and a pull reloads the queue. */}
      {!embedded && (
        <>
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
        </>
      )}

      {embedded && <Typography component="h1" sx={[embedTitleSx, { mb: 2 }]}>Screening</Typography>}

      <Box
        sx={embedded ? { mb: 2 } : {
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
          // A wrapping column takes the pill row's full length as its width, wider than a phone.
          sx={{ flexWrap: embedded ? "nowrap" : "wrap", alignItems: { md: "center" }, minWidth: 0 }}
        >
          <TextField
            size="small"
            type="search"
            label="Search"
            placeholder="Search by request, applicant, type, status"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            sx={{ flex: { md: 1 }, minWidth: { xs: "100%", md: 300 }, maxWidth: { md: 480 } }}
          />
          {/* In the app a search field clears itself, as on the phone; no separate button. */}
          {!embedded && (
            <Button
              variant="outlined"
              color="inherit"
              onClick={() => setSearchQuery("")}
              disabled={!searchQuery.trim()}
              sx={{ whiteSpace: "nowrap" }}
            >
              Clear
            </Button>
          )}

          {/* Divider between search and filter group on desktop */}
          <Box sx={{ display: { xs: "none", md: "block" }, width: "1px", height: 32, bgcolor: "divider", mx: 0.5 }} />

          {embedded && (
            <Box role="group" aria-label="Status" sx={{ display: "flex", gap: 1, minWidth: 0, overflowX: "auto", scrollbarWidth: "none", "&::-webkit-scrollbar": { display: "none" } }}>
              {STATUS_FILTERS.map((filter) => (
                <Button
                  key={filter.value}
                  aria-pressed={activeFilter === filter.value}
                  onClick={() => setActiveFilter(filter.value)}
                  sx={embedFilterSx(activeFilter === filter.value)}
                >
                  {filter.label} {counts[filter.value]}
                </Button>
              ))}
            </Box>
          )}
          {!embedded && STATUS_FILTERS.map((filter) => {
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

                      {!embedded && <Divider />}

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

                      <Link
                        component="button"
                        variant="body2"
                        onClick={() => setFormKey(item.key)}
                        aria-label={`View application for request #${item.id}`}
                        sx={{ alignSelf: "flex-start" }}
                      >
                        View application
                      </Link>

                      {item.clientNpub && (
                        <ChatGateRow
                          allowed={chatAllowedFor(item)}
                          busy={chatBusyNpub === item.clientNpub}
                          onToggle={() => void toggleChat(item)}
                        />
                      )}

                      {item.status === "pending" && approveBlocked(item) && noCodeReason}
                      <Stack spacing={0.75} direction={embedded ? "row" : "column"} sx={embedded ? { "& > *": { flex: 1, minHeight: 48 } } : undefined}>
                        {item.status === "pending" ? (
                          <>
                            <Button
                              size="small"
                              color={embedded ? "primary" : "success"}
                              variant="contained"
                              onClick={() => decide(item, "approved", noteValue)}
                              disabled={isProcessing || isOpening || approveBlocked(item)}
                              aria-label={`Approve request #${item.id}`}
                              fullWidth
                            >
                              {isProcessing ? "Saving..." : "Approve"}
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              variant={embedded ? "outlined" : "contained"}
                              onClick={() => decide(item, "rejected", noteValue)}
                              disabled={isProcessing || isOpening}
                              aria-label={`Deny request #${item.id}`}
                              fullWidth
                            >
                              {isProcessing ? "Saving..." : "Deny"}
                            </Button>
                          </>
                        ) : item.status === "approved" ? (
                          <Button
                            size="small"
                            variant="outlined"
                            onClick={() => setFormKey(item.key)}
                            aria-label={`Downloads for request #${item.id}`}
                            fullWidth
                          >
                            Downloads
                          </Button>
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

      {!loading && filteredItems.length === 0 && embedded && (
        <Typography sx={embedEmptySx}>No requests found for this filter.</Typography>
      )}
      {!loading && filteredItems.length === 0 && !embedded && (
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
        downloading={formRow !== null && openingKey === formRow.key}
        onDownloadAnnexB1={downloadAnnexB1}
        onDownloadForm={downloadForm}
        onDownloadFiles={downloadFiles}
      />
      <DocumentViewerDialog file={viewed} onClose={() => setViewed(null)} />
    </Container>
  );
}
