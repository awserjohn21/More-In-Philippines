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

/** Web lawyer signup switch: on by default, as in the real module. */
export const WEB_LAWYER_SIGNUP_ENABLED = true;
export const API_URL = "http://localhost:6969";
export const WS_URL_YJS = "ws://localhost:1234";
export const PRESENCE_WS_URL = "ws://localhost:6969";
export const CHAT_WS_URL = "ws://localhost:6969";
export const CHAT_TRANSPORT: "websocket" | "nostr" | "mls" = "websocket";
/** PAYMENT_GATE — mirrors the real module's default: paid booking off. */
export const PAYMENTS_ENABLED = false;
/** Mirrors the real module's default: offline delivery on. */
export const CHAT_OFFLINE_DELIVERY = true;
export const CHAT_MULTI_DEVICE = true;
export const CHAT_EXTENSION_SIGNER = true;
export const CHAT_BLOSSOM_URL = "http://localhost:6969";
/**
 * The STUN baseline. `iceServers.ts` spreads this to build its live config, so it must be a real
 * array here — a missing export would surface as `[...undefined]` throwing at module load rather
 * than as a type error, since the mapping happens in Jest rather than in TypeScript.
 */
export const STUN_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
  { urls: "stun:global.stun.twilio.com:3478" },
];

export const PEER_CONFIG = {
  host: "localhost",
  port: 9000,
  path: "/peerjs",
  secure: false,
  // Mirrors the real module's `config` block, which this mock used to omit entirely — so no
  // test exercised the ICE configuration at all. STUN-only and never mutated, exactly as in the
  // real module: TURN is appended at runtime by `iceServers.ts`, not baked in here. See
  // `src/config/api.ts` for why passing `config` overrides PeerJS's defaults totally rather
  // than additively, and why the STUN default spans two operators and two ports.
  config: {
    iceServers: STUN_ICE_SERVERS,
    iceCandidatePoolSize: 1,
  },
};
export const PAYWALL_SERVER_URL = "http://localhost:8084";
