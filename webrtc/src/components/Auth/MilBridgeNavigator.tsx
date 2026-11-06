import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { parseBridgePayload, setBridgeHandler, type BridgeRequest } from "./milBridge";
import { useBridgeRequestState } from "../States/BridgeRequestState";
import { EMBED_PREFIX } from "../Routes/embedRoutes";

export const BRIDGE_PATH = `${EMBED_PREFIX}/bridge`;

/*
  The other half of `milBridge.ts`'s success path, for BOTH delivery
  mechanisms.

  `milBridge.ts` runs in main.tsx, before Routes ever mounts, so it has no
  Router context and cannot call `useNavigate()` itself. The first version of
  this used `window.location.assign(...)` instead, which is a full page
  reload, and a reload wipes every in-memory Zustand store, including the
  access token `milBridge.ts` had just set on `useTokenState`. The reloaded
  page then had no token, `ProtectedRoute`'s own `verify_bearer` check found
  nothing to attach, and the lawyer landed back on a login prompt having
  supposedly just succeeded. Confirmed on a real device: the bridge itself
  reported `{"status":"ok"}`, and the screen never moved.

  This component is rendered inside `<Router>`, so it has real `useNavigate()`
  and a route change here is a normal client-side transition: nothing
  reloads, nothing in memory is lost, and `ProtectedRoute`'s own
  `verify_bearer` call succeeds because the token is still exactly where
  `completeBridgeLogin` put it.

  It now only routes: every sign-in, from the app or from a link, goes to
  /app/bridge (BridgePage) with `then` set to the page it arrived on. An older
  app build still loads `/` and posts there; routing it the same way keeps the
  question in front of it.
*/
export default function MilBridgeNavigator() {
  const navigate = useNavigate();

  useEffect(() => {
    // `search` without `vdlogin`, so the page it returns to never carries the sign-in again.
    const toBridge = (request: BridgeRequest, search = window.location.search) => {
      useBridgeRequestState.getState().setRequest(request);
      if (window.location.pathname === BRIDGE_PATH) {
        navigate(`${BRIDGE_PATH}${search}`, { replace: true });
        return;
      }
      const then = `${window.location.pathname}${search}`;
      navigate(`${BRIDGE_PATH}?then=${encodeURIComponent(then)}`, { replace: true });
    };
    setBridgeHandler((request) => toBridge(request));

    /*
      The system-browser delivery path: the MoreInLaw app's "open in the system browser"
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
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get("vdlogin");
    if (encoded) {
      // Stripped immediately, before the network call even starts: a browser
      // back/forward or a plain refresh must not be able to replay this. The
      // single-use challenge inside it would reject a replay anyway, but a
      // login parameter lingering in the visible address bar is worth avoiding
      // regardless of whether replaying it could succeed.
      params.delete("vdlogin");
      const rest = params.toString();
      const search = rest ? `?${rest}` : "";
      let payload: ReturnType<typeof parseBridgePayload> = null;
      try {
        payload = parseBridgePayload(JSON.parse(atob(encoded)));
      } catch {
        // Malformed or truncated (a share-sheet mangling the URL, say). Worst
        // case the person sees the portal's own page, same as if this
        // parameter had never been there.
      }
      /*
        Asked, never silent: BridgePage holds the question. A valid blob cannot
        impersonate anyone, but anyone can mint one for their OWN account and
        send it as a link: a client who opened it would be signed into the
        sender's account without knowing, and everything they then uploaded
        (a certificate of indigency, case details in chat) would land where the
        sender can read it.
      */
      if (payload) toBridge({ payload, via: "link" }, search);
      else navigate(`${window.location.pathname}${search}`, { replace: true });
    }

    return () => setBridgeHandler(null);
    // `navigate` is stable for the life of the router, so this still runs once.
  }, [navigate]);

  return null;
}
