/**
 * Orders two chat message ids. Numeric under the WebSocket transport
 * (Postgres serial ids); a hex string (a real Nostr event/rumor id) under
 * the Nostr transport. Kept dependency-free so storage/cache code doesn't
 * need to pull in any transport-specific module just to sort messages.
 */
export const idCompare = (a: string | number, b: string | number): number =>
	typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b));
