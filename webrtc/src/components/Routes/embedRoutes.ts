import { matchPath } from "react-router-dom";

export const EMBED_PREFIX = "/app";

// Only pages the embedding app can reach. Anything else (a video room, login) must keep its
// normal URL, so a path missing from this list is deliberately left unprefixed.
export const EMBED_PATHS = [
  "/admin/dashboard",
  "/admin/calendar",
  "/admin/clients",
  "/admin/counsel",
  "/admin/gain",
  "/admin/bookings/:id",
  "/lawyer/screening",
  "/profile",
  "/home",
  "/consultations",
  "/book/:lawyerId",
  "/screening/certificate-indigency",
  "/lawyers",
  "/lawyers/:lawyerId/bookings",
  "/booking-done",
] as const;

export function isEmbedPath(pathname: string): boolean {
  return pathname === EMBED_PREFIX || pathname.startsWith(`${EMBED_PREFIX}/`);
}

export function toAppPath(currentPathname: string, target: string): string {
  if (!isEmbedPath(currentPathname) || !target.startsWith("/") || isEmbedPath(target)) return target;
  const pathname = target.split(/[?#]/, 1)[0];
  const mirrored = EMBED_PATHS.some((pattern) => matchPath({ path: pattern, end: true }, pathname));
  return mirrored ? `${EMBED_PREFIX}${target}` : target;
}
