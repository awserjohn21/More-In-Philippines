import { dspLog } from "./AudioDspTypes";

/**
 * Native-noise-suppression control for the live mic track.
 *
 * Both functions here `applyConstraints` on an already-live track and then **read the
 * setting back** before reporting success. That readback is the whole point:
 * `applyConstraints` resolving does not mean the constraint was honoured — support is
 * uneven across browsers — and the bug this module exists to prevent was caused
 * precisely by assuming an unverified state.
 *
 * A second `getUserMedia` is deliberately avoided: it would re-derive the entire
 * acquisition side-effect chain (`localStreamRef`, the video element's `srcObject`,
 * `RTCRtpSender.replaceTrack`, the speaker analyser) and briefly drop the microphone.
 */

const firstAudioTrack = (stream: MediaStream): MediaStreamTrack | undefined =>
  stream.getAudioTracks()[0];

/** Reads what the track actually reports, not what we asked for. */
export const readsNativeNoiseSuppression = (stream: MediaStream): boolean => {
  const track = firstAudioTrack(stream);
  if (!track) return false;
  return track.getSettings().noiseSuppression === true;
};

const setNativeNoiseSuppression = async (
  stream: MediaStream,
  enabled: boolean,
): Promise<boolean> => {
  const track = firstAudioTrack(stream);
  if (!track) return false;

  try {
    await track.applyConstraints({ noiseSuppression: enabled });
  } catch (err) {
    // Logged, not swallowed: a rejection here ("constraint not satisfiable" vs. an
    // OverconstrainedError naming the offending key) is the only way to tell a browser
    // that *refuses* the change from one that accepts and ignores it. Still falls
    // through to the readback, since some browsers reject yet apply anyway.
    dspLog.warn(
      `native-ns: applyConstraints(${enabled}) rejected — ` +
        `${err instanceof Error ? `${err.name}: ${err.message}` : String(err)}`,
    );
  }

  // Chrome reconfigures the underlying audio source asynchronously, so getSettings()
  // read immediately after the promise resolves can still report the previous value.
  // Poll briefly rather than trusting a single immediate read — an earlier version did
  // that and reported a false "did not take effect" on every single call.
  for (let attempt = 0; attempt < 5; attempt++) {
    if (track.getSettings().noiseSuppression === enabled) return true;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }

  return track.getSettings().noiseSuppression === enabled;
};

/**
 * Attempts to drop native suppression on a live track because RNNoise is confirmed
 * running — stacking both is what real listeners reported as unclear, thin voice.
 *
 * **Chrome ignores this**, verified repeatedly: the promise resolves, no error is
 * thrown, and `getSettings()` keeps reporting `true` even after a 200ms settle-poll.
 * Native suppression is now therefore requested off at *acquisition* instead
 * (`buildAudioConstraint`), which Chrome does honour. This function is kept for the
 * mid-call toggle path, where re-acquiring would drop the mic, and for browsers that
 * do support live changes.
 *
 * Returns whether native suppression is now off. `false` means the browser kept it on.
 */
export const dropNativeNoiseSuppression = async (stream: MediaStream): Promise<boolean> => {
  const dropped = await setNativeNoiseSuppression(stream, false);
  if (dropped) {
    dspLog.info("native-ns: dropped — rnnoise confirmed active");
  } else {
    dspLog.warn(
      "native-ns: KEPT ON — this browser ignores live constraint changes; " +
        "acquisition-time constraint is the reliable path",
    );
  }
  return dropped;
};

/**
 * Re-enables native suppression after RNNoise has been *lost* mid-call — a suspended
 * AudioContext, a device change, a worklet crash. By that point native suppression has
 * already been dropped, so this is the one case ordering alone cannot cover.
 *
 * Setup-time failures do not need this: the acquisition constraint keeps native
 * suppression on until RNNoise is confirmed, so there is nothing to restore.
 *
 * Returns whether the track now genuinely reports suppression enabled.
 */
export const enableNativeNoiseSuppressionFallback = async (
  stream: MediaStream,
): Promise<boolean> => {
  dspLog.warn("fallback: re-enabling native suppression on the live track");
  const enabled = await setNativeNoiseSuppression(stream, true);
  if (enabled) {
    dspLog.warn("fallback: CONFIRMED — track now reports noiseSuppression=true");
  } else {
    dspLog.error(
      "fallback: NOT APPLIED — applyConstraints resolved but track still reports " +
        "noiseSuppression=false",
    );
  }
  return enabled;
};
