/**
 * Hands a background 1:1 message from `MlsPresence` (mounted outside the router) to the
 * `NewMessageCard` inside the client and lawyer layouts, which can open the conversation
 * without a page reload. `announceNewMessage` reports whether a card took it, so a page with
 * no card falls back to the plain alert and no message goes unannounced.
 */
import { useEffect, useRef } from "react";

export interface NewMessageAnnouncement {
  peerHex: string;
  peerNpub: string;
}

type Handler = (announcement: NewMessageAnnouncement) => void;

const handlers = new Set<Handler>();

export function announceNewMessage(announcement: NewMessageAnnouncement): boolean {
  handlers.forEach((handler) => handler(announcement));
  return handlers.size > 0;
}

export function useNewMessageAnnouncements(onAnnouncement: Handler): void {
  const handlerRef = useRef(onAnnouncement);
  useEffect(() => {
    handlerRef.current = onAnnouncement;
  }, [onAnnouncement]);

  useEffect(() => {
    const handler: Handler = (announcement) => handlerRef.current(announcement);
    handlers.add(handler);
    return () => {
      handlers.delete(handler);
    };
  }, []);
}
