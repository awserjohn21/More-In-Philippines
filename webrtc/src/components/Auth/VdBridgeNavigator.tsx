import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { nip19 } from "nostr-tools";
import { completeBridgeLogin, setBridgeConfirm, type BridgeLoginPayload } from "./vdBridge";
import { LOGIN_POLICIES, type LoginRole, type UnifiedLoginResponse } from "./loginPolicy";
import { getAccountInfoKey, normalizeWireRole, type AuthContextRole } from "../Utils/AuthContext";

const ROLES: AuthContextRole[] = ["client", "lawyer", "paralegal", "super_admin"];

// The MoreInLaw app's own screen colour, so the frame and the app read as one surface.
const APP_BACKGROUND = "#12181B";

const shortNpub = (npub: string) => `${npub.slice(0, 12)}…${npub.slice(-6)}`;

/** npubs of accounts this browser already holds, other than `pubkeyHex`. */
function otherAccountsHere(pubkeyHex: string): string[] {
  const found = new Set<string>();
  for (const role of ROLES) {
    try {
      const info = JSON.parse(localStorage.getItem(getAccountInfoKey(role)) ?? "null");
      const pk = info?.pubkey;
      if (typeof pk === "string" && pk && pk !== pubkeyHex) found.add(nip19.npubEncode(pk));
    } catch {
      /* unreadable entry: nothing to compare against */
    }
  }
  return [...found];
}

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
  /* `link` arrived as `?vdlogin=` in a browser tab; `app` from the MoreInLaw
     app's own web view, whose listener waits on `answer`. */
  const [pending, setPending] = useState<
    { payload: BridgeLoginPayload; via: "link" | "app"; answer?: (ok: boolean) => void } | null
  >(null);

  useEffect(() => {
    setBridgeConfirm((payload) => new Promise<boolean>((answer) => setPending({ payload, via: "app", answer })));
    return () => setBridgeConfirm(null);
  }, []);

  useEffect(() => {
    // Only the landing page moves on, to wherever a normal login sends that
    // role (Browse attorneys lands there: `/lawyers` redirects to `/`). Anywhere
    // else the user asked for that page, so they stay on it, now signed in.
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
      if (typeof payload?.event?.pubkey !== "string") return;
    } catch {
      // Malformed or truncated (a share-sheet mangling the URL, say). Worst
      // case the lawyer sees the portal's own login screen, same as if this
      // parameter had never been there.
      return;
    }
    /*
      Asked, never silent. A valid blob cannot impersonate anyone, but anyone
      can mint one for their OWN account and send it as a link: a client who
      opened it would be signed into the sender's account without knowing,
      and everything they then uploaded (a certificate of indigency, case
      details in chat) would land where the sender can read it. So the
      login waits for the person to confirm whose account this is.

      The account is shown by its key, derived from the signed event, not by
      a name: a name carried in the link is whatever its sender typed, and a
      server lookup of names by npub is the existence oracle that
      `GET /api/lawyers/approval-status` deliberately refuses to be.
    */
    setPending({ payload, via: "link" });
    // `navigate` is the only other value this effect closes over, and
    // react-router guarantees it stable for the life of the router, so
    // listing it does not turn "once" into "once per render" in practice.
  }, [navigate]);

  if (!pending) return null;

  const npub = nip19.npubEncode(pending.payload.event.pubkey);
  const others = otherAccountsHere(pending.payload.event.pubkey);
  const fromLink = pending.via === "link";
  const confirm = () => {
    const { payload, answer } = pending;
    setPending(null);
    // From the app, its listener signs in once answered.
    if (answer) return answer(true);
    completeBridgeLogin(payload).catch(() => {
      // `completeBridgeLogin` only rejects on a network failure or a
      // verification the backend refused; the portal's own login screen is
      // the fallback, same as for a malformed link.
    });
  };
  const cancel = () => {
    pending.answer?.(false);
    setPending(null);
  };

  return (
    <Dialog
      open
      onClose={cancel}
      maxWidth="xs"
      fullWidth
      /* Inside the app the question opens on the signed-out landing page, whose own light header and
         lawyer carousel showed through and read as the wrong screen. The app's background hides it,
         so the question looks like part of the app. A link keeps the page visible: there the person
         chose to open this site. */
      slotProps={fromLink ? undefined : { backdrop: { sx: { backgroundColor: APP_BACKGROUND } } }}
    >
      <DialogTitle>Sign in from the MoreInLaw app?</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>
          {fromLink
            ? "This link signs this browser in to MoreInLaw with the account:"
            : "The MoreInLaw app is signing you in to MoreInLaw with the account:"}
        </Typography>
        <Typography sx={{ fontFamily: "monospace", fontWeight: 700, mb: 2 }}>{shortNpub(npub)}</Typography>
        {others.length > 0 && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            This browser already holds a different account ({others.map(shortNpub).join(", ")}). Continuing
            switches to the one above.
          </Alert>
        )}
        <Typography variant="body2">
          {fromLink
            ? "Continue only if you just tapped Open in browser in your own MoreInLaw app. If someone sent you this link, tap Cancel: it may sign you in to their account, and anything you upload would go to them."
            : "Continue if this is your account. Cancel keeps MoreInLaw signed out, and you can log in there yourself."}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={cancel}>Cancel</Button>
        <Button variant="contained" onClick={confirm}>
          Continue
        </Button>
      </DialogActions>
    </Dialog>
  );
}
