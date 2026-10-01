import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { completeBridgeLogin, type BridgeLoginPayload } from "./vdBridge";
import { normalizeWireRole } from "../Utils/AuthContext";
import { LOGIN_POLICIES, type LoginRole, type UnifiedLoginResponse } from "./loginPolicy";

/*
  The other half of `vdBridge.ts`'s success path, for BOTH delivery
  mechanisms.

  `vdBridge.ts` runs in main.tsx, before Routes ever mounts, so it has no
  Router context and cannot call `useNavigate()` itself. The first version of
  this used `window.location.assign(...)` instead, which is a full page
  reload, and a reload wipes every in-memory Zustand store, including the
  access token `vdBridge.ts` had just set on `useTokenState`. The reloaded
  page then had no token, `ProtectedRoute`'s own `verify_bearer` check found
  nothing to attach, and the lawyer landed back on a login prompt having
  supposedly just succeeded. Confirmed on a real device: the bridge itself
  reported `{"status":"ok"}`, and the screen never moved.

  This component is rendered inside `<Router>`, so it has real `useNavigate()`
  and a route change here is a normal client-side transition: nothing
  reloads, nothing in memory is lost, and `ProtectedRoute`'s own
  `verify_bearer` call succeeds because the token is still exactly where
  `completeBridgeLogin` put it.
*/
export default function VdBridgeNavigator() {
  const navigate = useNavigate();

  useEffect(() => {
    // Only the landing page moves on, to wherever a normal login sends that
    // role. Anywhere else the user asked for that page (Browse attorneys opens
    // `/lawyers`), so they stay on it, now signed in.
    //
    // `replace`: the landing page is one the user never chose to see. Left
    // behind as a back step, back from the dashboard lands on it and it
    // redirects forward again. In the system browser it keeps the tab one
    // entry deep, so back leaves the portal.
    const onBridgeAuthenticated = (ev: Event) => {
      const resp = (ev as CustomEvent<UnifiedLoginResponse>).detail;
      if (!resp || window.location.pathname !== "/") return;
      const outcome = LOGIN_POLICIES[normalizeWireRole(resp.role) as LoginRole]?.resolve(resp, {
        npub: resp.npub,
        redirect: null,
      });
      if (outcome?.kind === "navigate") navigate(outcome.to, { replace: true });
    };
    window.addEventListener("vd-bridge-authenticated", onBridgeAuthenticated);
    return () =>
      window.removeEventListener("vd-bridge-authenticated", onBridgeAuthenticated);
  }, [navigate]);

  /*
    The system-browser delivery path: VD's "open in the system browser"
    button, on a bridged page, cannot use `postMessage` at all: a real OS
    browser tab is a separate process with no shared JavaScript context, no
    window reference to send to. It instead base64-encodes the same signed
    login event into a `vdlogin` query parameter on the URL itself, which is
    only ever readable here, on this page's own first render, since nothing
    else in this app looks for it.

    Runs once, on mount: this component is a fixed sibling of `<Routes>`, never
    conditionally unmounted, so an empty dependency array is exactly "the
    first render of this browser tab", precisely when a fresh `vdlogin`
    parameter would be waiting, and never again afterward.
  */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get("vdlogin");
    if (!encoded) return;

    // Stripped immediately, before the network call even starts: a browser
    // back/forward or a plain refresh must not be able to replay this. The
    // single-use challenge inside it would reject a replay anyway, but a
    // login parameter lingering in the visible address bar is worth avoiding
    // regardless of whether replaying it could succeed.
    params.delete("vdlogin");
    const rest = params.toString();
    navigate(`${window.location.pathname}${rest ? `?${rest}` : ""}`, { replace: true });

    let payload: BridgeLoginPayload;
    try {
      payload = JSON.parse(atob(encoded));
    } catch {
      // Malformed or truncated (a share-sheet mangling the URL, say). Worst
      // case the lawyer sees the portal's own login screen, same as if this
      // parameter had never been there.
      return;
    }
    completeBridgeLogin(payload).catch(() => {
      // Same fallback as above; `completeBridgeLogin` itself only rejects on
      // a network failure or a verification the backend refused.
    });
    // `navigate` is the only other value this effect closes over, and
    // react-router guarantees it stable for the life of the router, so
    // listing it does not turn "once" into "once per render" in practice.
  }, [navigate]);

  return null;
}
