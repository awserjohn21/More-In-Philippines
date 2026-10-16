/**
 * Background catch-up for 1:1 conversations that aren't on screen. It runs the conversation's
 * own chat logic (`MlsChatSocket`: find the right room, build one if there is none, follow the
 * other person, re-send what never arrived) with no screen attached. This is what lets a
 * message reach someone who logged out, or who is on a new device, without either person
 * opening that chat first.
 *
 * After a logout every conversation needs it at once, so several run in parallel and each ends
 * shortly after its chat has re-sent what was stuck: the last conversation in a long list must
 * not wait minutes.
 */
import { MlsChatSocket } from "../Utils/mlsChatSocket";
import { convertToHex } from "../Utils/NostrUtilsGlobal";
import type { ChatMessage, ChatSocketHandlers } from "../Utils/chatSocket";
import { isChatOpenWith } from "./openChats";

/** Cap for a catch-up whose chat never connects, e.g. the other person's key can't be found. */
export const CATCH_UP_MS = 45_000;
/** After the re-sends finish: time for the other side's receipts and any last invitation. */
export const CATCH_UP_SETTLE_MS = 10_000;
export const CATCH_UP_CONCURRENCY = 4;

interface Closable {
  close(): void;
}

export interface DmCatchUp {
  /** `urgent` puts it at the front: the conversation just had activity, such as an invitation. */
  enqueue(peerNpub: string, options?: { urgent?: boolean }): void;
  stop(): void;
}

export function createDmCatchUp({
  onMessage,
  createSocket = (peerNpub, handlers) => new MlsChatSocket(peerNpub, handlers, { catchUp: true }),
}: {
  /** A message that arrived while catching up; the open chat would otherwise have shown it. */
  onMessage: (peerNpub: string, message: ChatMessage) => void;
  createSocket?: (peerNpub: string, handlers: ChatSocketHandlers) => Closable;
}): DmCatchUp {
  const queue: string[] = [];
  const running = new Map<string, { socket: Closable; timer: ReturnType<typeof setTimeout> }>();
  let stopped = false;

  const finish = (peerNpub: string) => {
    const entry = running.get(peerNpub);
    if (!entry) return;
    clearTimeout(entry.timer);
    console.warn(`[mls] catch-up finished for ${peerNpub.slice(0, 16)}…`);
    entry.socket.close();
    running.delete(peerNpub);
    pump();
  };

  const pump = () => {
    while (!stopped && running.size < CATCH_UP_CONCURRENCY && queue.length > 0) {
      const peerNpub = queue.shift() as string;
      const peerHex = convertToHex(peerNpub);
      if (!peerHex || isChatOpenWith(peerHex)) continue;
      console.warn(`[mls] catch-up started for ${peerNpub.slice(0, 16)}…`);
      const socket = createSocket(peerNpub, {
        onMessage: (message) => onMessage(peerNpub, message),
        // Not onOpen: a file being sent again can still be uploading long after the chat connects.
        onRecovered: () => {
          const entry = running.get(peerNpub);
          if (!entry) return;
          clearTimeout(entry.timer);
          entry.timer = setTimeout(() => finish(peerNpub), CATCH_UP_SETTLE_MS);
        },
      });
      running.set(peerNpub, { socket, timer: setTimeout(() => finish(peerNpub), CATCH_UP_MS) });
    }
  };

  return {
    enqueue(peerNpub, options = {}) {
      if (stopped || running.has(peerNpub)) return;
      const queued = queue.indexOf(peerNpub);
      if (queued !== -1) {
        if (!options.urgent) return;
        queue.splice(queued, 1);
      }
      if (options.urgent) {
        queue.unshift(peerNpub);
      } else {
        queue.push(peerNpub);
      }
      pump();
    },
    stop() {
      stopped = true;
      queue.length = 0;
      running.forEach(({ socket, timer }) => {
        clearTimeout(timer);
        socket.close();
      });
      running.clear();
    },
  };
}
