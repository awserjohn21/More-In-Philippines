/**
 * Display helpers for Nostr keys shown where a name belongs.
 *
 * Deliberately its own module rather than part of `NostrUtilsGlobal`: this is pure string
 * work with no relay or nostr-tools dependency, and twelve test files mock that module to
 * avoid pulling in `SimplePool`. Living there would force every one of them to stub a
 * function that cannot fail.
 */

/**
 * A key standing in for a name, when the kind-0 profile hasn't resolved or was never
 * published. Keeps both ends so two lawyers stay distinguishable, the way a git hash does.
 *
 * Length is the point: a raw 63-character npub in a narrow flex column wraps to a couple of
 * characters per line and reads as a vertical stripe of text. Callers still need the box
 * itself to be able to wrap — this only removes the pathological input.
 */
export const shortNpub = (npub: string): string =>
  npub.length > 12 ? `${npub.slice(0, 8)}…${npub.slice(-5)}` : npub;

/**
 * The display name out of a kind-0 profile, across every key this app has ever written.
 *
 * Three exist and all are live: `publishMetadata` (nsec path) writes `displayName` and
 * `display_name`; `publishMetadataExtension` writes `display_name` and `DisplayName`. A reader
 * that checks only `displayName` therefore misses every extension-signed profile and silently
 * falls back to showing a raw key — which is precisely what the lawyer picker was doing.
 *
 * `name` last: it is the handle rather than the chosen display name, so it is a fallback, not
 * a preference. Returns null when the profile names nobody, so callers can pick their own
 * fallback instead of rendering "undefined".
 */
export function displayNameFromMetadata(
  meta: { display_name?: string; DisplayName?: string; displayName?: string; name?: string } | null | undefined,
): string | null {
  if (!meta) return null;
  const name = meta.display_name || meta.DisplayName || meta.displayName || meta.name;
  return name && name.trim() ? name.trim() : null;
}

/**
 * Name for a directory lawyer on a card: the legal name verified at approval, then the name the
 * lawyer last saved through MoreInLaw - Online, then a shortened npub. A live kind-0 name replaces it when
 * one arrives, unless the card has a legal name (see `legalNameOf`).
 */
export function directoryLawyerName(l: {
  npub: string;
  nostr_display_name?: string | null;
  verified_name?: string | null;
}): string {
  const stored = [l.verified_name, l.nostr_display_name].find((v) => v && v.trim());
  return stored ? stored.trim() : shortNpub(l.npub);
}

/** The legal name from the directory, or undefined: relay profile names must not overwrite it. */
export function legalNameOf(l: { verified_name?: string | null }): string | undefined {
  return l.verified_name?.trim() || undefined;
}
