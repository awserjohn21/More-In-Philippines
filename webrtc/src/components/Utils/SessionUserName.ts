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

export const clearStoredUserName = (roomId?: string) => {
  if (!roomId) return;
  try {
    sessionStorage.removeItem(getRoomUserNameKey(roomId));
  } catch {
    // No-op when sessionStorage is unavailable.
  }
};
