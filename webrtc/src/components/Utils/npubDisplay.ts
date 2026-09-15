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
