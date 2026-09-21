/**
 * Yjs document names for a room's documents.
 *
 * Its own module so the Docs panel and the stage derive the name from one place: the Yjs
 * server's `parseRoomId` rejects any other shape outright, and two call sites building the
 * string themselves is how the stage ends up editing a different document from the panel —
 * which looks like edits silently not saving.
 */
export const bodyDocName = (
  room: string,
  sessionEpoch: number,
  doc: { id: number; kind?: string },
) => `${room}-${sessionEpoch}-${doc.kind === "upload" ? "updoc" : "doc"}-${doc.id}`;
