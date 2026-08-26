import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import Quill from "quill";
import { QuillBinding } from "y-quill";
import {
  Box,
  Button,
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
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import CloseIcon from "@mui/icons-material/Close";
import { WS_URL_YJS } from "../../config/api";

export interface SessionDocMeta {
  id: number;
  title: string;
  author: string;
}

export interface SessionDoc {
  id: number;
  title: string;
  body: string;
  author: string;
}

interface SessionDocumentsProps {
  userName: string;
  presentedId?: number | null;
  onPresentChange?: (doc: SessionDoc | null) => void;
  canAuthor?: boolean;
  recordedBlob?: Blob | null;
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

const downloadDoc = (doc: SessionDoc) => {
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${doc.title}</title><style>body { font-family: "Cormorant Garamond", serif; color: ${PARCHMENT_INK}; background: ${PARCHMENT}; padding: 2rem; } h1, h2, h3 { font-family: "Cormorant Garamond", serif; } strong { font-weight: 600; }</style></head><body><h1>${doc.title}</h1><p style="opacity: 0.7;">${doc.author}</p>${doc.body || "<p>This document is empty.</p>"}</body></html>`;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${doc.title.trim() || "document"}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

/** Fetch a document's body HTML from a transient Yjs connection (no live provider). */
const getDocBodyHtml = async (room: string, docId: number): Promise<string> => {
  return new Promise((resolve) => {
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(
      WS_URL_YJS,
      `${room}-doc-${docId}`,
      ydoc
    );

    const checkSync = () => {
      const ytext = ydoc.getText("body");
      const html = ytext.toDelta().map((d: any) => {
        if (!d.insert) return "";
        const text = typeof d.insert === "string" ? d.insert : "";
        if (!d.attributes) return escapeHtml(text);
        const attrs = d.attributes;
        let result = text;
        if (attrs.bold) result = `<strong>${result}</strong>`;
        if (attrs.italic) result = `<em>${result}</em>`;
        if (attrs.underline) result = `<u>${result}</u>`;
        if (attrs.code) result = `<code>${result}</code>`;
        return result;
      }).join("");

      provider.destroy();
      ydoc.destroy();
      resolve(html || "<p>This document is empty.</p>");
    };

    setTimeout(checkSync, 200);
  });
};

const escapeHtml = (text: string) => {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  };
  return text.replace(/[&<>"']/g, (c) => map[c]);
};

export default function SessionDocuments({
  userName,
  presentedId,
  onPresentChange,
  canAuthor = true,
  recordedBlob,
}: SessionDocumentsProps) {
  const { room } = useParams();
  const [docs, setDocs] = useState<SessionDocMeta[]>([]);
  const [composing, setComposing] = useState<SessionDocMeta | "new" | null>(null);
  const [draftTitle, setDraftTitle] = useState("");

  const yArrayRef = useRef<Y.Array<any> | null>(null);
  const ydocRef = useRef<Y.Doc | null>(null);
  const providerRef = useRef<WebsocketProvider | null>(null);
  const quillRef = useRef<Quill | null>(null);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);

  // Room-level metadata array (stores SessionDocMeta items only)
  useEffect(() => {
    if (!room) return;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL_YJS, room, ydoc);
    const yArray = ydoc.getArray<any>("sessionDocs");
    yArrayRef.current = yArray;

    const sync = () => setDocs([...yArray.toArray()]);
    yArray.observeDeep(sync);
    sync();

    return () => {
      yArray.unobserve(sync);
      provider.disconnect();
      yArrayRef.current = null;
    };
  }, [room]);

  // Per-document Yjs connection (opened when composing)
  useEffect(() => {
    if (!room || composing === null || !editorContainerRef.current) return;

    const docId = composing === "new" ? Date.now() : composing.id;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(
      WS_URL_YJS,
      `${room}-doc-${docId}`,
      ydoc
    );

    ydocRef.current = ydoc;
    providerRef.current = provider;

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

    quillRef.current = quill;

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
    new QuillBinding(ytext, quill, canAuthor ? provider.awareness : undefined);

    return () => {
      provider.destroy();
      ydoc.destroy();
      quillRef.current = null;
      ydocRef.current = null;
      providerRef.current = null;
    };
  }, [room, composing, canAuthor]);

  const openCompose = (doc: SessionDocMeta | "new") => {
    setComposing(doc);
    setDraftTitle(doc === "new" ? "" : doc.title);
  };

  const saveDraft = () => {
    const arr = yArrayRef.current;
    if (!arr || composing === null) return;
    const title = draftTitle.trim() || "Untitled document";

    if (composing === "new") {
      arr.push([{ id: Date.now(), title, author: userName }]);
    } else {
      const i = arr.toArray().findIndex((d) => d.id === composing.id);
      if (i !== -1) {
        arr.delete(i, 1);
        arr.insert(i, [{ ...composing, title }]);
      }
    }
    setComposing(null);
  };

  const downloadRecording = () => {
    if (!recordedBlob) return;
    const url = URL.createObjectURL(recordedBlob);
    const link = document.createElement("a");
    link.href = url;
    const timestamp = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
    link.download = `recording-${room}-${timestamp}.webm`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <Box>
      {canAuthor && recordedBlob && (
        <Button
          fullWidth
          variant="contained"
          color="success"
          startIcon={<DownloadIcon />}
          onClick={downloadRecording}
          sx={{ textTransform: "none", mb: 1.5 }}
        >
          Download recording
        </Button>
      )}

      {canAuthor && (
        <Button
          fullWidth
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={() => openCompose("new")}
          sx={{ textTransform: "none", mb: 1.5 }}
        >
          Create a document
        </Button>
      )}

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
                <Tooltip title="Download">
                  <IconButton
                    size="small"
                    onClick={async () => {
                      const html = await getDocBodyHtml(room!, doc.id);
                      downloadDoc({ ...doc, body: html });
                    }}
                  >
                    <DownloadIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Tooltip>
                <Button
                  size="small"
                  variant={isPresented ? "contained" : "outlined"}
                  color={isPresented ? "success" : "primary"}
                  onClick={() => {
                    getDocBodyHtml(room!, doc.id).then((html) => {
                      onPresentChange?.(
                        isPresented ? null : { ...doc, body: html }
                      );
                    });
                  }}
                  sx={{ textTransform: "none", flexShrink: 0 }}
                >
                  {isPresented ? "Stop" : "Present"}
                </Button>
              </Box>
            );
          })}
        </Box>
      )}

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
