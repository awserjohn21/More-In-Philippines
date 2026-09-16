import { useEffect, useState } from "react";
import { Alert, Box, CircularProgress, Typography } from "@mui/material";

import api, { extractApiError } from "../Utils/apiClient";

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
 */
interface Props {
  room: string;
  documentId: number;
  title: string;
  mimeType?: string;
}

export default function PresentedFile({ room, documentId, title, mimeType }: Props) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    setObjectUrl(null);
    setError(null);

    (async () => {
      try {
        const { data } = await api.get<Blob>(
          `/api/session_documents/${room}/${documentId}/content`,
          { responseType: "blob" },
        );
        if (cancelled) return;
        created = URL.createObjectURL(data);
        setObjectUrl(created);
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
      // Revoked on teardown, not after rendering: the element is still reading from it, and
      // presenting can be stopped and restarted repeatedly in one session.
      if (created) URL.revokeObjectURL(created);
    };
  }, [room, documentId]);

  if (error) {
    return <Alert severity="warning" sx={{ mt: 2 }}>{error}</Alert>;
  }
  if (!objectUrl) {
    return (
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, py: 4, justifyContent: "center" }}>
        <CircularProgress size={20} />
        <Typography variant="body2">Loading {title}…</Typography>
      </Box>
    );
  }

  const isImage = (mimeType ?? "").startsWith("image/");
  if (isImage) {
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
      type={mimeType || "application/pdf"}
      sx={{ display: "block", width: "100%", height: "100%", minHeight: 360, border: 0 }}
    >
      <Typography variant="body2" sx={{ py: 2 }}>
        This file cannot be shown inline. Share your screen to present it instead.
      </Typography>
    </Box>
  );
}
