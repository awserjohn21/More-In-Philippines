import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { WS_URL_YJS } from "../../config/api";
import { useTokenState } from "../States/AuthStates";
import { refreshAccessToken } from "./apiClient";

/**
 * Creates a Yjs provider that authenticates to the document server.
 *
 * Every Yjs connection in the app must go through here. `yjs-server.cjs` now rejects any
 * upgrade without a valid access token, and room ids are sequential integers, so the token
 * is the only thing distinguishing a participant from someone who guessed a number.
 *
 * The token rides as a query param because browsers cannot set headers on a WebSocket
 * handshake — the same approach `chatSocket.ts` already uses for `/ws/dm`.
 */
export function createAuthedProvider(room: string, doc: Y.Doc): WebsocketProvider {
  const url = (token: string | null | undefined) =>
    `${WS_URL_YJS}/${room}?token=${encodeURIComponent(token ?? "")}`;

  const provider = new WebsocketProvider(WS_URL_YJS, room, doc, {
    params: { token: useTokenState.getState().accessToken ?? "" },
  });

  // y-websocket freezes its URL at construction but re-reads `provider.url` on every
  // reconnect attempt, so mutating that one string re-authenticates a resumed session
  // without tearing down the doc or re-binding the editor.
  const unsubscribe = useTokenState.subscribe((state) => {
    provider.url = url(state.accessToken);
  });

  // The stored token can itself be stale: apiClient only refreshes when a request 401s, and
  // a quiet session makes no requests. Without this, an idle tab reconnects with a dead
  // token and retries every ~2.5s forever — sync stops silently, with no error surfaced.
  let refreshing = false;
  const onClose = () => {
    if (refreshing) return;
    refreshing = true;
    // Runs inside the socket's close callback: a throw here escapes into y-websocket's
    // emit loop and stops the reconnect cycle, so sync would die silently on the very
    // failure this exists to recover from.
    void Promise.resolve()
      .then(() => refreshAccessToken())
      .then((token) => {
        if (token) provider.url = url(token);
      })
      .catch(() => {
        /* keep the last URL and let the normal retry backoff handle it */
      })
      .finally(() => {
        refreshing = false;
      });
  };
  provider.on("connection-close", onClose);

  const destroy = provider.destroy.bind(provider);
  provider.destroy = () => {
    unsubscribe();
    provider.off("connection-close", onClose);
    destroy();
  };

  return provider;
}
