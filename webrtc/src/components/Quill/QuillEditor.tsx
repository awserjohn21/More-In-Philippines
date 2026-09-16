import React, { useEffect, useRef, useState } from "react";
import { useMediaQuery, useTheme } from "@mui/material";
import Quill from "quill";
import { QuillBinding } from "y-quill";
import * as Y from "yjs";
import { createAuthedProvider } from "../Utils/yjsProvider";
import { useParams } from "react-router-dom";
import { useQuillState } from "../States/QuillStates";
import { htmlToDelta } from "../Utils/QuilltoDelta"
import { generateWord } from "quill-to-word";


import "quill/dist/quill.snow.css"; // Import Quill styles
import { registerClearYjsContent } from "../Utils/RoomUtils";

interface QuillEditorProps {
  /** Scopes the shared document to one session. Without it every consultation in this
   *  room would reuse one Yjs doc, so the previous client's draft would still be on
   *  screen for the next one. */
  sessionEpoch: number;
  /** Fill the parent instead of claiming a fixed slice of the viewport. The room's body
   *  band is already `100vh` minus the 52px header and 82px control bar, so a `75vh`
   *  editor plus its toolbar and status line overflowed it and put a scrollbar on the
   *  band. Callers outside the room keep the viewport-relative sizing. */
  fillHeight?: boolean;
}

/** Collaborative Quill editor bound to Yjs over WebSocket; supports selected doc delta and Word export. */
const QuillEditor: React.FC<QuillEditorProps> = ({ sessionEpoch, fillHeight = false }) => {
  const { room } = useParams(); // Get session key from URL
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const quillInstance = useRef<Quill | null>(null);
  const ytextRef = useRef<Y.Text | null>(null);
  const isQuillReady = useRef(false);

  const selectedQuill = useQuillState((state) => state.selectedQuill);
  // y-websocket retries with backoff on its own — this only surfaces that state to
  // the user. Without it, a dropped Yjs connection (mobile page suspend, backend
  // restart) is invisible: both sides keep typing into their own private document
  // and never find out they've stopped syncing.
  const [syncStatus, setSyncStatus] = useState<"connecting" | "connected" | "disconnected">("connecting");
  // Matches SessionPage.tsx's own breakpoint for when its editor/video columns
  // stack (flexDirection: { xs: "column", lg: "row" }) — a fixed 75vh editor
  // height never shrank for that stacked case, leaving the video column below
  // it with little to no room and reading as "fixed" regardless of viewport.
  const theme = useTheme();
  const isStackedLayout = useMediaQuery(theme.breakpoints.down("lg"));

  /** Creates Yjs doc, WebSocket provider, Quill instance, QuillBinding; registers clearYjsContent; cleanup on unmount. */
  useEffect(() => {
    if (!editorContainerRef.current || quillInstance.current) return;
    // Was `room || "default"`. The document server only accepts numeric room names now, so
    // that fallback would 403 on every reconnect instead of failing visibly — and it masked
    // the real precondition, which is that this component only makes sense inside a room.
    if (!room) return;

    // Create a Yjs document
    const ydoc = new Y.Doc();
    const provider = createAuthedProvider(`${room}-${sessionEpoch}`, ydoc);
    const ytext = ydoc.getText("quill");
    ytextRef.current = ytext;

    setSyncStatus("connecting");
    provider.on("status", ({ status }: { status: "connecting" | "connected" | "disconnected" }) => {
      setSyncStatus(status);
    });
    provider.on("connection-error", (event: unknown) => {
      console.error("🛑 Yjs connection error", event);
      setSyncStatus("disconnected");
    });

    registerClearYjsContent(ytext);
    useQuillState.getState().clearYjsContent(); // also clear local state

    // Create a new editor only if not already initialized
    const editorElement = document.createElement("div");
    editorContainerRef.current.innerHTML = ""; // Clear any existing elements
    editorContainerRef.current.appendChild(editorElement);

    quillInstance.current = new Quill(editorElement, {
      theme: "snow",
      placeholder: "Start typing...",
      modules: {
        toolbar: [
          [{ header: [1, 2, false] }],
          ["bold", "italic", "underline"],
          [{ list: "ordered" }, { list: "bullet" }],
          ["blockquote", "code-block"],
          ["link", "image"],
          ["clean"]
        ]
      }
    });

    new QuillBinding(ytext, quillInstance.current, provider.awareness);
    isQuillReady.current = true;
    if (isQuillReady.current) {
      console.log("Quill is ready");
    }
    return () => {
      provider.destroy();
      ydoc.destroy();
      quillInstance.current = null;
    };
  }, [room, sessionEpoch]);

  /** When selectedQuill changes, applies its HTML-as-delta to Yjs text. */
  useEffect(() => {
    const ytext = ytextRef.current;
    if (!isQuillReady.current || !ytext || !selectedQuill) {
      console.log("Skipping delta apply: Not ready or no selectedQuill");
      return;
    }

    try {
      // Convert HTML string to Delta
      const delta = htmlToDelta(selectedQuill);

      // Clear existing Yjs text
      const len = ytext.length;
      if (len > 0) ytext.delete(0, len);

      // Apply new Delta ops to Yjs text
      ytext.applyDelta(delta.ops);

      console.log("✅ Delta applied from HTML in selectedQuill");
    } catch (err) {
      console.error("❌ Error applying delta:", err);
    }
  }, [selectedQuill]);

  /** Exports current Quill content as a DOCX file and triggers download. */
  const handleDownload = async () => {
    if (!quillInstance.current) {
      console.error("Quill instance not available");
      return;
    }

    try {
      // Get the Quill delta content
      const delta = quillInstance.current.getContents();

      // Convert to DOCX blob
      const docxBlob = await generateWord(delta, { exportAs: 'blob' }) as Blob;

      // Create download link
      const url = URL.createObjectURL(docxBlob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `document-${new Date().toISOString().split('T')[0]}.docx`;

      // Trigger download
      document.body.appendChild(link);
      link.click();

      // Cleanup
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      console.log("✅ Document downloaded successfully");
    } catch (error) {
      console.error("❌ Error downloading document:", error);
    }
  }

  return (
    <div
      style={
        fillHeight
          ? { width: "100%", height: "100%", display: "flex", flexDirection: "column", minHeight: 0 }
          : { width: "100%" }
      }
    >
      {syncStatus === "disconnected" && (
        <div
          style={{
            padding: "6px 12px",
            marginBottom: 6,
            borderRadius: 4,
            background: "#fff3cd",
            color: "#664d03",
            fontSize: "0.85rem",
            fontWeight: 600,
          }}
        >
          Document not syncing — reconnecting…
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button onClick={handleDownload}>Download</button>
      </div>


      <div
        ref={editorContainerRef}
        style={
          fillHeight
            ? { flex: 1, minHeight: 0, width: "100%", display: "flex", flexDirection: "column" }
            : { height: isStackedLayout ? "50vh" : "75vh", width: "100%" }
        }
      />
    </div>
  );
};

export default QuillEditor;
