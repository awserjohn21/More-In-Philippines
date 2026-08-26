import { useCallback, useEffect, useRef, useState } from 'react';
import api, { extractApiErrorCode } from '../components/Utils/apiClient';

const POLL_MS = 30_000;

/** Only `unread_count` matters here; the message pages map the full row. */
interface UnreadRow {
  unread_count: number;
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
        const total = (data.conversations ?? []).reduce((sum, c) => sum + (c.unread_count || 0), 0);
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
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener('storage', syncFromCache);
    };
  }, [cacheKey]);

  /** Optimistic clear on entering the messages tab; the next poll reconciles. */
  const clearUnread = useCallback(() => {
    setUnread(0);
    localStorage.setItem(cacheKey, '0');
  }, [cacheKey]);

  return { unread, clearUnread };
}
