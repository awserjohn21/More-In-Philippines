/**
 * MediaRecovery — tiered getUserMedia acquisition with automatic fallback.
 *
 * Tiers (applied in order until one succeeds):
 *   1. Exact constraints as provided.
 *   2. Relax video to ideal-only (drop exact device ID).
 *   3. Audio-only (disable video).
 *   4. Bare audio (no device preferences).
 *   5. Full page reload with a saved RecoverySnapshot (last resort; limited to MAX_RELOAD_ATTEMPTS).
 *
 * If all tiers fail, rejects with `MediaUnrecoverableError` containing the last error and
 * the list of tier labels that were attempted.
 */

import { saveSnapshot, canReload, type RecoverySnapshot } from "./SessionRecovery";

export interface AcquireOptions {
  constraints: MediaStreamConstraints;
  /** Called before each re-acquisition attempt to release audio processing nodes. */
  closeAudioContexts: () => void;
  /** Builds the snapshot that will be stored before a Tier-5 reload. */
  buildSnapshot: () => RecoverySnapshot;
}

/** Thrown by `acquireWithRecovery` when all tiers are exhausted. */
export class MediaUnrecoverableError extends Error {
  readonly lastError: Error | undefined;
  readonly attempted: string[];

  constructor(lastError: Error | undefined, attempted: string[]) {
    super(`Media acquisition failed after trying: ${attempted.join(", ")}`);
    this.name = "MediaUnrecoverableError";
    this.lastError = lastError;
    this.attempted = attempted;
  }
}

async function tryGetUserMedia(
  constraints: MediaStreamConstraints,
): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(constraints);
}

/**
 * Attempts to acquire a local MediaStream using a five-tier recovery strategy.
 * Resolves with the first stream that succeeds, or rejects with `MediaUnrecoverableError`.
 */
export async function acquireWithRecovery(opts: AcquireOptions): Promise<MediaStream> {
  const { constraints, closeAudioContexts, buildSnapshot } = opts;
  const attempted: string[] = [];
  let lastError: Error | undefined;

  // ── Tier 1: Exact constraints ───────────────────────────────────────────────
  try {
    attempted.push("tier1-exact");
    closeAudioContexts();
    return await tryGetUserMedia(constraints);
  } catch (err) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  // ── Tier 2: Relax video to ideal device (drop exact constraint) ─────────────
  if (constraints.video && constraints.video !== false) {
    try {
      attempted.push("tier2-relaxed-video");
      closeAudioContexts();
      const relaxed: MediaStreamConstraints = {
        audio: constraints.audio,
        video:
          typeof constraints.video === "object"
            ? { ...constraints.video, deviceId: undefined }
            : true,
      };
      return await tryGetUserMedia(relaxed);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // ── Tier 3: Audio only (disable video) ─────────────────────────────────────
  try {
    attempted.push("tier3-audio-only");
    closeAudioContexts();
    return await tryGetUserMedia({ video: false, audio: constraints.audio });
  } catch (err) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  // ── Tier 4: Bare audio (drop all device preferences) ───────────────────────
  try {
    attempted.push("tier4-bare-audio");
    closeAudioContexts();
    return await tryGetUserMedia({
      video: false,
      audio: { echoCancellation: true, autoGainControl: true },
    });
  } catch (err) {
    lastError = err instanceof Error ? err : new Error(String(err));
  }

  // ── Tier 5: Full page reload with snapshot ──────────────────────────────────
  attempted.push("tier5-reload");
  if (canReload()) {
    const snap = buildSnapshot();
    saveSnapshot(snap);
    const url = new URL(window.location.href);
    url.searchParams.set("recovering", "1");
    window.location.replace(url.toString());
    // The page is reloading — this promise never settles.
    return new Promise<MediaStream>(() => {});
  }

  throw new MediaUnrecoverableError(lastError, attempted);
}
