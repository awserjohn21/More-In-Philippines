import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import Quill from "quill";
import { QuillBinding } from "y-quill";
import DOMPurify from "dompurify";
import type Delta from "quill-delta";

import { downloadBlob, safeFileName } from "../Utils/downloadFile";
import type { RoomDocumentExposure } from "./exitWarnings";
import { bodyDocName } from "./docNames";
import { mountParchmentQuill } from "./parchmentQuill";
import { PARCHMENT, PARCHMENT_INK } from "./sessionPalette";
import { renderDeltaToPdf } from "../Utils/deltaToPdf";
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
  useMediaQuery,
  useTheme,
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
import api, { extractApiError } from "../Utils/apiClient";
import { ATTACHMENT_ACCEPT, formatBytes, resolveAttachmentType } from "../Utils/attachmentPolicy";
import { getCurrentUserId } from "../Utils/AuthContext";
import { useTokenState } from "../States/AuthStates";
import { useProductName } from "../States/BrandingState";

export interface SessionDocMeta {
  id: number;
  title: string;
  author: string;
  /** `upload` bodies live under a doc name participants are allowed to write, so a client
   *  can add a file without being able to write the lawyer's authored documents. Absent on
   *  rows created before uploads existed, which are all authored.
   *
   *  `file` is the binary lane: bytes live in storage behind a `session_documents` row, never
   *  in the CRDT. It has no body, so it cannot be edited, presented or format-converted. */
  kind?: "authored" | "upload" | "file";
  /** `file` only — from the database row. */
  mimeType?: string;
  sizeBytes?: number;
  uploaderId?: number;
}

/** A `session_documents` row as the backend serves it. */
interface SessionDocumentRow {
  id: number;
  uploader_user_id: number;
  filename: string;
  mime_type: string;
  size_bytes: number;
}

/**
 * Identity for merging the two lists. Authored/text ids are `Date.now()` and file ids are
 * database identities, so a bare id can collide across lanes and silently drop a document.
 */
const docKey = (doc: Pick<SessionDocMeta, "id" | "kind">) => `${doc.kind ?? "authored"}:${doc.id}`;

const rowToMeta = (row: SessionDocumentRow): SessionDocMeta => ({
  id: row.id,
  title: row.filename,
  author: "Shared file",
  kind: "file",
  mimeType: row.mime_type,
  sizeBytes: row.size_bytes,
  uploaderId: row.uploader_user_id,
});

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
  /**
   * Present when the document is stored bytes rather than CRDT text. The stage fetches those
   * bytes itself instead of receiving them — see `handlePresent` for why they cannot travel
   * in the broadcast.
   */
  kind?: SessionDocMeta["kind"];
  mimeType?: string;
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
  /** How much of the room's contents this viewer stands to lose by leaving, so the exit
   *  confirmation can say so. Reported from here because this is where both the list and the
   *  ownership test live. */
  onExposureChange?: (exposure: RoomDocumentExposure, isOwningLawyer: boolean) => void;
}

export { PARCHMENT, PARCHMENT_INK } from "./sessionPalette";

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

/** Text uploads are held in the same CRDT as authored documents and sync to every
 *  participant, so they stay text-shaped and small. Everything else takes the binary lane. */
const TEXT_EXTENSIONS = ["txt", "md", "markdown", "html", "htm"];
const MAX_UPLOAD_BYTES = 512 * 1024;

/** Text extensions win the overlap: `.txt` is in both lists and must stay editable. */
const UPLOAD_ACCEPT = [...TEXT_EXTENSIONS.map((e) => `.${e}`), ...ATTACHMENT_ACCEPT.split(",")]
  .filter((ext, i, all) => all.indexOf(ext) === i)
  .join(",");

const isTextLane = (filename: string) =>
  TEXT_EXTENSIONS.includes(filename.slice(filename.lastIndexOf(".") + 1).toLowerCase());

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
  onExposureChange,
}: SessionDocumentsProps) {
  const productName = useProductName();
  const { room } = useParams();
  const theme = useTheme();
  const isNarrow = useMediaQuery(theme.breakpoints.down("sm"));
  const [yjsDocs, setYjsDocs] = useState<SessionDocMeta[]>([]);
  const [fileDocs, setFileDocs] = useState<SessionDocMeta[]>([]);

  const accessToken = useTokenState((state) => state.accessToken);
  const myUserId = useMemo(() => getCurrentUserId(accessToken), [accessToken]);
  /** `rooms.room_id` IS the owning lawyer's `users.id`, so this is the whole ownership test.
   *  A UI hint only — the backend refuses the bytes either way. */
  const isOwningLawyer = myUserId !== null && Number(room) === myUserId;

  /**
   * The uploader's own bytes, kept for this tab's lifetime so a client who hands over a file
   * is not locked out of the thing they just picked off their own disk. Dies on reload, and
   * is never presented as retrieval from the server.
   */
  const ownBytesRef = useRef<Map<number, File>>(new Map());

  /** The CRDT owns authored and text-uploaded documents; the database owns binaries. Merged
   *  on a composite key because the two id spaces are unrelated. */
  const docs = useMemo(() => {
    const seen = new Set<string>();
    return [...yjsDocs, ...fileDocs].filter((doc) => {
      const key = docKey(doc);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [yjsDocs, fileDocs]);

  /**
   * Mirrors the per-row download rule below exactly — a document counts as savable only if
   * this viewer would get an enabled button for it. Anything else is reported as the lawyer's,
   * so the exit warning never sends someone to a control that is greyed out.
   */
  useEffect(() => {
    if (!onExposureChange) return;
    let draftsToSave = 0;
    let lawyerOnly = 0;
    for (const doc of docs) {
      const savable =
        doc.kind === "file"
          ? // `ownBytesRef` is this page's in-memory copy, kept since the upload and lost on
            // reload. `uploaderId` survives it: the server serves a participant their own
            // upload regardless, so after a refresh the button works and must not read as dead.
            isOwningLawyer || ownBytesRef.current.has(doc.id) || doc.uploaderId === myUserId
          : true; // CRDT-backed text exports locally; no server fetch to be refused.
      if (savable) draftsToSave += 1;
      else lawyerOnly += 1;
    }
    onExposureChange({ draftsToSave, lawyerOnly }, isOwningLawyer);
  }, [docs, isOwningLawyer, myUserId, onExposureChange]);

  const refreshFileDocs = useCallback(async () => {
    if (!room) return;
    try {
      const { data } = await api.get<SessionDocumentRow[]>(`/api/session_documents/${room}`);
      setFileDocs(data.map(rowToMeta));
    } catch {
      // Non-fatal: the Yjs list still renders, and the next sync retries.
    }
  }, [room]);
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
  /**
   * The compose sheet's editor host, held as state rather than a ref.
   *
   * A ref cannot be a dependency, so the effect below guarded on `editorContainerRef.current`
   * and bailed whenever it ran before the Dialog's portal had attached its children — and
   * nothing in its dependency array changed afterwards, so it never retried and the document
   * opened with a title field and no body. Whether that happened came down to whether the
   * portal committed before effects, which is exactly the kind of thing that differs between
   * a browser and a test environment. A callback ref re-renders when the node attaches, so
   * the effect runs when there is genuinely somewhere to mount.
   */
  const [editorHost, setEditorHost] = useState<HTMLDivElement | null>(null);

  // Room-level metadata array (stores SessionDocMeta items only)
  useEffect(() => {
    if (!room) return;
    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(`${room}-${sessionEpoch}`, ydoc);
    const yArray = ydoc.getArray<SessionDocMeta>("sessionDocs");
    yArrayRef.current = yArray;

    const sync = () => setYjsDocs([...yArray.toArray()]);
    yArray.observeDeep(sync);
    sync();

    // The Yjs server holds no persistence, so a restart empties the list mid-session. The
    // database rows survive that, and this transition is exactly when to re-read them.
    const onProviderSync = (isSynced: boolean) => {
      if (isSynced) void refreshFileDocs();
    };
    provider.on("sync", onProviderSync);
    void refreshFileDocs();

    return () => {
      provider.off("sync", onProviderSync);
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
  }, [room, sessionEpoch, refreshFileDocs]);

  // Per-document Yjs connection (opened when composing)
  useEffect(() => {
    if (!room || composing === null || !editorHost) return;

    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(bodyDocName(room, sessionEpoch, composing.meta), ydoc);

    const ytext = ydoc.getText("body");

    const quill = mountParchmentQuill(editorHost, {
      editable: canAuthor,
      placeholder: "Start typing — meeting notes, engagement memo, terms agreed…",
    });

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
  }, [room, sessionEpoch, composingId, canAuthor, editorHost]);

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
  /**
   * The binary lane. Bytes go to storage behind a `session_documents` row and never enter the
   * CRDT, so unlike the text lane they survive a Yjs restart and an 8-hour eviction.
   *
   * The client-side type check is UX only — the server sniffs the magic bytes again, since
   * nothing reaching it over the wire is trustworthy.
   */
  const handleBinaryUpload = async (file: File) => {
    if (!room) return;

    const check = resolveAttachmentType(file.name, new Uint8Array(await file.slice(0, 16).arrayBuffer()));
    if (!check.ok) {
      showAlert(check.reason, "warning");
      return;
    }
    if (file.size > check.maxBytes) {
      showAlert(`That file is too large. The limit is ${Math.round(check.maxBytes / (1024 * 1024))} MB.`, "warning");
      return;
    }

    // Said before the upload, not discovered after it: the bytes are the lawyer's alone.
    if (!isOwningLawyer) {
      const confirmed = await showConfirm(
        `Share “${file.name}” with your lawyer?`,
        "Your lawyer will be able to open it. You won't be able to download it back here later, so keep your own copy.",
        "Share",
        "Cancel",
      );
      if (!confirmed) return;
    }

    setUploading(true);
    try {
      const { data } = await api.post<SessionDocumentRow>(`/api/session_documents/${room}`, file, {
        // Encoded because header values are latin-1 — a raw "ñ" makes the browser throw.
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Filename": encodeURIComponent(file.name),
        },
      });
      const meta = rowToMeta(data);
      ownBytesRef.current.set(data.id, file);
      setFileDocs((prev) => [...prev.filter((d) => d.id !== meta.id), meta]);

      // The row is what makes the file real, so a disconnected CRDT is a missed live update,
      // not a lost file — the other participant sees it on their next list refresh. This is
      // why it warns where the text lane, whose only record IS the CRDT, throws.
      const arr = yArrayRef.current;
      if (arr) arr.push([meta]);
      else console.warn("[session-docs] uploaded, but the live list is disconnected");

      logSessionEvent(room, "session.document_uploaded", meta.id);
      showAlert(`Shared “${meta.title}”.`, "success");
    } catch (err) {
      showAlert(extractApiError(err), "danger");
    } finally {
      setUploading(false);
    }
  };

  const handleUpload = async (file: File | undefined) => {
    if (!file || !room) return;
    // Routed on extension before the file is read, so a 40 MB video is never `file.text()`'d.
    if (!isTextLane(file.name)) {
      await handleBinaryUpload(file);
      return;
    }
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
        // On demand, matching the two screening pages. `pdfDocument` is the only module that
        // pulls in jspdf; importing it statically here put jspdf in the main bundle anyway and
        // made both of their dynamic imports ineffective — the bundler says so outright.
        const { createPdfDoc, pdfToBlob } = await import("../Utils/pdfDocument");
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

  /** Stored bytes come back as they were uploaded — there is no body to convert. */
  const handleFileDownload = async (doc: SessionDocMeta) => {
    if (!room) return;
    const own = ownBytesRef.current.get(doc.id);
    if (own) {
      // Their own file, still in this tab. Not a fetch from the server.
      downloadBlob(own, doc.title);
      return;
    }
    setExportingId(doc.id);
    try {
      const { data } = await api.get<Blob>(`/api/session_documents/${room}/${doc.id}/content`, {
        responseType: "blob",
      });
      downloadBlob(data, doc.title);
      logSessionEvent(room, "session.document_downloaded", doc.id);
    } catch {
      showAlert("Could not download that file. Check your connection and try again.", "danger");
    } finally {
      setExportingId(null);
    }
  };

  const handlePresent = async (doc: SessionDocMeta, isPresented: boolean) => {
    if (isPresented) {
      onPresentChange?.(null);
      return;
    }
    if (!room) return;
    try {
      // Presented **by reference**, never by value — for an authored body exactly as for a
      // stored binary. The broadcast goes over the presence socket, whose codec caps a frame
      // at 64 KiB and which keeps the payload in server memory to replay to late joiners.
      //
      // The body used to be read over a transient Yjs connection and shipped inside this
      // frame, left over from when the stage rendered a sanitised snapshot. The stage now
      // mounts `PresentedDocument`, which binds to the same Yjs document and never reads
      // `body` — so that payload was unused, and a document of more than a few pages pushed
      // the frame past the codec's limit, at which point *nothing* arrived and the room
      // simply never saw the document. Sending the metadata alone also makes Present
      // immediate rather than waiting up to 8s on the body read.
      //
      // Recipients obtain the content themselves: the live Yjs document for an authored
      // body, and for a stored binary the download route, which the backend permits for
      // exactly the document on their room's stage.
      onPresentChange?.({ ...doc, body: "" });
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
            const isFile = doc.kind === "file";
            const isPresented = presentedId === doc.id;
            // Their own upload stays available from memory; everyone else needs the server,
            // which serves the owning lawyer alone. Computed so no button is rendered that 403s.
            // Must stay identical to the exposure rule above, or the exit warning promises a
            // save this button refuses. `uploaderId` covers the post-reload case, where the
            // in-memory copy is gone but the server still serves an uploader their own file.
            const canDownloadFile =
              isOwningLawyer || ownBytesRef.current.has(doc.id) || doc.uploaderId === myUserId;
            return (
              <Box
                key={docKey(doc)}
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
                    {isFile && doc.sizeBytes ? ` · ${formatBytes(doc.sizeBytes)}` : ""}
                  </Typography>
                </Box>
                {canAuthor && !isFile && (
                  <Tooltip title="Edit">
                    <IconButton size="small" onClick={() => openCompose(doc)}>
                      <EditOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip
                  title={
                    isFile
                      ? canDownloadFile
                        ? "Download"
                        : "Only your lawyer can open this file"
                      : "Download as…"
                  }
                >
                  {/* Span so the tooltip still fires on the disabled button. */}
                  <span>
                    <IconButton
                      size="small"
                      disabled={exportingId === doc.id || (isFile && !canDownloadFile)}
                      onClick={(e) =>
                        isFile ? handleFileDownload(doc) : setExportMenu({ el: e.currentTarget, doc })
                      }
                    >
                      {exportingId === doc.id
                        ? <CircularProgress size={16} />
                        : <DownloadIcon sx={{ fontSize: 16 }} />}
                    </IconButton>
                  </span>
                </Tooltip>
                {/* Binaries present too now: the stage fetches the bytes rather than
                    receiving them, so there is no HTML to need. */}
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
      {/* Full screen on a phone: the editor asks for 400px of height inside a dialog that MUI
          margins down to roughly 296px wide, which is not a surface anyone can draft in. */}
      <Dialog open={composing !== null} onClose={() => setComposing(null)} maxWidth="sm" fullWidth fullScreen={isNarrow}>
        {/* Full screen, the parchment and the writing area have to stretch, or the bottom half stays dark. */}
        <Box sx={{ bgcolor: PARCHMENT, color: PARCHMENT_INK, ...(isNarrow && { flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }) }}>
          <Box sx={{ display: "flex", alignItems: "center", px: 3, pt: 2 }}>
            <Typography variant="caption" sx={{ flex: 1, letterSpacing: "0.18em", opacity: 0.7 }}>
              {productName.toUpperCase()} · PRIVILEGED &amp; CONFIDENTIAL
            </Typography>
            <IconButton size="small" onClick={() => setComposing(null)} sx={{ color: PARCHMENT_INK }}>
              <CloseIcon fontSize="small" />
            </IconButton>
          </Box>
          <DialogContent sx={isNarrow ? { flex: 1, display: "flex", flexDirection: "column" } : undefined}>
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
            <Box ref={setEditorHost} sx={{ minHeight: "400px", ...(isNarrow && { flex: 1, display: "flex", flexDirection: "column", "& .ql-container": { flex: 1 } }) }} />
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
