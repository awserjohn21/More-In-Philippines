import { API_URL } from "../../config/api";

/** Built-in copy of the server's `CHAT_RELAYS` (chat only; the kernel's org-to-org relays are
 * separate); `loadDefaultRelays` replaces it with the server's. */
export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://relay.snort.social",
  "wss://relay.primal.net",
  "wss://nos.lol",
  "wss://relay.nostr.band",
];

/** Fetches the chat list from `GET /api/relays` once and swaps it into `DEFAULT_RELAYS` in
 * place, so every importer sees it. Returns the new list, or null and keeps the built-in copy. */
export async function loadDefaultRelays(): Promise<string[] | null> {
  try {
    const res = await fetch(`${API_URL}/api/relays`);
    const list: unknown = await res.json();
    const valid =
      res.ok &&
      Array.isArray(list) &&
      list.length > 0 &&
      list.every((r) => typeof r === "string" && r.startsWith("wss://"));
    if (!valid) return null;
    DEFAULT_RELAYS.splice(0, DEFAULT_RELAYS.length, ...(list as string[]));
    return DEFAULT_RELAYS;
  } catch {
    return null;
  }
}
