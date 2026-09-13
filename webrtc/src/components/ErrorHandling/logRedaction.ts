/** Redaction and size-budget helpers shared by every in-memory log buffer.
 *
 * Extracted from `clientLogBuffer.ts` so the video session diagnostics recorder
 * (`Video/sessionDiagnostics.ts`) reuses exactly the same redaction posture rather than
 * growing a second, divergent copy. Both buffers can end up in a filed ticket — and from
 * there in a GitHub issue — so they must scrub the same credential shapes.
 *
 * `clientLogBuffer` re-exports `trimLogsToByteBudget` from here, so its existing callers and
 * tests are unaffected by the move. */

/** Replaces credential-shaped substrings before anything is stored. This is a mitigation, not
 * a guarantee: it catches structured secrets (bearer tokens, nsec, JWTs, base64 data URLs,
 * secret-named JSON fields), not arbitrary free-text leakage. Mirrors the backend's posture. */
export function redact(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, "Bearer [redacted]")
    .replace(/nsec1[02-9ac-hj-np-z]{20,}/g, "[redacted-nsec]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[redacted-jwt]")
    .replace(/data:(?:image|application)\/[a-z0-9+.-]+;base64,[A-Za-z0-9+/=]{40,}/gi, "data:[redacted-data-url]")
    .replace(/("(?:password|secret|token|private_key)"\s*:\s*")[^"]*(")/gi, "$1[redacted]$2");
}

/** Drops oldest entries until `JSON.stringify(entries).length <= budget`. Pure. Generic so the
 * same budget logic serves both the `ClientLogEntry` buffer and the video diagnostics buffer.
 *
 * Always leaves at least one entry: a single entry over budget is the caller's problem to
 * truncate (both buffers cap individual message length at push time), and returning an empty
 * array would silently discard the one event most likely to explain the failure. */
export function trimToByteBudget<T>(entries: T[], budget: number): T[] {
  let trimmed = entries;
  while (trimmed.length > 1 && JSON.stringify(trimmed).length > budget) {
    trimmed = trimmed.slice(1);
  }
  return trimmed;
}
