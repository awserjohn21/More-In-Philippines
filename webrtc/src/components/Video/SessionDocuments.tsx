import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  IconButton,
  TextField,
  Tooltip,
  Typography,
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
  /** Display name stamped on documents this participant creates. */
  userName: string;
  /** Currently presented document id, owned by the room so the stage can render it. */
  presentedId?: number | null;
  onPresentChange?: (doc: SessionDoc | null) => void;
  /**
   * Whether this participant may author documents (create and edit). Clients are
   * read-only so the lawyer keeps editorial control of the record; they can still
   * download and present what exists.
   *
   * UI-level only. Session documents live in a Yjs array synced over y-websocket
   * with no server-side authorisation, so this hides the affordance — it does not
   * enforce anything against a modified client. Real enforcement needs the
   * documents to move behind the backend, which is Stage 6 phase 4 work.
   */
  canAuthor?: boolean;
}

/** Serif-on-parchment, per the brief: the compose sheet and the presented page are
 *  a deliberate light island inside the dark room, not a theming mistake. */
export const PARCHMENT = "#F7EDE4";
export const PARCHMENT_INK = "#102D37";

/** The compose sheet is a light parchment surface inside the always-dark room, so
 *  MUI inputs inherit roomTheme's near-white text.primary and render illegibly on
 *  it. The wrapper's `color` does not reach them — MUI sets input colour itself —
 *  so the ink has to be applied to the input, placeholder and underline directly. */
const parchmentFieldSx = {
  "& .MuiInputBase-input": { color: PARCHMENT_INK },
  "& .MuiInputBase-input::placeholder": { color: PARCHMENT_INK, opacity: 0.55 },
  "& .MuiInput-underline:before": { borderBottomColor: alpha(PARCHMENT_INK, 0.42) },
  "& .MuiInput-underline:hover:not(.Mui-disabled):before": { borderBottomColor: alpha(PARCHMENT_INK, 0.7) },
  "& .MuiInput-underline:after": { borderBottomColor: PARCHMENT_INK },
};

const downloadDoc = (doc: SessionDoc) => {
  // Download is the only export path the brief allows, so it has to be a real
  // file write rather than a copy-to-clipboard or a server round-trip.
  const blob = new Blob([`${doc.title}\n\n${doc.body}`], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${doc.title.trim() || "document"}.txt`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

/**
 * Session-scoped documents for the room panel's Docs tab.
 *
 * Backed by a Yjs array so every participant sees the same list — the same
 * transport chat uses. NOTE: the doc name is the room id, so documents persist
 * across sessions in the same room; they are session documents by intent, not
 * yet by enforcement.
 */
export default function SessionDocuments({ userName, presentedId, onPresentChange, canAuthor = true }: SessionDocumentsProps) {
  const { room } = useParams();
  const [docs, setDocs] = useState<SessionDoc[]>([]);
  const [composing, setComposing] = useState<SessionDoc | "new" | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const yArrayRef = useRef<Y.Array<SessionDoc> | null>(null);

  useEffect(() => {
    if (!room) return;
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(WS_URL_YJS, room, ydoc);
    const yArray = ydoc.getArray<SessionDoc>("sessionDocs");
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

  const openCompose = (doc: SessionDoc | "new") => {
    setComposing(doc);
    setDraftTitle(doc === "new" ? "" : doc.title);
    setDraftBody(doc === "new" ? "" : doc.body);
  };

  const saveDraft = () => {
    const arr = yArrayRef.current;
    if (!arr || composing === null) return;
    const title = draftTitle.trim() || "Untitled document";

    if (composing === "new") {
      arr.push([{ id: Date.now(), title, body: draftBody, author: userName }]);
    } else {
      // Yjs arrays have no in-place replace, so swap the entry at its index.
      const i = arr.toArray().findIndex((d) => d.id === composing.id);
      if (i !== -1) {
        arr.delete(i, 1);
        arr.insert(i, [{ ...composing, title, body: draftBody }]);
      }
    }
    setComposing(null);
  };

  return (
    <Box>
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
                {/* Gated with Create: hiding one but not the other would still let a
                    client rewrite the lawyer's document, which defeats the point. */}
                {canAuthor && (
                  <Tooltip title="Edit">
                    <IconButton size="small" onClick={() => openCompose(doc)}>
                      <EditOutlinedIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                )}
                <Tooltip title="Download">
                  <IconButton size="small" onClick={() => downloadDoc(doc)}>
                    <DownloadIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                </Tooltip>
                <Button
                  size="small"
                  variant={isPresented ? "contained" : "outlined"}
                  color={isPresented ? "success" : "primary"}
                  onClick={() => onPresentChange?.(isPresented ? null : doc)}
                  sx={{ textTransform: "none", flexShrink: 0 }}
                >
                  {isPresented ? "Stop" : "Present"}
                </Button>
              </Box>
            );
          })}
        </Box>
      )}

      {/* Compose sheet — light parchment island, per the brief. */}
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
              slotProps={{ htmlInput: { style: { fontFamily: '"Cormorant Garamond", serif', fontSize: "1.6rem" } } }}
              sx={{ mb: 2, ...parchmentFieldSx }}
            />
            <TextField
              placeholder="Start typing — meeting notes, an engagement memo, terms agreed on the call…"
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              fullWidth
              multiline
              minRows={10}
              variant="standard"
              slotProps={{
                input: { disableUnderline: true },
                htmlInput: { style: { fontFamily: '"Cormorant Garamond", serif', fontSize: "1.05rem" } },
              }}
              sx={parchmentFieldSx}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Typography variant="caption" sx={{ flex: 1, opacity: 0.7 }}>
              {draftBody.trim() ? `${draftBody.trim().split(/\s+/).length} words` : "0 words"}
            </Typography>
            <Button onClick={() => setComposing(null)} sx={{ color: PARCHMENT_INK, textTransform: "none" }}>
              Cancel
            </Button>
            <Button variant="contained" onClick={saveDraft} sx={{ textTransform: "none" }}>
              Save
            </Button>
          </DialogActions>
        </Box>
      </Dialog>
    </Box>
  );
}
