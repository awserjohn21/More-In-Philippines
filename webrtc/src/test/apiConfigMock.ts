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
  // Mirrors the real module's `config` block, which this mock used to omit entirely — so no
  // test exercised the ICE configuration at all. The default is STUN-only (no TURN entry);
  // see `src/config/api.ts` for why that override is total rather than additive, and why the
  // default spans two operators and two ports.
  config: {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" },
      { urls: "stun:stun.cloudflare.com:3478" },
      { urls: "stun:global.stun.twilio.com:3478" },
    ],
    iceCandidatePoolSize: 1,
  },
};
export const PAYWALL_SERVER_URL = "http://localhost:8084";
