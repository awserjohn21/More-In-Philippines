// Per-room display name, cached so a user who already entered it (e.g. via the
// JoinSessionPreview stub) isn't asked again when SessionPage mounts.
const getRoomUserNameKey = (roomId: string) => `session.userName.${roomId}`;

export const readStoredUserName = (roomId?: string) => {
  if (!roomId) return "";
  try {
    return sessionStorage.getItem(getRoomUserNameKey(roomId)) ?? "";
  } catch {
    return "";
  }
};

export const writeStoredUserName = (roomId: string, name: string) => {
  try {
    sessionStorage.setItem(getRoomUserNameKey(roomId), name);
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};

/**
 * Stand-in for a client whose account is a keypair and nothing else. Derived from the key so
 * it is stable — the same person reads the same way in every consultation — and suffixed
 * because two unnamed clients would otherwise be indistinguishable in the roster.
 *
 * The key is public, so showing six characters of it discloses nothing; it is short for
 * legibility, the way a git hash is.
 */
export const placeholderNameFor = (identifier: string | null | undefined): string => {
  const trimmed = identifier?.trim();
  if (!trimmed) return "";
  return `Client ${trimmed.slice(-6)}`;
};

export const clearStoredUserName = (roomId?: string) => {
  if (!roomId) return;
  try {
    sessionStorage.removeItem(getRoomUserNameKey(roomId));
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};
