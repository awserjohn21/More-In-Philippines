import { useCallback, useEffect, useRef, useState } from 'react';
import { CHAT_TRANSPORT } from '../config/api';
import { serverChatSummary } from '../components/Chat/serverChatSummary';
import api, { extractApiErrorCode } from '../components/Utils/apiClient';
import { useTokenState } from '../components/States/AuthStates';
import { computeCacheUnreadCounts } from '../components/Utils/chatLastRead';

const POLL_MS = 30_000;

/** Fired to make every open `useUnreadMessages` instance re-fetch immediately,
 * instead of waiting up to `POLL_MS`. `MlsPresence` calls `triggerUnreadRefresh()`
 * whenever its peer-agnostic welcome listener sees a brand-new conversation, so
 * the badge/toast reacts right away rather than on the next poll tick. */
const UNREAD_REFRESH_EVENT = "mls-welcome-received";

export function triggerUnreadRefresh(): void {
  window.dispatchEvent(new CustomEvent(UNREAD_REFRESH_EVENT));
}

/**
 * Fired when `MlsPresence` records a background message or a new conversation, so the
 * Messages pages reload their conversation list at once instead of on their 15s poll.
 * Separate from UNREAD_REFRESH_EVENT on purpose: the pages fire that one after every
 * reload, so listening to it would loop.
 */
const CONVERSATION_LIST_CHANGED_EVENT = "chat-conversation-list-changed";
/** Several messages arriving together cause one reload, not one each. */
const LIST_CHANGE_COALESCE_MS = 250;

export function notifyConversationListChanged(): void {
  window.dispatchEvent(new CustomEvent(CONVERSATION_LIST_CHANGED_EVENT));
}

/** Calls `onChange` (at most once per burst) whenever the conversation list changed in the background. */
export function useConversationListChanged(onChange: () => void): void {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onEvent = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        onChangeRef.current();
      }, LIST_CHANGE_COALESCE_MS);
    };
    window.addEventListener(CONVERSATION_LIST_CHANGED_EVENT, onEvent);
    return () => {
      window.removeEventListener(CONVERSATION_LIST_CHANGED_EVENT, onEvent);
      if (timer) clearTimeout(timer);
    };
  }, []);
}

/** `peer_user_id`/`peer_npub` are needed to cross-reference the local chat cache for the
 * MLS-transport unread fix below; the message pages map the rest of the full row. */
interface UnreadRow {
  unread_count: number;
  peer_user_id: number;
  peer_npub: string;
  silenced?: boolean;
}

function readCache(cacheKey: string): number {
  const parsed = parseInt(localStorage.getItem(cacheKey) || '0', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Total unread messages for the signed-in account, for the top bars' tab badge.
 *
 * Polls `/api/chat/conversations` from the bar itself rather than reading a
 * value the message pages publish: those pages only run while they are the
 * open tab, so a badge fed by them can never rise while the user is anywhere
 * else — which is exactly when a notification needs to appear. `cacheKey`
 * localStorage is a warm start (and the cross-tab channel), not the source of
 * truth.
 *
 * Polling stops permanently on `CHAT_ACCESS_DENIED`, the 403 an unapproved
 * lawyer gets from the chat scope — retrying can only repeat it.
 */
export function useUnreadMessages(cacheKey: string) {
  const [unread, setUnread] = useState(() => readCache(cacheKey));
  const deniedRef = useRef(false);

  useEffect(() => {
    let active = true;

    const fetchUnread = async () => {
      if (deniedRef.current) return;
      try {
        const { data } = await api.get<{ conversations: UnreadRow[] }>('/api/chat/conversations');
        if (!active) return;
        // A silenced pro bono client's messages raise no count (`chatGate.ts`).
        const rows = (data.conversations ?? []).filter((r) => !r.silenced);
        // Same MLS blind spot chatCache.ts/chatLastRead.ts fix for the sidebars: a conversation's
        // messages never reach the backend in the end-to-end modes, so serverChatSummary drops
        // the server's count there and what this device's local cache knows decides.
        const ownNpub = useTokenState.getState().npub;
        const cacheCounts = ownNpub
          ? await computeCacheUnreadCounts(ownNpub, rows.map((r) => ({ peerNpub: r.peer_npub, peerUserId: r.peer_user_id })))
          : new Map<string, number>();
        if (!active) return;
        const total = rows.reduce(
          (sum, c) => sum + Math.max(serverChatSummary(c, CHAT_TRANSPORT).unread, cacheCounts.get(c.peer_npub) ?? 0),
          0,
        );
        setUnread(total);
        localStorage.setItem(cacheKey, total.toString());
      } catch (err) {
        if (extractApiErrorCode(err) === 'CHAT_ACCESS_DENIED') deniedRef.current = true;
      }
    };

    const syncFromCache = () => setUnread(readCache(cacheKey));

    fetchUnread();
    const interval = setInterval(fetchUnread, POLL_MS);
    window.addEventListener('storage', syncFromCache);
    window.addEventListener(UNREAD_REFRESH_EVENT, fetchUnread);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('storage', syncFromCache);
      window.removeEventListener(UNREAD_REFRESH_EVENT, fetchUnread);
    };
  }, [cacheKey]);

  /** Optimistic clear on entering the messages tab; the next poll reconciles. */
  const clearUnread = useCallback(() => {
    setUnread(0);
    localStorage.setItem(cacheKey, '0');
  }, [cacheKey]);

  return { unread, clearUnread };
}
