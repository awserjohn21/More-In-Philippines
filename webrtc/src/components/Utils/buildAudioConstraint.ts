import { dspLog } from "./AudioDspTypes";

/**
 * Single source of truth for the microphone constraint used at acquisition.
 *
 * Why this exists: the RNNoise-vs-native-suppression invariant used to be duplicated
 * at every `getUserMedia` call site, and the copies disagreed about *when* native
 * suppression may be switched off. That drift is what allowed a call to end up with
 * neither suppressor running (see docs/AUDIO_DSP_HARDENING_PLAN.md).
 *
 * The rule, in one place:
 *
 *   Native noise suppression is requested OFF at acquisition **only when RNNoise is
 *   both wanted and predictably able to start**. Otherwise it is requested ON.
 *
 * This is deliberately not the "always acquire with it on, drop it later" design that
 * came before, and the reason is measured rather than theoretical: Chrome silently
 * ignores `applyConstraints({ noiseSuppression: false })` on an already-live track.
 * It resolves without throwing and `getSettings()` keeps reporting `true` — verified
 * over repeated runs, including with a 200ms settle-poll to rule out async lag. The
 * constraint is only honoured at `getUserMedia` time. Leaving native suppression on
 * therefore meant RNNoise *and* Chrome's suppressor stacked on every call, which real
 * listeners reported as unclear, low-quality voice.
 *
 * The safety property the old ordering existed to protect is preserved a different
 * way: `isRnnoiseLikelyAvailable()` gates the decision on a synchronous capability
 * check, and the caller re-acquires with suppression ON if RNNoise still fails to
 * come up. So the unsafe state — neither suppressor running, silently — is still
 * unreachable; it just costs a rare mic re-grab on the failure path instead of
 * permanent double processing on the success path. Three call sites enforce this,
 * all in VideoConference.tsx: the initial acquisition, `reapplyAudioDsp`'s explicit
 * "turn RNNoise off" branch, and — for RNNoise failing on a mid-call rebuild that
 * still wants it on (e.g. toggling voice enhancement alone) — `buildDspChain`'s live
 * restore attempt, with `reapplyAudioDsp` re-acquiring as the last resort if that fails.
 *
 * Echo cancellation and AGC are unconditional: RNNoise replaces neither, and AEC in
 * particular can only be done by the browser, which has access to the speaker output.
 */

/**
 * Whether RNNoise can be expected to initialise in this environment.
 *
 * Must stay **synchronous** — its whole purpose is to inform the constraint we build
 * *before* calling `getUserMedia`, so it cannot await a WASM load. It therefore checks
 * capability rather than certainty, and the caller must still verify the actual result
 * and recover if this guess was wrong.
 */
export const isRnnoiseLikelyAvailable = (): boolean =>
  typeof AudioWorkletNode !== "undefined" &&
  typeof WebAssembly !== "undefined" &&
  typeof AudioContext !== "undefined";

export interface AudioConstraintOptions {
  /** Preferred input device id; omitted from the constraint when absent. */
  micDeviceId?: string | null;
  /**
   * Whether the user wants RNNoise. When true *and* the environment looks capable,
   * native suppression is requested off so the two don't stack.
   */
  noiseCancellation?: boolean;
  /**
   * Forces native suppression on regardless of the above — used by the re-acquisition
   * path after RNNoise has actually failed, where guessing again would be wrong.
   */
  forceNativeSuppression?: boolean;
}

/** Builds the audio constraint for `getUserMedia`. */
export const buildAudioConstraint = ({
  micDeviceId,
  noiseCancellation = true,
  forceNativeSuppression = false,
}: AudioConstraintOptions = {}): MediaTrackConstraints => {
  const wantsRnnoise = noiseCancellation && !forceNativeSuppression;
  const rnnoiseViable = wantsRnnoise && isRnnoiseLikelyAvailable();
  const nativeSuppression = !rnnoiseViable;

  dspLog.info(
    `requesting mic — native-ns=${nativeSuppression ? "on" : "off"} ` +
      `(rnnoise ${wantsRnnoise ? (rnnoiseViable ? "expected" : "unsupported here") : "disabled"})` +
      `${forceNativeSuppression ? " [forced after rnnoise failure]" : ""}`,
  );

  return {
    ...(micDeviceId ? { deviceId: { ideal: micDeviceId } } : {}),
    echoCancellation: true,
    autoGainControl: true,
    noiseSuppression: nativeSuppression,
  };
};
