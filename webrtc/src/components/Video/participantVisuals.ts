/** Shared participant-avatar helpers, used by both the video tiles and the room
 *  panel's People tab. Kept out of VideoConference.tsx so exporting them doesn't
 *  break that file's fast-refresh boundary. */

export const getInitials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("");

/** Hash a peer id into a real theme token, so participants are visually distinct
 *  without inventing colours. Same approach the chat tabs use. */
export const tintFor = (seed: string): "primary.main" | "success.main" | "warning.main" | "info.main" | "error.main" => {
  const keys = ["primary.main", "success.main", "warning.main", "info.main", "error.main"] as const;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  return keys[Math.abs(hash) % keys.length];
};
