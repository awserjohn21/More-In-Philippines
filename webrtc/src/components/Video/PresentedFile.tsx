// Shows the file someone is presenting in a call to everyone else: a Word file, an image or a
// PDF. This runs when the user presses Present on an uploaded file, or joins while one is shown;
// problems look like "Loading…" that never ends, a warning instead of the file, or a blank stage.
import { useEffect, useState } from "react";
import { Alert, Box, CircularProgress, Typography } from "@mui/material";

import api, { extractApiError } from "../Utils/apiClient";
import { PARCHMENT } from "./SessionDocuments";
import { resolvePresentLane } from "./presentableFile";
import { renderDocxSafely } from "./safeDocxRender";

/** Just enough edge to read as a sheet of paper once the page shares the panel's colour. */
const PAGE_EDGE = "rgba(16, 45, 55, 0.14)";

/**
 * A stored document on the room's stage.
 *
 * Presented **by reference**: the broadcast carries only which document it is, and each
 * viewer fetches the bytes. That is not an optimisation — the presence socket caps a frame at
 * 64 KiB and holds the payload in server memory to replay to late joiners, so a file inlined
 * as a data URI would be dropped on the way out and would sit there if it were not.
 *
 * The backend allows this fetch for any room participant, but only for the document currently
 * being presented to them. Everything else in the room stays lawyer-only, so a viewer can see
 * what is on the stage and still cannot enumerate what is not.
 *
 * Because every viewer already holds the bytes, a `.docx` is rendered in each browser rather
 * than converted once and shared — which is what keeps it clear of the frame cap entirely.
 */
interface Props {
  room: string;
  documentId: number;
  title: string;
  /**
   * The presenter's claim about the type, from the presence broadcast — a hint for the
   * loading state only. It is peer-supplied and never validated, so the render path below
   * prefers the type the *server* put on the response, which comes from the upload
   * allow-list rather than from any client.
   */
  mimeType?: string;
}

export default function PresentedFile({ room, documentId, title, mimeType }: Props) {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [docxHost, setDocxHost] = useState<HTMLDivElement | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The server's Content-Type wins wherever it exists: `blob.type` is set from the download
  // response, which `api::session_documents` fills from the stored row's allow-listed MIME.
  // The broadcast hint is the fallback, used only before the bytes land.
  const effectiveMime = blob?.type || mimeType;
  const lane = resolvePresentLane(effectiveMime, title);

  useEffect(() => {
    let cancelled = false;
    setBlob(null);
    setError(null);

    (async () => {
      try {
        const { data } = await api.get<Blob>(
          `/api/session_documents/${room}/${documentId}/content`,
          { responseType: "blob" },
        );
        if (!cancelled) setBlob(data);
      } catch (err) {
        // `responseType: "blob"` applies to the error body too, so the server's JSON envelope
        // arrives as a Blob and `extractApiError` cannot see into it — it would report
        // "Request failed with status code 403" instead of what actually went wrong. Read the
        // blob back before giving up on it.
        let message = extractApiError(err);
        const body = (err as { response?: { data?: unknown } })?.response?.data;
        if (body instanceof Blob) {
          try {
            const parsed = JSON.parse(await body.text()) as { error?: string };
            if (parsed.error) message = parsed.error;
          } catch {
            // Not the JSON envelope; keep the generic message.
          }
        }
        if (!cancelled) setError(message);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [room, documentId]);

  // Only the lanes that hand a URL to an element need one, and the URL must outlive the render
  // that uses it — presenting can be stopped and restarted repeatedly in one session, so this
  // revokes on teardown rather than after painting.
  useEffect(() => {
    if (!blob || lane === "docx") return;
    const url = URL.createObjectURL(blob);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
      setObjectUrl(null);
    };
  }, [blob, lane]);

  useEffect(() => {
    if (lane !== "docx" || !blob || !docxHost) return;
    let cancelled = false;
    docxHost.replaceChildren();

    (async () => {
      try {
        await renderDocxSafely(blob, docxHost, {
          className: "docx",
          inWrapper: true,
          // The parts that make it a legal document rather than prose. Read-only display can
          // keep all of them, which is why presenting is not subject to the fidelity loss that
          // rules out editing a DOCX through Quill.
          renderHeaders: true,
          renderFooters: true,
          renderFootnotes: true,
          renderEndnotes: true,
          renderChanges: true,
          renderComments: true,
          breakPages: true,
        });
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? `This document could not be displayed: ${err.message}`
              : "This document could not be displayed.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [lane, blob, docxHost]);

  if (error) {
    return <Alert severity="warning" sx={{ mt: 2 }}>{error}</Alert>;
  }

  if (lane === "docx") {
    return (
      <Box
        // Scrolls on its own: the renderer lays the file out as real pages at their real width,
        // which will not fit the stage on any layout.
        sx={{
          height: "100%",
          overflow: "auto",
          // The renderer's own chrome is a grey tray under white pages, which reads as a
          // foreign window dropped onto the parchment. Both are dissolved into the panel and
          // the page is carried on a hairline and a soft shadow instead.
          "& .docx-wrapper": { background: "transparent", padding: 0 },
          "& .docx-wrapper > section.docx": {
            mx: "auto",
            my: 1.5,
            bgcolor: PARCHMENT,
            border: `1px solid ${PAGE_EDGE}`,
            boxShadow: "0 1px 10px rgba(16, 45, 55, 0.08)",
          },
        }}
      >
        <div ref={setDocxHost} />
        {!blob && <Loading title={title} />}
      </Box>
    );
  }

  if (!objectUrl) return <Loading title={title} />;

  if (lane === "image") {
    return (
      <Box
        component="img"
        src={objectUrl}
        alt={title}
        sx={{ display: "block", maxWidth: "100%", maxHeight: "100%", mx: "auto", objectFit: "contain" }}
      />
    );
  }

  // Anything else — PDFs above all — goes to the browser's own viewer. An <object> rather than
  // an <iframe>: Chrome refuses to navigate an iframe to a blob/data PDF, and <object> gives a
  // fallback path for a type the browser will not display inline.
  return (
    <Box
      component="object"
      data={objectUrl}
      type={effectiveMime || "application/pdf"}
      sx={{ display: "block", width: "100%", height: "100%", minHeight: 360, border: 0 }}
    >
      <Typography variant="body2" sx={{ py: 2 }}>
        This file cannot be shown inline. Share your screen to present it instead.
      </Typography>
    </Box>
  );
}

function Loading({ title }: { title: string }) {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 4, justifyContent: "center" }}>
      <CircularProgress size={20} />
      <Typography variant="body2">Loading {title}…</Typography>
    </Box>
  );
}
