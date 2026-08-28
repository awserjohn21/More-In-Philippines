import api from "./apiClient";

/**
 * Room actions worth an audit record. Must stay in sync with `ALLOWED_EVENTS` in
 * `src-rust/src/components/api/session_events.rs` — the backend rejects anything else, so
 * a drift here shows up as a 400 rather than a silently missing log line.
 */
export type SessionEventType =
  | "session.recording_started"
  | "session.recording_stopped"
  | "session.recording_downloaded"
  | "session.recording_discarded"
  | "session.document_created"
  | "session.document_uploaded"
  | "session.document_downloaded"
  | "session.document_presented";

/**
 * Reports a room action for the audit log. Fire-and-forget by design: an audit write must
 * never block or fail the action it describes, and the backend's `log_event` is itself
 * fire-and-forget for the same reason.
 *
 * Silently no-ops when the room id is not numeric, which happens only if the route param
 * is malformed — there is no useful recovery, and throwing here would break the caller.
 */
export function logSessionEvent(
  room: string | undefined,
  eventType: SessionEventType,
  documentId?: number,
): void {
  const roomId = Number(room);
  if (!Number.isInteger(roomId)) return;

  api
    .post("/api/session_events", {
      room_id: roomId,
      event_type: eventType,
      ...(documentId !== undefined ? { document_id: documentId } : {}),
    })
    .catch(() => {
      /* audit logging must never surface to the user */
    });
}
