import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import Quill from "quill";
import { QuillBinding } from "y-quill";
import DOMPurify from "dompurify";
import type Delta from "quill-delta";

import { downloadBlob, safeFileName } from "../Utils/downloadFile";
import { renderDeltaToPdf } from "../Utils/deltaToPdf";
import { createPdfDoc, pdfToBlob } from "../Utils/pdfDocument";
import { deltaToDocx } from "../Utils/deltaToDocx";
import {
  Box,
  Button,
  CircularProgress,
  Menu,
  MenuItem,
  Dialog,
  DialogActions,
  DialogContent,
  IconButton,
  TextField,
  Typography,
  Tooltip,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import AddIcon from "@mui/icons-material/Add";
import DownloadIcon from "@mui/icons-material/Download";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import CloseIcon from "@mui/icons-material/Close";
import { showAlert, showConfirm } from "../Utils/AlertContext";
import { createAuthedProvider } from "../Utils/yjsProvider";
import { logSessionEvent } from "../Utils/sessionEvents";

export interface SessionDocMeta {
  id: number;
  title: string;
  author: string;
  /** `upload` bodies live under a doc name participants are allowed to write, so a client
   *  can add a file without being able to write the lawyer's authored documents. Absent on
   *  rows created before uploads existed, which are all authored. */
  kind?: "authored" | "upload";
}

export type ExportFormat = "pdf" | "docx" | "html";

const EXPORT_FORMATS: { format: ExportFormat; label: string }[] = [
  { format: "pdf", label: "PDF" },
  { format: "docx", label: "Word (.docx)" },
  { format: "html", label: "Web page (.html)" },
];

export interface SessionDoc {
  id: number;
  title: string;
  body: string;
  author: string;
}

interface SessionDocumentsProps {
  userName: string;
  /** Scopes both the document list and every document body to one session. This is the
   *  worst of the three carry-overs if missed — a previous client's drafted document
   *  sitting in the next consultation. */
  sessionEpoch: number;
  presentedId?: number | null;
  onPresentChange?: (doc: SessionDoc | null) => void;
  canAuthor?: boolean;
  recordedBlob?: Blob | null;
  /** Fired once the lawyer has actually saved the recording to disk, so the room can stop
   *  warning about losing it on exit. */
  onRecordingSaved?: () => void;
  /** Fired when the lawyer explicitly discards the recording. */
  onRecordingDiscarded?: () => void;
}

export const PARCHMENT = "#F7EDE4";
export const PARCHMENT_INK = "#102D37";

const parchmentFieldSx = {
  "& .MuiInputBase-input": { color: PARCHMENT_INK },
  "& .MuiInputBase-input::placeholder": { color: PARCHMENT_INK, opacity: 0.55 },
  "& .MuiInput-underline:before": { borderBottomColor: alpha(PARCHMENT_INK, 0.42) },
  "& .MuiInput-underline:hover:not(.Mui-disabled):before": { borderBottomColor: alpha(PARCHMENT_INK, 0.7) },
  "& .MuiInput-underline:after": { borderBottomColor: PARCHMENT_INK },
};

/** How long to wait for a transient Yjs connection to hand us the document. */
const SYNC_TIMEOUT_MS = 8000;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#039;",
};

/** Escapes plain text (title, author) for interpolation into the export shell. */
const escapeText = (text: string) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

const downloadDoc = (doc: SessionDoc) => {
  const title = escapeText(doc.title);
  // The body is peer-authored and reaches us over an unauthenticated CRDT, so it is
  // sanitized here too — not only on the presented stage. An .html file is executed by
  // whatever opens it.
  const body = DOMPurify.sanitize(doc.body || "<p>This document is empty.</p>");
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title><style>body { font-family: "Cormorant Garamond", serif; color: ${PARCHMENT_INK}; background: ${PARCHMENT}; padding: 2rem; } h1, h2, h3 { font-family: "Cormorant Garamond", serif; } strong { font-weight: 600; }</style></head><body><h1>${title}</h1><p style="opacity: 0.7;">${escapeText(doc.author)}</p>${body}</body></html>`;
  downloadBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${safeFileName(doc.title)}.html`);
};

/**
 * Reads a document's body as HTML over a transient Yjs connection, for callers that
 * don't have the compose sheet open (download, present).
 *
 * Rejects rather than resolving empty on timeout: a silent "" is indistinguishable from
 * a genuinely blank document, which previously turned every slow handshake — and, once
 * the socket is authenticated, every access denial — into a blank export.
 */
const bodyDocName = (room: string, sessionEpoch: number, doc: Pick<SessionDocMeta, "id" | "kind">) =>
  `${room}-${sessionEpoch}-${doc.kind === "upload" ? "updoc" : "doc"}-${doc.id}`;

/** HTML for presenting, Delta for PDF/DOCX. Both come off one throwaway Quill. */
const getDocBody = (
  room: string,
  sessionEpoch: number,
  doc: Pick<SessionDocMeta, "id" | "kind">,
): Promise<{ html: string; delta: Delta }> =>
  new Promise((resolve, reject) => {
    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(bodyDocName(room, sessionEpoch, doc), ydoc);
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      provider.destroy();
      ydoc.destroy();
      finish();
    };

    const timer = window.setTimeout(
      () => settle(() => reject(new Error("Timed out reading the document."))),
      SYNC_TIMEOUT_MS,
    );

    provider.on("sync", (isSynced: boolean) => {
      if (!isSynced) return;
      // Quill owns delta→HTML. Hand-rolling it dropped every block format (headings,
      // lists, blockquotes, links) and skipped escaping on attributed runs.
      const host = document.createElement("div");
      const quill = new Quill(host, { modules: { toolbar: false } });
      const binding = new QuillBinding(ydoc.getText("body"), quill);
      // Valid immediately: QuillBinding applies the Yjs state in its constructor.
      const html = quill.getSemanticHTML(0, quill.getLength());
      const delta = quill.getContents();
      binding.destroy();
      settle(() => resolve({ html, delta }));
    });
  });

const getDocBodyHtml = async (
  room: string,
  sessionEpoch: number,
  doc: Pick<SessionDocMeta, "id" | "kind">,
): Promise<string> => (await getDocBody(room, sessionEpoch, doc)).html;

/** Uploads are held in the same CRDT as authored documents and sync to every participant,
 *  so they are text-shaped and small by design. Anything else belongs in real storage. */
const UPLOAD_ACCEPT = ".txt,.md,.markdown,.html,.htm";
const MAX_UPLOAD_BYTES = 512 * 1024;

/** Plain text to HTML: blank lines separate paragraphs, single newlines stay line breaks. */
const textToHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((block) => `<p>${escapeText(block).replace(/\n/g, "<br>")}</p>`)
    .join("");

/**
 * Writes a body into its Yjs doc, then reads it back through a fresh connection.
 *
 * The read-back is the point: a provider that is destroyed before its update reaches the
 * server loses the write silently, and the document would then sit in the list downloading
 * as blank. Verifying against the server's own copy turns that into a visible failure.
 */
const writeDocBodyHtml = async (
  room: string,
  sessionEpoch: number,
  doc: Pick<SessionDocMeta, "id" | "kind">,
  html: string,
): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(bodyDocName(room, sessionEpoch, doc), ydoc);
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      finish();
    };

    const timer = window.setTimeout(
      () => settle(() => { provider.destroy(); ydoc.destroy(); reject(new Error("Timed out.")); }),
      SYNC_TIMEOUT_MS,
    );

    provider.on("sync", (isSynced: boolean) => {
      if (!isSynced || settled) return;
      const host = document.createElement("div");
      const quill = new Quill(host, { modules: { toolbar: false } });
      const binding = new QuillBinding(ydoc.getText("body"), quill);
      // Quill owns HTML→delta the same way it owns delta→HTML on the read path; the binding
      // turns the resulting text-change into a Yjs update.
      quill.clipboard.dangerouslyPasteHTML(html);
      // The update is queued on the socket, so tear-down waits a beat. If that beat is not
      // enough the read-back below fails loudly rather than leaving a blank document.
      window.setTimeout(() => {
        settle(() => {
          binding.destroy();
          provider.destroy();
          ydoc.destroy();
          resolve();
        });
      }, 750);
    });
  });

  const readBack = await getDocBodyHtml(room, sessionEpoch, doc);
  if (!readBack.replace(/<[^>]*>/g, "").trim()) {
    throw new Error("The document did not save.");
  }
};

export default function SessionDocuments({
  userName,
  sessionEpoch,
  presentedId,
  onPresentChange,
  canAuthor = true,
  recordedBlob,
  onRecordingSaved,
  onRecordingDiscarded,
}: SessionDocumentsProps) {
  const { room } = useParams();
  const [docs, setDocs] = useState<SessionDocMeta[]>([]);
  /**
   * The document open in the compose sheet. `meta.id` is generated once, at open time,
   * and is the single source for both the Yjs doc name and the metadata row — they were
   * two separate `Date.now()` calls, so a new document's body was written to a doc name
   * nothing ever read back, and every new document downloaded and presented as empty.
   */
  const [composing, setComposing] = useState<{ meta: SessionDocMeta; isNew: boolean } | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const composingId = composing?.meta.id ?? null;

  const yArrayRef = useRef<Y.Array<SessionDocMeta> | null>(null);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);

  // Room-level metadata array (stores SessionDocMeta items only)
  useEffect(() => {
    if (!room) return;
    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(`${room}-${sessionEpoch}`, ydoc);
    const yArray = ydoc.getArray<SessionDocMeta>("sessionDocs");
    yArrayRef.current = yArray;

    const sync = () => setDocs([...yArray.toArray()]);
    yArray.observeDeep(sync);
    sync();

    return () => {
      // `observeDeep` registers on a different handler list than `observe`, so the
      // `unobserve` this used to call never detached anything: every epoch change left a
      // live observer writing state into an unmounted component.
      yArray.unobserveDeep(sync);
      // `destroy`, not `disconnect`: the provider's own destroy is wrapped to drop a token
      // subscription and a connection-close handler, and disconnecting skips both.
      provider.destroy();
      ydoc.destroy();
      yArrayRef.current = null;
    };
  }, [room, sessionEpoch]);

  // Per-document Yjs connection (opened when composing)
  useEffect(() => {
    if (!room || composing === null || !editorContainerRef.current) return;

    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(bodyDocName(room, sessionEpoch, composing.meta), ydoc);

    const ytext = ydoc.getText("body");

    // Clear container and create editor
    editorContainerRef.current.innerHTML = "";
    const editorElement = document.createElement("div");
    editorContainerRef.current.appendChild(editorElement);

    const quill = new Quill(editorElement, {
      theme: "snow",
      placeholder: "Start typing — meeting notes, engagement memo, terms agreed…",
      modules: {
        toolbar: canAuthor
          ? [
              [{ header: [1, 2, false] }],
              ["bold", "italic", "underline"],
              [{ list: "ordered" }, { list: "bullet" }],
              ["blockquote", "code-block"],
              ["link"],
              ["clean"],
            ]
          : false,
      },
      readOnly: !canAuthor,
    });

    // Apply parchment styling
    (editorElement.parentElement as HTMLElement).style.backgroundColor = PARCHMENT;
    editorElement.style.color = PARCHMENT_INK;
    editorElement.style.fontFamily = '"Cormorant Garamond", serif';
    editorElement.style.fontSize = "1.05rem";
    const toolbar = editorContainerRef.current.querySelector(".ql-toolbar");
    if (toolbar) {
      (toolbar as HTMLElement).style.backgroundColor = alpha(PARCHMENT, 0.9);
      (toolbar as HTMLElement).style.borderColor = alpha(PARCHMENT_INK, 0.2);
      const icons = toolbar.querySelectorAll(".ql-stroke, .ql-fill");
      icons.forEach((icon) => {
        (icon as SVGElement).setAttribute("stroke", PARCHMENT_INK);
        (icon as SVGElement).setAttribute("fill", PARCHMENT_INK);
      });
    }

    // Bind to Yjs
    const binding = new QuillBinding(ytext, quill, canAuthor ? provider.awareness : undefined);

    return () => {
      binding.destroy();
      provider.destroy();
      ydoc.destroy();
    };
    // `composing.meta` is read for the doc name; `composingId` is the identity that
    // decides whether to rebuild, so the deps stay on the id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room, sessionEpoch, composingId, canAuthor]);

  const openCompose = (doc: SessionDocMeta | "new") => {
    if (doc === "new") {
      setComposing({ meta: { id: Date.now(), title: "", author: userName }, isNew: true });
      setDraftTitle("");
      return;
    }
    setComposing({ meta: doc, isNew: false });
    setDraftTitle(doc.title);
  };

  const saveDraft = () => {
    const arr = yArrayRef.current;
    if (!arr || composing === null) return;
    const title = draftTitle.trim() || "Untitled document";

    if (composing.isNew) {
      // Same id the editor bound its Yjs doc to, so the body is reachable afterwards.
      arr.push([{ ...composing.meta, title }]);
      logSessionEvent(room, "session.document_created", composing.meta.id);
    } else {
      const i = arr.toArray().findIndex((d) => d.id === composing.meta.id);
      if (i !== -1) {
        arr.delete(i, 1);
        arr.insert(i, [{ ...composing.meta, title }]);
      }
    }
    setComposing(null);
  };

  const [uploading, setUploading] = useState(false);
  const [exportingId, setExportingId] = useState<number | null>(null);
  const [exportMenu, setExportMenu] = useState<{ el: HTMLElement; doc: SessionDocMeta } | null>(null);

  /**
   * Adds a file to the session's documents. Open to the client as well as the lawyer — a
   * client bringing a contract or a letter to the consultation is the point of it.
   *
   * The body is sanitized on the way IN as well as on both ways out. An uploaded file is
   * the one document body that did not come from our own editor, and it reaches every other
   * participant, so it is never stored as raw markup.
   */
  const handleUpload = async (file: File | undefined) => {
    if (!file || !room) return;
    if (file.size > MAX_UPLOAD_BYTES) {
      showAlert(`That file is too large. The limit is ${Math.round(MAX_UPLOAD_BYTES / 1024)} KB.`, "warning");
      return;
    }

    setUploading(true);
    try {
      const raw = await file.text();
      const isHtml = /\.html?$/i.test(file.name);
      const body = DOMPurify.sanitize(isHtml ? raw : textToHtml(raw));
      if (!body.replace(/<[^>]*>/g, "").trim()) {
        showAlert("That file appears to be empty.", "warning");
        return;
      }

      const meta: SessionDocMeta = {
        id: Date.now(),
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 80) || "Uploaded document",
        author: userName,
        kind: "upload",
      };

      // Body first, list second: a metadata row whose body failed to write is a document
      // that downloads blank, which is exactly the failure this ordering avoids.
      await writeDocBodyHtml(room, sessionEpoch, meta, body);

      // Not optional-chained. If the room's metadata array is not connected, the body is
      // written but nothing ever lists it — and the success toast below would claim
      // otherwise. Fail into the catch instead of losing the file quietly.
      const arr = yArrayRef.current;
      if (!arr) throw new Error("The document list is not connected.");
      arr.push([meta]);
      logSessionEvent(room, "session.document_uploaded", meta.id);
      showAlert(`Added “${meta.title}” to the session documents.`, "success");
    } catch {
      showAlert("Could not add that file. Check your connection and try again.", "danger");
    } finally {
      setUploading(false);
    }
  };

  /** Both actions read the body on demand, so both can fail — surface it rather than
   *  exporting or presenting a blank page. */
  const handleDownload = async (doc: SessionDocMeta, format: ExportFormat) => {
    if (!room) return;
    setExportingId(doc.id);
    try {
      const { html, delta } = await getDocBody(room, sessionEpoch, doc);
      const name = safeFileName(doc.title);
      if (format === "pdf") {
        const rendered = renderDeltaToPdf(delta, createPdfDoc(), { title: doc.title, author: doc.author });
        downloadBlob(pdfToBlob(rendered), `${name}.pdf`);
      } else if (format === "docx") {
        downloadBlob(await deltaToDocx(delta), `${name}.docx`);
      } else {
        downloadDoc({ ...doc, body: html });
      }
      logSessionEvent(room, "session.document_downloaded", doc.id);
    } catch {
      showAlert("Could not read that document. Check your connection and try again.", "danger");
    } finally {
      setExportingId(null);
      setExportMenu(null);
    }
  };

  const handlePresent = async (doc: SessionDocMeta, isPresented: boolean) => {
    if (isPresented) {
      onPresentChange?.(null);
      return;
    }
    if (!room) return;
    try {
      onPresentChange?.({ ...doc, body: await getDocBodyHtml(room, sessionEpoch, doc) });
      logSessionEvent(room, "session.document_presented", doc.id);
    } catch {
      showAlert("Could not read that document. Check your connection and try again.", "danger");
    }
  };

  const downloadRecording = () => {
    if (!recordedBlob) return;
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
    // Extension follows the Blob's actual type rather than a hardcoded .webm, so a browser
    // that negotiated a different container doesn't produce a mislabelled file.
    const ext = recordedBlob.type.includes("mp4") ? "mp4" : "webm";
    downloadBlob(recordedBlob, `recording-${room}-${timestamp}.${ext}`);
    logSessionEvent(room, "session.recording_downloaded");
    onRecordingSaved?.();
  };

  const discardRecording = async () => {
    const confirmed = await showConfirm(
      "Discard this recording?",
      "It will be removed from this page and cannot be recovered. Download it first if you need to keep it.",
      "Discard",
      "Cancel",
    );
    if (!confirmed) return;
    logSessionEvent(room, "session.recording_discarded");
    onRecordingDiscarded?.();
  };

  return (
    <Box>
      {canAuthor && recordedBlob && (
        <Box sx={{ mb: 1.5 }}>
          <Box sx={{ display: "flex", gap: 1 }}>
            <Button
              fullWidth
              variant="contained"
              color="success"
              startIcon={<DownloadIcon />}
              onClick={downloadRecording}
              sx={{ textTransform: "none" }}
            >
              Download recording
            </Button>
            <Button
              variant="outlined"
              color="inherit"
              onClick={discardRecording}
              sx={{ textTransform: "none", flexShrink: 0 }}
            >
              Discard
            </Button>
          </Box>
          {/* Deliberately not called "delete securely". The recording is a Blob in this
              tab's memory; JavaScript cannot overwrite its backing store, and the browser
              may already have spilled it to disk. Discard removes it from the page —
              claiming more than that would be a lie. */}
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.75 }}>
            Kept only in this browser tab — it is never uploaded, and closing the room loses it.
          </Typography>
        </Box>
      )}

      <Box sx={{ display: "flex", gap: 1, mb: 1.5 }}>
        {canAuthor && (
          <Button
            fullWidth
            variant="outlined"
            startIcon={<AddIcon />}
            onClick={() => openCompose("new")}
            sx={{ textTransform: "none" }}
          >
            Create a document
          </Button>
        )}
        {/* Deliberately not gated on `canAuthor`: uploading is open to the client too. */}
        <Button
          fullWidth
          component="label"
          variant="outlined"
          disabled={uploading}
          startIcon={uploading ? <CircularProgress size={16} /> : <UploadFileIcon />}
          sx={{ textTransform: "none" }}
        >
          {uploading ? "Adding…" : "Upload a file"}
          <input
            type="file"
            hidden
            accept={UPLOAD_ACCEPT}
            onChange={(e) => {
              void handleUpload(e.target.files?.[0]);
              // Lets the same file be picked again after a failure.
              e.target.value = "";
            }}
          />
        </Button>
      </Box>

      {docs.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {canAuthor
            ? "Documents made during this session appear here and can be downloaded."
            : "Documents your lawyer creates during this session appear here to download."}
        </Typography>
      ) : (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
          {docs.map((doc) => {
            const isPresented = presentedId === doc.id;
            return (
              <Box
                key={doc.id}
                sx={{
                  border: "1px solid",
                  borderColor: isPresented ? "success.main" : "divider",
                  borderRadius: 1,
                  p: 1.25,
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" noWrap sx={{ fontWeight: 600 }}>
                    {doc.title}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {isPresented ? "Presenting" : doc.author}
                  </Typography>
                </Box>
                {canAuthor && (
                  <Tooltip title="Edit">
                    <IconButton size="small" onClick={() => openCompose(doc)}>
                      <EditOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip title="Download as…">
                  <IconButton
                    size="small"
                    disabled={exportingId === doc.id}
                    onClick={(e) => setExportMenu({ el: e.currentTarget, doc })}
                  >
                    {exportingId === doc.id
                      ? <CircularProgress size={16} />
                      : <DownloadIcon sx={{ fontSize: 16 }} />}
                  </IconButton>
                </Tooltip>
                <Button
                  size="small"
                  variant={isPresented ? "contained" : "outlined"}
                  color={isPresented ? "success" : "primary"}
                  onClick={() => handlePresent(doc, isPresented)}
                  sx={{ textTransform: "none", flexShrink: 0 }}
                >
                  {isPresented ? "Stop" : "Present"}
                </Button>
              </Box>
            );
          })}
        </Box>
      )}

      <Menu
        anchorEl={exportMenu?.el ?? null}
        open={Boolean(exportMenu)}
        onClose={() => setExportMenu(null)}
      >
        {EXPORT_FORMATS.map(({ format, label }) => (
          <MenuItem
            key={format}
            onClick={() => exportMenu && handleDownload(exportMenu.doc, format)}
          >
            {label}
          </MenuItem>
        ))}
      </Menu>

      {/* Compose sheet — light parchment island */}
      <Dialog open={composing !== null} onClose={() => setComposing(null)} maxWidth="sm" fullWidth>
        <Box sx={{ bgcolor: PARCHMENT, color: PARCHMENT_INK }}>
          <Box sx={{ display: "flex", alignItems: "center", px: 3, pt: 2 }}>
            <Typography variant="caption" sx={{ flex: 1, letterSpacing: "0.18em", opacity: 0.7 }}>
              main-dev LAW · PRIVILEGED &amp; CONFIDENTIAL
            </Typography>
            <IconButton size="small" onClick={() => setComposing(null)} sx={{ color: PARCHMENT_INK }}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
          <DialogContent>
            <TextField
              variant="standard"
              placeholder="Document title"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              fullWidth
              disabled={!canAuthor}
              slotProps={{ htmlInput: { style: { fontFamily: '"Cormorant Garamond", serif', fontSize: "1.6rem" } } }}
              sx={{ mb: 2, ...parchmentFieldSx }}
            />
            <Box ref={editorContainerRef} sx={{ minHeight: "400px" }} />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setComposing(null)} sx={{ color: PARCHMENT_INK, textTransform: "none" }}>
              Cancel
            </Button>
            {canAuthor && (
              <Button variant="contained" onClick={saveDraft} sx={{ textTransform: "none" }}>
                Done
              </Button>
            )}
          </DialogActions>
        </Box>
      </Dialog>
    </Box>
  );
}
