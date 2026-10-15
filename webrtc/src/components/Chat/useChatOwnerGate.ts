// Decides whether chat may run in this tab, for the background inbox, an open conversation and
// in-call chat. Opening a conversation or joining a call moves chat to this tab automatically;
// if chat then shows "Chat is open in another tab" or never connects, check this hook.
import { useEffect, useRef } from "react";
import { useChatOwnership, type ChatOwnership } from "./chatOwnership";
import { ensureChatOwnership } from "./chatTabLock";

/**
 * Returns where chat runs for this account. `autoTakeOverKey` names what was just opened (a
 * conversation, a call); a new key asks to move chat here once. It is never asked again for
 * the same key, so after another tab takes chat this tab doesn't pull it straight back.
 *
 * Call it before any effect that builds a connection: its effect sets the lock state
 * synchronously, and effects run in the order they are declared.
 */
export function useChatOwnerGate(npub: string | null, autoTakeOverKey: string | null): ChatOwnership {
  const status = useChatOwnership((s) => s.status);
  const askedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!npub) return;
    if (autoTakeOverKey && askedFor.current !== autoTakeOverKey) {
      askedFor.current = autoTakeOverKey;
      void ensureChatOwnership(npub, { takeOver: true });
    } else if (!autoTakeOverKey) {
      void ensureChatOwnership(npub, { takeOver: false });
    }
  }, [npub, autoTakeOverKey]);

  return status;
}
