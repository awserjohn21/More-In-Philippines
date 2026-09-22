/**
 * What the room tells someone whose connection has gone.
 *
 * The presence socket already reconnected with backoff, but silently: `ws.onclose` scheduled
 * a retry and set no state, so losing Wi-Fi mid-consultation froze the other participants
 * with no explanation, and a client had no way to tell "my internet dropped" from "the lawyer
 * walked away". The reconnection was never the missing part — saying so was.
 *
 * `offline` is kept apart from `reconnecting` because only the browser can distinguish them,
 * and the two need opposite things from the user: one to wait, one to fix their network.
 */
export type PresenceLinkState =
  /** Socket is up. Nothing is shown. */
  | "online"
  /** Dropped, retrying with backoff. */
  | "reconnecting"
  /** The browser reports no network at all. */
  | "offline"
  /** Retries are exhausted; nothing further happens without the user. */
  | "lost";

export interface PresenceLinkNotice {
  severity: "warning" | "error";
  message: string;
  /** Whether to offer a manual retry — only where automatic recovery has stopped. */
  showRetry: boolean;
}

export function presenceLinkNotice(state: PresenceLinkState): PresenceLinkNotice | null {
  switch (state) {
    case "online":
      return null;
    case "reconnecting":
      return {
        severity: "warning",
        message: "Reconnecting… you are still in the consultation, and the others can't see you right now.",
        showRetry: false,
      };
    case "offline":
      return {
        severity: "warning",
        message:
          "You appear to be offline. The consultation will resume on its own once your connection is back.",
        showRetry: false,
      };
    case "lost":
      return {
        severity: "error",
        message: "Could not reconnect to the consultation. Check your connection, then try again.",
        showRetry: true,
      };
  }
}

/**
 * Which state a drop puts us in, given what the browser knows about the network.
 *
 * Split out so the "offline beats reconnecting" precedence is stated once — telling someone
 * to wait for a reconnection that cannot happen is the thing worth not doing twice.
 */
export function stateAfterDrop(online: boolean): PresenceLinkState {
  return online ? "reconnecting" : "offline";
}
