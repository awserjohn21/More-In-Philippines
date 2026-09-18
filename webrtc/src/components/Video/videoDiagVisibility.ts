/**
 * Shared visibility state for `VideoDiagPanel`.
 *
 * Lives outside the panel component because three separate things toggle it — the panel's own
 * X button, the diagnostics button in VideoConference's control bar, and the
 * `__videoDiagShow()` console helper — and they have to agree without the panel needing to be
 * a child of whatever renders the button.
 *
 * Keeping it in its own module (rather than exporting the hook from `VideoDiagPanel.tsx`) is
 * also what lets that file stay component-only, so React Fast Refresh keeps working on it.
 */

import { useCallback, useSyncExternalStore } from "react";

const HIDDEN_STORAGE_KEY = "adVideoDiagHidden";

function loadHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

let hiddenState: boolean = loadHidden();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setDiagPanelHidden(next: boolean): void {
  if (hiddenState === next) return;
  hiddenState = next;
  try {
    if (next) localStorage.setItem(HIDDEN_STORAGE_KEY, "1");
    else localStorage.removeItem(HIDDEN_STORAGE_KEY);
  } catch {
    /* private mode / blocked storage — the in-memory flag still drives this session */
  }
  listeners.forEach((listener) => listener());
}

/** Non-reactive read of the current flag, for callers outside React's render cycle. */
export function isDiagPanelHidden(): boolean {
  return hiddenState;
}

/** `true` when the panel should render. Subscribing components re-render on every toggle. */
export function useDiagPanelHidden(): boolean {
  return useSyncExternalStore(subscribe, isDiagPanelHidden, isDiagPanelHidden);
}

/** Read-and-flip helper for the control-bar button. */
export function useDiagPanelToggle(): { visible: boolean; toggle: () => void } {
  const hidden = useDiagPanelHidden();
  const toggle = useCallback(() => setDiagPanelHidden(!hiddenState), []);
  return { visible: !hidden, toggle };
}
