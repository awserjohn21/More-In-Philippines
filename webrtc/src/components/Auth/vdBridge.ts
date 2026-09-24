/*
  Session handoff from MIL - Offline's embedded browser, so a lawyer who is
  already signed in to VD does not have to paste their nsec a second time to
  reach this portal.

  THE PROBLEM THIS SOLVES. VD signs a lawyer in against this same backend
  already (challenge, sign, `verify_lawyer`). But VD opens this app in an
  `<iframe>`, which is a separate origin with its own cookie jar and its own
  localStorage. It cannot see VD's session, so this app asks the lawyer to log
  in again, the one time they would otherwise need to touch their nsec inside a
  web view at all.

  THE FIX DOES NOT ADD A NEW BACKEND ENDPOINT. It reuses `/api/login/verify_lawyer`
  exactly as `login.tsx` already calls it. VD, which already holds the nsec in
  its own vault, signs one more NIP-01 login event, the same shape it already
  builds for its own login, and posts the finished `{npub, signature, event}`
  into this page with `postMessage`. This module calls the same endpoint
  `login.tsx` calls with it. The refresh cookie that comes back is
  `SameSite=None; Secure; Partitioned`: without `Partitioned`, the WebView
  drops it inside an iframe and a reload signs the lawyer out (see
  `build_refresh_cookie` in the backend).

  WHAT ARRIVES IS NEVER THE KEY. The postMessage payload is a signature and a
  finished event, structurally identical to what any Nostr client sends this
  endpoint. There is no version of this message that contains an nsec, so
  `setNamespacedAccountInfo` below is called WITHOUT one: `signerType:
  "vd-bridge"`, no `nsec` field. Contrast this with `login.tsx`'s own manual
  path, which stores `{ pubkey, nsec, signerType: "nsec" }` in localStorage on
  every native sign-in. This bridge's session is more isolated than the
  feature it is standing in for.

  WHAT THIS DOES NOT DEFEND AGAINST, STATED PLAINLY. `postMessage`'s
  `targetOrigin` argument, used on VD's side, prevents VD handing this payload
  to the wrong destination. It says nothing about who sent a message THIS page
  receives, and a Tauri app's origin is not one fixed string across platforms
  to check against here. The actual boundary is downstream, at the server: a
  forged payload is only as good as a valid Schnorr signature from a real,
  approved lawyer's key, which is the same bar `verify_lawyer` already enforces
  against a direct call. This listener grants nothing beyond what already
  reaching that endpoint grants.

  A SECOND DELIVERY PATH SHARES `completeBridgeLogin` BELOW. Tapping "open in
  the system browser" on a bridged page hands the same kind of signed event to
  a real OS browser instead of an iframe: a separate process with no shared
  JavaScript context, so `postMessage` cannot reach it at all. VD instead
  base64-encodes the payload into a `vdlogin` URL query parameter, and
  `VdBridgeNavigator.tsx` reads it back out on that page's first render. Both
  paths verify with the same backend call and set the same session state; only
  how the signed payload arrives differs.
*/

import api from "../Utils/apiClient";
import {
  setNamespacedAccountInfo,
  clearPendingLawyerSignupKey,
  setActiveAuthContext,
} from "../Utils/AuthContext";
import { useTokenState } from "../States/AuthStates";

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
};

type BridgeLoginMessage = BridgeLoginPayload & { type: "vd-bridge-login" };

function isBridgeLoginMessage(data: unknown): data is BridgeLoginMessage {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return (
    d.type === "vd-bridge-login" &&
    typeof d.npub === "string" &&
    typeof d.signature === "string" &&
    typeof d.event === "object" &&
    d.event !== null
  );
}

/**
 * Verify a signed login event against `/api/login/verify_lawyer` and set
 * every piece of session state a normal `login.tsx` sign-in sets, minus the
 * one thing it also sets that this bridge deliberately never sees: the nsec.
 *
 * Shared by both delivery paths (the iframe's `postMessage` listener below,
 * and `VdBridgeNavigator.tsx`'s `vdlogin` URL parameter for the system-browser
 * path), so the verification and session-setting logic exists exactly once.
 * Returns the backend's reported status (`"ok"`, `"pending_approval"`, ...);
 * throws on a network or verification failure, for the caller to handle
 * however fits its own delivery mechanism.
 */
export async function completeBridgeLogin(payload: BridgeLoginPayload): Promise<string> {
  const { npub, signature, event } = payload;
  const resp = await api.post(
    "/api/login/verify_lawyer",
    { npub, signature, event },
    { withCredentials: true }
  );

  // Deliberately no `nsec` field. This is the whole point of the bridge: the
  // frontend never sees the private key, only a proof it was used.
  setNamespacedAccountInfo("lawyer", { pubkey: event.pubkey, signerType: "vd-bridge" });
  clearPendingLawyerSignupKey();

  const { setAccessToken, setNpub, setAuthContext } = useTokenState.getState();
  if (resp.data?.token) setAccessToken(resp.data.token);
  if (resp.data?.npub) setNpub(resp.data.npub);
  setAuthContext("lawyer");
  // Also in sessionStorage, not just Zustand. apiClient's 401 handler resolves
  // which role's refresh cookie to ask for by falling back through the
  // failing request's own header, this in-memory value, then
  // `getActiveAuthContext()` here, and the first two are gone the moment
  // anything reloads. Without this line the access token above survives only
  // until the next full reload, at which point nothing is left that knows
  // this was ever a lawyer session, the silent refresh has nothing to ask
  // for, and the lawyer is bounced back to `UnifiedLogin` having supposedly
  // just signed in. Confirmed on a real device: the bridge itself reported
  // success, and a reload later in the same session showed the login screen
  // again anyway.
  setActiveAuthContext("lawyer");

  const status = resp.data?.status ?? "ok";

  // No `window.location.assign(...)` here: a full reload wipes the token just
  // set above. `VdBridgeNavigator` does the navigation from inside `<Router>`;
  // its header comment has the device bug that taught this.
  window.dispatchEvent(new CustomEvent("vd-bridge-authenticated", { detail: { status } }));

  return status;
}

/** True once, so a second postMessage (a stray retry, a reloaded iframe
 * firing before the reply lands) cannot start two logins racing each other. */
let handling = false;

export function installVdBridgeListener(): void {
  // Only meaningful when this app is embedded. Cheap to check, not a security
  // boundary: it just skips adding a listener that would never fire standalone.
  if (window.self === window.top) return;

  window.addEventListener("message", (ev: MessageEvent) => {
    if (!isBridgeLoginMessage(ev.data) || handling) return;
    handling = true;

    const reply = (status: string, detail?: string) => {
      ev.source?.postMessage({ type: "vd-bridge-login-result", status, detail }, {
        targetOrigin: ev.origin,
      } as WindowPostMessageOptions);
    };

    completeBridgeLogin(ev.data)
      .then((status) => reply(status))
      .catch((err) => {
        reply("error", err?.response?.data?.message ?? err?.message ?? "bridge login failed");
      })
      .finally(() => {
        handling = false;
      });
  });
}
