/**
 * Shared visibility state for `ChatDiagPanel`, mirroring
 * `Video/videoDiagVisibility.ts` — same external-store shape, its own storage
 * key, and kept in its own module so the panel file stays component-only and
 * React Fast Refresh keeps working on it.
 *
 * One deliberate difference from the video panel: this one starts **hidden**.
 * The video panel is visible by default, and two floating overlays opening in
 * the same corner would fight each other. Chat diagnostics are opened from the
 * button beside the chat's encryption pill — where someone already looks when
 * chat seems wrong — or via `__chatDiagShow()`.
 */

import { useCallback, useSyncExternalStore } from "react";

const VISIBLE_STORAGE_KEY = "adChatDiagVisible";

function loadVisible(): boolean {
  try {
    return localStorage.getItem(VISIBLE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let visibleState: boolean = loadVisible();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setChatDiagVisible(next: boolean): void {
  if (visibleState === next) return;
  visibleState = next;
  try {
    if (next) localStorage.setItem(VISIBLE_STORAGE_KEY, "1");
    else localStorage.removeItem(VISIBLE_STORAGE_KEY);
  } catch {
    /* private mode / blocked storage — the in-memory flag still drives this session */
  }
  listeners.forEach((listener) => listener());
}

/** Non-reactive read, for callers outside React's render cycle. */
export function isChatDiagVisible(): boolean {
  return visibleState;
}

export function useChatDiagVisible(): boolean {
  return useSyncExternalStore(subscribe, isChatDiagVisible, isChatDiagVisible);
}

/** Read-and-flip helper for the chat header's button. */
export function useChatDiagToggle(): { visible: boolean; toggle: () => void } {
  const visible = useChatDiagVisible();
  const toggle = useCallback(() => setChatDiagVisible(!visibleState), []);
  return { visible, toggle };
}
