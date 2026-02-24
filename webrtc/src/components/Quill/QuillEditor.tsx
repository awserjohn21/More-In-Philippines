import React, { useEffect, useRef } from "react";
import Quill from "quill";
import { QuillBinding } from "y-quill";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { useParams } from "react-router-dom";
import { useQuillState } from "../States/QuillStates";
import { htmlToDelta } from "../Utils/QuilltoDelta"
import { WS_URL_YJS } from "../../config/api";
import { generateWord } from "quill-to-word";


import "quill/dist/quill.snow.css"; // Import Quill styles
import { registerClearYjsContent } from "../Utils/RoomUtils";

/** Collaborative Quill editor bound to Yjs over WebSocket; supports selected doc delta and Word export. */
const QuillEditor: React.FC = () => {
  const { room } = useParams(); // Get session key from URL
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const quillInstance = useRef<Quill | null>(null);
  const ytextRef = useRef<Y.Text | null>(null);
  const isQuillReady = useRef(false);

  const selectedQuill = useQuillState((state) => state.selectedQuill);

  /** Creates Yjs doc, WebSocket provider, Quill instance, QuillBinding; registers clearYjsContent; cleanup on unmount. */
  useEffect(() => {
    if (!editorContainerRef.current || quillInstance.current) return;

    // Create a Yjs document
    const ydoc = new Y.Doc();
    const provider = new WebsocketProvider(`${WS_URL_YJS}`, room || "default", ydoc);
    const ytext = ydoc.getText("quill");
    ytextRef.current = ytext;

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
  }, [room]);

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
    <div style={{ width: "100%" }}>
      <div className="d-flex justify-content-end">
        <button onClick={handleDownload}>Download</button>
      </div>


      <div
        ref={editorContainerRef}
        style={{ height: "75vh", width: "100%" }}
      />
    </div>
  );
};

export default QuillEditor;
