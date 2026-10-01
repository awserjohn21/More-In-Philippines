import { useEffect, useRef } from "react";
import { nip19 } from "nostr-tools";
import { useTokenState } from "../States/AuthStates";
import { getNamespacedAccountInfo } from "../Utils/AuthContext";
import { CHAT_TRANSPORT } from "../../config/api";
import { isMlsSupported } from "../Utils/mlsEngine";
import { getSharedMlsSession, ensureOwnKeyPackagePublished, KEY_PACKAGE_REFRESH_MS } from "../Utils/mlsEngineShared";
import { getSharedInbox } from "../Utils/mlsInboxShared";
import { isRoomName } from "../Utils/mlsGroupKind";
import { resolveMlsRelays } from "../Utils/mlsTransport";
import { fetchDmRelays, DEFAULT_RELAYS } from "../Utils/NostrUtilsGlobal";
import { showAlert } from "../Utils/AlertContext";
import { triggerUnreadRefresh } from "../../hooks/useUnreadMessages";

const log = (...args: unknown[]) => console.debug("[mls-presence]", ...args);

/** Minimum gap between "new message" toasts, so a burst of welcomes (e.g. several
 * conversations restored at once) doesn't spam the user with one toast each. */
const TOAST_DEBOUNCE_MS = 5_000;

/** Backoff between presence-setup attempts (see `start()` below). */
const PRESENCE_RETRY_MS = 5_000;

/**
 * Mounted once at the app root (see `main.tsx`), a sibling of `<Routes/>` like
 * `EscalationWidget` — runs for the whole authenticated session regardless of
 * which page is open, not just while a `MlsChatSocket` happens to be open on
 * the Messages page.
 *
 * Without this, a logged-in client/lawyer's key package only stays fresh (and
 * their shared inbox only stays subscribed) while they have some conversation
 * open in Messages — so a brand-new peer's first message could sit undelivered
 * until the recipient happens to navigate there. This component keeps both
 * warm for the entire session, and surfaces a brand-new incoming conversation
 * (unread badge + toast) immediately rather than waiting for the next 30s
 * unread-poll or a page navigation.
 *
 * Reuses the same per-user singletons `MlsChatSocket` does
 * (`mlsEngineShared.ts` / `mlsInboxShared.ts`) rather than constructing a full
 * `MlsChatSocket` — there is no specific peer here, only "stay present." Its
 * own welcome listener is peer-agnostic and coexists safely with any
 * page-level socket's listener (both are independent entries in the same
 * ref-counted, multi-listener singleton).
 */
export default function MlsPresence() {
  const accessToken = useTokenState((s) => s.accessToken);
  const authContext = useTokenState((s) => s.authContext);
  const lastToastAtRef = useRef(0);

  useEffect(() => {
    if (CHAT_TRANSPORT !== "mls") {
      return; // this transport's storage/relay model doesn't apply otherwise
    }
    if (!accessToken || (authContext !== "client" && authContext !== "lawyer")) {
      return; // only the two roles that participate in 1:1 MLS chat at all
    }

    const accountInfo = getNamespacedAccountInfo();
    if (accountInfo.signerType === "nip-07" || !accountInfo.nsec) {
      return; // MLS needs the raw nsec, same gate useChat.ts uses
    }
    if (!isMlsSupported()) {
      return; // no WebAssembly support
    }
    const nsec = accountInfo.nsec as string;

    let cancelled = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let unregisterWelcome: (() => void) | null = null;

    const attemptStart = async () => {
      const session = await getSharedMlsSession(nsec);
      if (cancelled) return;
      const ownPubkeyHex = await session.publicKeyHex();
      const relays = await resolveMlsRelays([ownPubkeyHex], { fetchDmRelays, defaultRelays: DEFAULT_RELAYS });
      if (cancelled) return;

      await ensureOwnKeyPackagePublished(nsec, relays);
      if (cancelled) return;
      log("presence established; key package published, starting heartbeat");
      heartbeat = setInterval(() => {
        void ensureOwnKeyPackagePublished(nsec, relays);
      }, KEY_PACKAGE_REFRESH_MS);

      const decoded = nip19.decode(nsec);
      if (decoded.type !== "nsec" || cancelled) {
        return;
      }
      const ownSk = decoded.data as Uint8Array;

      const inbox = getSharedInbox(session, ownPubkeyHex, ownSk, relays);
      unregisterWelcome = inbox.registerWelcomeListener({
        onGroupJoined: ({ mlsGroupId }) => {
          void (async () => {
            // Every welcome reaches this listener, including each video-room chat
            // line's (one per participant per room join). Those aren't messages --
            // the room's own chat panel shows them -- so no badge refresh or toast.
            try {
              const group = (await session.getGroups()).find((g) => g.mlsGroupId === mlsGroupId);
              if (group && isRoomName(group)) {
                log("welcome for a video-room chat line; not a new message");
                return;
              }
            } catch (e) {
              log("could not look up the welcomed group; treating it as a conversation:", e);
            }
            if (cancelled) return;
            log("welcome received in the background; refreshing unread badge");
            triggerUnreadRefresh();
            const now = Date.now();
            if (now - lastToastAtRef.current > TOAST_DEBOUNCE_MS) {
              lastToastAtRef.current = now;
              showAlert("New message received", "info");
            }
          })();
        },
      });
    };

    /**
     * Retries indefinitely (while mounted) rather than letting a failure kill
     * presence for the whole session — matching `MlsChatSocket.setup()`'s
     * "no permanent give-up" treatment of the same operations. Relay
     * resolution in particular throws outright when relay discovery can't
     * reach its relay, and an unhandled rejection here previously left the
     * user with no key-package heartbeat and no background inbox at all, i.e.
     * silently undeliverable to — the exact failure mode this component
     * exists to prevent. Partial progress is torn down before each retry so a
     * later attempt can't stack a second heartbeat/listener.
     */
    const start = async () => {
      while (!cancelled) {
        try {
          await attemptStart();
          return;
        } catch (e) {
          log("presence setup failed, retrying:", e);
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          unregisterWelcome?.();
          unregisterWelcome = null;
          await new Promise((r) => setTimeout(r, PRESENCE_RETRY_MS));
        }
      }
    };
    void start();

    return () => {
      cancelled = true;
      if (heartbeat) {
        clearInterval(heartbeat);
      }
      unregisterWelcome?.();
    };
  }, [accessToken, authContext]);

  return null;
}
