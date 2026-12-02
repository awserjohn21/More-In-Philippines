/*
  Session handoff from MoreInLaw - Offline's embedded browser, so a lawyer or client
  who is already signed in to the MoreInLaw app does not have to paste their nsec a second
  time to reach this portal.

  THE PROBLEM THIS SOLVES. The MoreInLaw app signs its users in against this same backend
  already (challenge, sign, verify). But the MoreInLaw app opens this app in an `<iframe>`,
  which is a separate origin with its own cookie jar and its own localStorage.
  It cannot see the MoreInLaw app's session, so this app asks the user to log in again, the
  one time they would otherwise need to touch their nsec inside a web view at
  all.

  THE FIX DOES NOT ADD A NEW BACKEND ENDPOINT. It reuses
  `/api/login/verify_unified` exactly as `UnifiedLogin.tsx` calls it, so the
  server resolves the role: a lawyer opening the portal and a client opening
  Browse attorneys to book a consultation go through the same code. The MoreInLaw app, which
  already holds the nsec in its own vault, signs one more NIP-01 login event
  and posts the finished `{npub, signature, event}` into this page with
  `postMessage`. The refresh cookie that comes back is
  `SameSite=None; Secure; Partitioned`: without `Partitioned`, the WebView
  drops it inside an iframe and a reload signs the user out (see
  `build_refresh_cookie` in the backend).

  WHAT ARRIVES IS NEVER THE KEY. The postMessage payload is a signature and a
  finished event, structurally identical to what any Nostr client sends this
  endpoint. There is no version of this message that contains an nsec, so the
  account is stored WITHOUT one: `signerType: "vd-bridge"`, no `nsec` field.
  Contrast this with a pasted-nsec login, which stores the raw nsec in
  localStorage. This bridge's session is more isolated than the feature it is
  standing in for.

  WHAT THIS DOES NOT DEFEND AGAINST, STATED PLAINLY. `postMessage`'s
  `targetOrigin` argument, used on the MoreInLaw app's side, prevents the MoreInLaw app handing this payload
  to the wrong destination. It says nothing about who sent a message THIS page
  receives, and a Tauri app's origin is not one fixed string across platforms
  to check against here. The actual boundary is downstream, at the server: a
  forged payload is only as good as a valid Schnorr signature from a real
  user's key, which is the same bar `verify_unified` already enforces against a
  direct call. This listener grants nothing beyond what already reaching that
  endpoint grants.

  A SECOND DELIVERY PATH SHARES `completeBridgeLogin` BELOW. Tapping "open in
  the system browser" on a bridged page hands the same kind of signed event to
  a real OS browser instead of an iframe: a separate process with no shared
  JavaScript context, so `postMessage` cannot reach it at all. The MoreInLaw app instead
  base64-encodes the payload into a `vdlogin` URL query parameter, and
  `MilBridgeNavigator.tsx` reads it back out on that page's first render. Both
  paths verify with the same backend call and set the same session state; only
  how the signed payload arrives differs.

  BOTH PATHS END ON ONE PAGE, `/app/bridge` (BridgePage.tsx). It asks, signs in, and explains a
  failure itself. A signed event works once, so Try again and Sign up post
  `vd-bridge-login-request` back to the app, which answers with a fresh `vd-bridge-login`. Only
  app builds that send `appRole` can answer, so the page offers those buttons only to them.

  A FURTHER MESSAGE GOES THE OTHER WAY: the MoreInLaw app's report button posts
  `vd-ad-errors-request` and this page answers with its recent error lines, so
  a report filed from inside the app carries them. Unlike login, nothing
  server-side protects that reply, and this app sends no X-Frame-Options, so any
  site can frame it. The paragraph above about origins is true of login only:
  here the origin allowlist IS the boundary, which is why it is an exact match
  on the MoreInLaw app's Tauri 2 origins and must not be loosened to make a device work.
*/

import api from "../Utils/apiClient";
import {
  clearNamespacedAccountInfo,
  clearPendingLawyerSignupKey,
  getAccountInfoKey,
  setActiveAuthContext,
  type AuthContextRole,
} from "../Utils/AuthContext";
import { getRecentLogs, MAX_CLIENT_LOG_ENTRIES } from "../ErrorHandling/clientLogBuffer";
import { applyLoginSideEffects } from "./applyLoginSideEffects";
import { useEmbedModeState } from "../States/EmbedModeState";
import type { UnifiedLoginResponse } from "./loginPolicy";

export type BridgeLoginEvent = {
  kind: number;
  created_at: number;
  tags: string[][];
  content: string;
  pubkey: string;
  id?: string;
  sig?: string;
};

export type BridgeLoginPayload = {
  npub: string;
  signature: string;
  event: BridgeLoginEvent;
  /** The app's own idea of who is signed in. Only picks which buttons a failure offers: the
   *  server resolves the real role. Absent from app builds that cannot answer a retry request. */
  appRole?: "client" | "lawyer";
  /** Set on a retry the person asked for with Sign up: the server then makes a client account. */
  registerIfNew?: boolean;
};

export type BridgeReply = (status: string, detail?: string, code?: string) => void;

/** One sign-in for /app/bridge to ask about. `reply` answers the app; a link has no one to answer. */
export type BridgeRequest = { payload: BridgeLoginPayload; via: "link" | "app"; reply?: BridgeReply };

/** Copies only the fields this page understands, so a message cannot smuggle anything else into
 *  the request body. Null for anything that is not a signed login. */
export function parseBridgePayload(data: unknown): BridgeLoginPayload | null {
  if (typeof data !== "object" || data === null) return null;
  const d = data as Record<string, unknown>;
  const event = d.event as BridgeLoginEvent | null | undefined;
  if (typeof d.npub !== "string" || typeof d.signature !== "string") return null;
  if (typeof event !== "object" || event === null || typeof event.pubkey !== "string") return null;
  return {
    npub: d.npub,
    signature: d.signature,
    event,
    appRole: d.appRole === "client" || d.appRole === "lawyer" ? d.appRole : undefined,
    registerIfNew: d.registerIfNew === true,
  };
}

const ROLES: AuthContextRole[] = ["client", "lawyer", "paralegal", "super_admin"];

function savedPubkey(role: AuthContextRole): string | null {
  try {
    const pk = JSON.parse(localStorage.getItem(getAccountInfoKey(role)) ?? "null")?.pubkey;
    return typeof pk === "string" && pk ? pk : null;
  } catch {
    return null;
  }
}

/** Whether this browser already holds the account behind `pubkeyHex`, under any role. */
export function holdsAccount(pubkeyHex: string): boolean {
  return ROLES.some((role) => savedPubkey(role) === pubkeyHex);
}

/*
  The app is the authority on who is signed in, so a bridge sign-in replaces whoever this frame
  held before. Without this, a phone switched from a client to a lawyer kept the client's saved
  account, and every later sign-in warned "This browser already holds a different account" for an
  account the app had already signed out of.

  shortcut: forgets the saved account only; the old role's refresh cookie stays until it expires.
  Nothing reaches it, because the active context is now the new role. Sign the old role out on the
  server once the MoreInLaw app tells this page about its own sign-out.
*/
export function forgetOtherAccounts(pubkeyHex: string): void {
  for (const role of ROLES) {
    const held = savedPubkey(role);
    if (held && held !== pubkeyHex) clearNamespacedAccountInfo(role);
  }
}

/**
 * Verify a signed login event against `/api/login/verify_unified` and set
 * every piece of session state a normal sign-in sets, minus the one thing this
 * bridge deliberately never sees: the nsec.
 *
 * Shared by both delivery paths (the iframe's `postMessage` listener below,
 * and `MilBridgeNavigator.tsx`'s `vdlogin` URL parameter for the system-browser
 * path), so the verification and session-setting logic exists exactly once.
 * Returns the backend's response (`status` is `"ok"`, `"pending_approval"`, ...);
 * throws on a network or verification failure, for the caller to handle
 * however fits its own delivery mechanism.
 */
export async function completeBridgeLogin(payload: BridgeLoginPayload): Promise<UnifiedLoginResponse> {
  const { npub, signature, event } = payload;
  const resp = await api.post<UnifiedLoginResponse>(
    "/api/login/verify_unified",
    { npub, signature, event, ...(payload.registerIfNew === true && { register_if_new: true }) },
    { withCredentials: true }
  );

  // The same effects every login page runs, with a signer that has no key.
  const role = applyLoginSideEffects(resp.data, {
    pubkeyHex: event.pubkey,
    signerType: "vd-bridge",
  });
  clearPendingLawyerSignupKey();
  forgetOtherAccounts(event.pubkey);
  // Also in sessionStorage, not just Zustand. apiClient's 401 handler resolves
  // which role's refresh cookie to ask for by falling back through the
  // failing request's own header, this in-memory value, then
  // `getActiveAuthContext()` here, and the first two are gone the moment
  // anything reloads. Without this line the access token above survives only
  // until the next full reload, at which point nothing is left that knows
  // which role this session was, the silent refresh has nothing to ask for,
  // and the user is bounced back to `UnifiedLogin` having supposedly just
  // signed in. Confirmed on a real device: the bridge itself reported success,
  // and a reload later in the same session showed the login screen again
  // anyway.
  setActiveAuthContext(role);

  // No `window.location.assign(...)` here: a full reload wipes the token just
  // set above. BridgePage navigates from inside `<Router>`; MilBridgeNavigator's
  // header comment has the device bug that taught this.
  return resp.data;
}

/** True from a sign-in message until its final reply, so a second postMessage (a stray retry, a
 * reloaded iframe firing before the reply lands) cannot start two logins racing each other. */
let handling = false;

/** Where the last sign-in came from, so a retry request goes back to that app and nowhere else. */
let appOrigin: string | null = null;

/** Set by MilBridgeNavigator: every sign-in from the app is asked about on /app/bridge. */
let onRequest: ((request: BridgeRequest) => void) | null = null;

/** Set when the app says it saves files: its WebView has no download handler of its own. */
let appSavesFiles = false;

/**
 * Hands a file to the MoreInLaw app to save, where a download inside its frame would do nothing.
 * False when there is no such app (a browser tab, or an app build that never offered).
 */
export function saveInApp(blob: Blob, name: string): boolean {
  const origin = appOrigin;
  if (!appSavesFiles || !origin || window.self === window.top) return false;
  void blob.arrayBuffer().then((bytes) => {
    window.parent.postMessage({ type: "vd-save-file", name, mime: blob.type, bytes }, {
      targetOrigin: origin,
      transfer: [bytes],
    } as WindowPostMessageOptions);
  });
  return true;
}

export function setBridgeHandler(handler: ((request: BridgeRequest) => void) | null): void {
  onRequest = handler;
}

/**
 * Asks the app for a freshly signed login: the one it sent is single-use. False when there is no
 * app to ask (a browser tab, or nothing has arrived yet).
 */
export function requestFreshLogin(registerIfNew: boolean): boolean {
  if (!appOrigin || window.self === window.top) return false;
  window.parent.postMessage({ type: "vd-bridge-login-request", registerIfNew }, appOrigin);
  return true;
}

export const APP_ORIGINS = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);

export function isAppOrigin(origin: string): boolean {
  return APP_ORIGINS.has(origin);
}

// `ApiError` bodies are `{ error, code }`; reading only `message` lost the server's sentence and
// left the app with axios's generic status-code text. `code` lets the app tell "no account" apart.
export function bridgeErrorReply(err: unknown): { detail: string; code?: string } {
  const e = err as { message?: string; response?: { data?: { error?: string; message?: string; code?: string } } };
  const data = e?.response?.data;
  return {
    detail: data?.error ?? data?.message ?? e?.message ?? "bridge login failed",
    code: data?.code,
  };
}

export function errorsForVd(): string[] {
  return getRecentLogs(MAX_CLIENT_LOG_ENTRIES)
    .filter((e) => e.level === "error" || e.level === "fatal")
    .map((e) => e.message);
}

// A bug report filed from the MoreInLaw app arrives without this page's recent
// errors when this stays silent, which is also what an older build does, so
// every refusal here must be a quiet `false`, never a reply.
export function answerAppErrorRequest(ev: MessageEvent): boolean {
  if (ev.data?.type !== "vd-ad-errors-request") return false;
  if (ev.source !== window.parent || !isAppOrigin(ev.origin)) return false;

  ev.source.postMessage({ type: "vd-ad-errors", errors: errorsForVd() }, {
    targetOrigin: ev.origin,
  } as WindowPostMessageOptions);
  return true;
}

/**
 * The app tells a framed page whether it is light or dark, now and each time its Appearance
 * setting changes, so the page recolours without reloading. Like every message here, one from
 * anything but the app that framed this page is a quiet `false`. Wire contract with MoreInLaw -
 * Offline: never rename `vd-theme`.
 */
export function answerAppThemeMessage(ev: MessageEvent): boolean {
  if (ev.data?.type !== "vd-theme") return false;
  if (ev.source !== window.parent || !isAppOrigin(ev.origin)) return false;
  const mode = ev.data.mode;
  if (mode !== "light" && mode !== "dark") return false;
  useEmbedModeState.getState().set(mode);
  return true;
}

export function installMilBridgeListener(): void {
  // Only meaningful when this app is embedded. Cheap to check, not a security
  // boundary: it just skips adding a listener that would never fire standalone.
  if (window.self === window.top) return;

  window.addEventListener("message", (ev: MessageEvent) => {
    if (answerAppErrorRequest(ev)) return;
    // Sent by the app on every frame load, before any sign-in, so it also tells /app/bridge whom to ask.
    if (ev.data?.type === "vd-app-features") {
      if (ev.source !== window.parent || !isAppOrigin(ev.origin)) return;
      appOrigin = ev.origin;
      appSavesFiles = Array.isArray(ev.data.features) && ev.data.features.includes("save-file");
      return;
    }
    if (answerAppThemeMessage(ev)) return;
    // Wire contract with MoreInLaw - Offline and stored accounts: never rename the vd-bridge strings.
    if (ev.data?.type !== "vd-bridge-login" || handling) return;
    const payload = parseBridgePayload(ev.data);
    if (!payload) return;
    handling = true;
    appOrigin = ev.origin;

    const reply: BridgeReply = (status, detail, code) => {
      // "confirm" only lifts the app's cover; the sign-in is still open.
      if (status !== "confirm") handling = false;
      ev.source?.postMessage({ type: "vd-bridge-login-result", status, detail, code }, {
        targetOrigin: ev.origin,
      } as WindowPostMessageOptions);
    };

    if (onRequest) {
      onRequest({ payload, via: "app", reply });
      return;
    }
    // Before the router mounts nothing can ask, which is how this worked before the question existed.
    completeBridgeLogin(payload)
      .then((resp) => reply(resp.status))
      .catch((err) => {
        const { detail, code } = bridgeErrorReply(err);
        reply("error", detail, code);
      });
  });
}
