import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  Typography,
} from "@mui/material";
import { QueueRow, formRemovalDate, savableFiles } from "./queueRows";
import {
  FormField,
  isEmptyForm,
  isRenderableForm,
  toFormFields,
} from "./submittedForm";

/** One normalised field. Groups recurse, indented so nesting stays legible without a tree widget. */
function FieldRow({ field, depth = 0 }: { field: FormField; depth?: number }) {
  if (field.kind === "group") {
    return (
      <Box sx={{ mt: 1.5 }}>
        <Typography
          variant="subtitle2"
          sx={{ fontWeight: 700, color: "text.primary", mb: 0.5 }}
        >
          {field.label}
        </Typography>
        <Box sx={{ pl: 1.5, borderLeft: 2, borderColor: "divider" }}>
          {field.fields.map((child, index) => (
            <FieldRow key={`${child.label}-${index}`} field={child} depth={depth + 1} />
          ))}
        </Box>
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: "grid",
        // Label and answer side by side where there is room, stacked on a phone — a reviewer
        // reads this on the same devices they review the queue on.
        gridTemplateColumns: { xs: "1fr", sm: "minmax(140px, 34%) 1fr" },
        gap: { xs: 0.25, sm: 2 },
        py: 0.75,
        borderBottom: 1,
        borderColor: "divider",
      }}
    >
      <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
        {field.label}
      </Typography>
      {field.kind === "list" ? (
        <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
          {field.values.map((value, index) => (
            <Typography component="li" variant="body2" key={`${value}-${index}`}>
              {value}
            </Typography>
          ))}
        </Box>
      ) : (
        <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {field.value}
        </Typography>
      )}
    </Box>
  );
}

/**
 * The application as the client submitted it.
 *
 * A reviewer approving pro-bono eligibility is deciding on the form's contents, so until this
 * existed the queue asked them to decide on a document they could not read — the certificate
 * image was openable, the declaration behind it was not.
 */
export default function SubmittedFormDialog({
  row,
  applicant,
  open,
  onClose,
  onOpenDocument,
  downloading = false,
  onDownloadAnnexB1,
  onDownloadForm,
  onDownloadFiles,
}: {
  row: QueueRow | null;
  applicant: string;
  open: boolean;
  onClose: () => void;
  onOpenDocument?: (row: QueueRow, fileKey: string) => void;
  downloading?: boolean;
  onDownloadAnnexB1?: (row: QueueRow) => void;
  onDownloadForm?: (row: QueueRow) => void;
  onDownloadFiles?: (row: QueueRow) => void;
}) {
  if (!row) return null;

  const fields = toFormFields(row.formData);
  const files = savableFiles(row);
  const removal = formRemovalDate(row);
  const approved = row.status === "approved";

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="md" scroll="paper">
      <DialogTitle sx={{ pb: 1 }}>
        <Typography component="span" variant="h6" sx={{ fontWeight: 700, display: "block" }}>
          Pro-bono application #{row.id}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Submitted by {applicant}
          {row.createdAt ? ` · ${new Date(row.createdAt).toLocaleString()}` : ""}
        </Typography>
      </DialogTitle>
      <Divider />

      <DialogContent>
        {approved && (
          <Box sx={{ mb: 2, p: 1.5, borderRadius: 1, bgcolor: "action.hover" }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              Downloads
            </Typography>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              {row.hasForm && onDownloadAnnexB1 && (
                <Button variant="contained" size="small" onClick={() => onDownloadAnnexB1(row)}>
                  Annex B-1 (PDF)
                </Button>
              )}
              {row.hasForm && onDownloadForm && (
                <Button variant="outlined" size="small" onClick={() => onDownloadForm(row)}>
                  Application form (PDF)
                </Button>
              )}
              {files.length > 0 && onDownloadFiles && (
                <Button
                  variant="outlined"
                  size="small"
                  onClick={() => onDownloadFiles(row)}
                  disabled={downloading}
                >
                  {downloading ? "Downloading..." : "Uploaded files"}
                </Button>
              )}
            </Stack>
            {row.hasForm && (
              <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
                {removal
                  ? `The form is removed from the platform on ${removal.toLocaleDateString()}. Download it before then.`
                  : "The form is removed from the platform shortly after a decision. Download it before then."}
              </Typography>
            )}
          </Box>
        )}
        {!row.hasForm ? (
          <Alert severity="info">
            This submission is a certificate upload with no application form attached.
          </Alert>
        ) : isEmptyForm(row.formData) ? (
          // `{}` is a form that was submitted empty, which is a finding in itself — not the
          // same as no form, and not something to render as a blank panel.
          <Alert severity="warning">
            An application form was submitted, but it contains no answers.
          </Alert>
        ) : !isRenderableForm(row.formData) ? (
          <>
            <Alert severity="warning" sx={{ mb: 2 }}>
              This form is not in the expected format. It is shown exactly as submitted.
            </Alert>
            <Box
              component="pre"
              sx={{
                m: 0,
                p: 1.5,
                borderRadius: 1,
                bgcolor: "action.hover",
                overflowX: "auto",
                fontSize: "0.8rem",
              }}
            >
              {JSON.stringify(row.formData, null, 2)}
            </Box>
          </>
        ) : (
          <Stack spacing={0}>
            {fields.map((field, index) => (
              <FieldRow key={`${field.label}-${index}`} field={field} />
            ))}
          </Stack>
        )}
      </DialogContent>

      <Divider />
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        {/* The point of reading the form is to check it against the documents, so they are
            reachable without closing this first. */}
        <Box sx={{ mr: "auto", display: "flex", gap: 1, flexWrap: "wrap" }}>
          {onOpenDocument &&
            files.map((file) => (
              <Button key={file.key} onClick={() => onOpenDocument(row, file.key)}>
                Open {file.label.replace(/-/g, " ")}
              </Button>
            ))}
        </Box>
        <Button onClick={onClose} variant="contained">
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
