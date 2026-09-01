/**
 * Stand-in for `src/config/api.ts` under Jest.
 *
 * The real module reads `import.meta.env`, which is Vite-only syntax — Jest's CommonJS runtime
 * throws "Cannot use 'import.meta' outside a module" at parse time, taking down any suite whose
 * import graph reaches it (e.g. RouteGuards -> ProtectedRoute -> silentReauth).
 *
 * Values mirror the real module's dev defaults. Keep this export list in sync with
 * `src/config/api.ts` — a missing export surfaces as `undefined` at runtime, not a type error,
 * because the mapping happens in Jest rather than in TypeScript.
 */

export const API_URL = "http://localhost:6969";
export const WS_URL_YJS = "ws://localhost:1234";
export const PRESENCE_WS_URL = "ws://localhost:6969";
export const CHAT_WS_URL = "ws://localhost:6969";
export const CHAT_TRANSPORT: "websocket" | "nostr" | "mls" = "websocket";
export const CHAT_BLOSSOM_URL = "http://localhost:6969";
export const PEER_CONFIG = {
  host: "localhost",
  port: 9000,
  path: "/peerjs",
  secure: false,
};
export const PAYWALL_SERVER_URL = "http://localhost:8084";
