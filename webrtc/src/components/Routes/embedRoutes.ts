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
  "/requests",
] as const;

// What Routes.tsx mounts under EMBED_PREFIX, by layout. Every EMBED_PATHS entry needs a name here
// (embedRoutes.test.ts): /booking-done had none, and every booking made full screen ended on a 404.
export const EMBED_ROUTES = {
  /** Outside the signed-in tree: the list is browsable before any sign-in. */
  public: ["lawyers"],
  client: [
    "home",
    "consultations",
    "book/:lawyerId",
    "screening/certificate-indigency",
    "lawyers/:lawyerId/bookings",
    "booking-done",
    "requests",
  ],
  lawyer: [
    "admin/dashboard",
    "admin/calendar",
    "admin/clients",
    "admin/counsel",
    "admin/gain",
    "admin/bookings/:id",
    "lawyer/screening",
    // The app's own name for the queue; not in EMBED_PATHS, as there is no /screening outside it.
    "screening",
    "profile",
  ],
} as const;

export type EmbedRoute = (typeof EMBED_ROUTES)[keyof typeof EMBED_ROUTES][number];

export function isEmbedPath(pathname: string): boolean {
  return pathname === EMBED_PREFIX || pathname.startsWith(`${EMBED_PREFIX}/`);
}

export function toAppPath(currentPathname: string, target: string): string {
  if (!isEmbedPath(currentPathname) || !target.startsWith("/") || isEmbedPath(target)) return target;
  const pathname = target.split(/[?#]/, 1)[0];
  const mirrored = EMBED_PATHS.some((pattern) => matchPath({ path: pattern, end: true }, pathname));
  return mirrored ? `${EMBED_PREFIX}${target}` : target;
}
