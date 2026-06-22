/**
 * SessionRecovery — persists and restores session state across Tier-5 media-recovery reloads.
 *
 * Tier 5 is a full page reload triggered when all lower-tier media re-acquisition strategies
 * (constraint relaxation, device switching, etc.) have been exhausted. Before reloading,
 * the caller serialises the current session state into sessionStorage so the app can restore
 * device selections, display name, and audio preferences on the next mount without prompting
 * the user again.
 */

const SNAPSHOT_KEY = "session_recovery_snapshot";
const RELOAD_HISTORY_KEY = "session_recovery_reloads";

/** Maximum number of Tier-5 reload attempts allowed per session. */
const MAX_RELOAD_ATTEMPTS = 3;

export interface RecoverySnapshot {
  version: 1;
  timestamp: number;
  room: string;
  displayName: string;
  role: string | null;
  deviceSelections: {
    cameraId: string;
    micId: string;
  };
  preferences: {
    noiseCancel: boolean;
    voiceEnhance: boolean;
  };
}

/**
 * Saves a snapshot to sessionStorage and appends the current timestamp to the reload
 * history so callers can enforce a maximum reload budget.
 */
export function saveSnapshot(snap: RecoverySnapshot): void {
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snap));
    const history = getReloadHistory();
    history.push(snap.timestamp);
    sessionStorage.setItem(RELOAD_HISTORY_KEY, JSON.stringify(history));
  } catch {
    // sessionStorage may be unavailable (private browsing quota, etc.) — fail silently.
  }
}

/**
 * Reads and removes the snapshot from sessionStorage.
 * Returns `null` if no snapshot is present or if it fails to parse.
 */
export function consumeSnapshot(): RecoverySnapshot | null {
  try {
    const raw = sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(SNAPSHOT_KEY);
    const snap = JSON.parse(raw) as RecoverySnapshot;
    if (snap.version !== 1) return null;
    return snap;
  } catch {
    return null;
  }
}

/**
 * Returns how many Tier-5 reloads have been attempted in the current session.
 * Timestamps older than 5 minutes are pruned to prevent stale counts.
 */
export function getReloadHistory(): number[] {
  try {
    const raw = sessionStorage.getItem(RELOAD_HISTORY_KEY);
    if (!raw) return [];
    const history = JSON.parse(raw) as number[];
    const cutoff = Date.now() - 5 * 60 * 1000;
    return history.filter((t) => t > cutoff);
  } catch {
    return [];
  }
}

/**
 * Returns `true` if there is still reload budget remaining for Tier-5 recovery.
 */
export function canReload(): boolean {
  return getReloadHistory().length < MAX_RELOAD_ATTEMPTS;
}

/**
 * Clears the reload history. Should be called on a clean Leave/End Call so that the
 * next session starts with a fresh Tier-5 budget.
 */
export function clearReloadHistory(): void {
  try {
    sessionStorage.removeItem(RELOAD_HISTORY_KEY);
    sessionStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // ignore
  }
}
