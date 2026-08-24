import { DspResult, dspLog } from "./AudioDspTypes";

/**
 * Voice enhancement — broadcaster-style DSP chain:
 *   high-pass → warmth EQ → presence EQ → compressor → make-up gain → air shelf.
 *
 * Mirrors the voice processing applied by Google Meet, Teams, and Zoom on top of
 * noise removal. Built entirely from Web Audio API primitives, so no WASM and
 * negligible CPU cost.
 *
 * Note there is no "fallback" for this stage and there cannot be: the browser exposes
 * no native EQ or compressor to fall back to (unlike noise suppression). A failure
 * here means the stage is skipped — the contract is that it must never be skipped
 * *silently*, which is what the `DspResult` status and the log lines below provide.
 */

const HPF_HZ = 110;
const PRESENCE_HZ = 3000;
const PRESENCE_GAIN_DB = 3;
const COMP_THRESHOLD_DB = -24;
const COMP_RATIO = 3;

const passthrough = (
  stream: MediaStream,
  status: DspResult["status"],
  reason?: string,
): DspResult => ({ stream, cleanup: () => {}, status, reason });

/**
 * Applies the voice DSP chain to the audio track of `inputStream`.
 *
 * `sharedContext` lets this run in the same AudioContext as `NoiseSuppression`
 * instead of chaining a second graph. When omitted, a 48 kHz context is created and
 * owned by the returned `cleanup`.
 */
export const applyVoiceEnhancementToStream = async (
  inputStream: MediaStream,
  sharedContext?: AudioContext,
): Promise<DspResult> => {
  if (typeof AudioContext === "undefined") {
    const reason = "Web Audio API unavailable in this browser";
    dspLog.warn(`voice-eq: UNAVAILABLE — ${reason}`);
    return passthrough(inputStream, "unsupported", reason);
  }

  const audioTracks = inputStream.getAudioTracks();
  if (audioTracks.length === 0) {
    const reason = "stream carries no audio track";
    dspLog.warn(`voice-eq: UNAVAILABLE — ${reason}`);
    return passthrough(inputStream, "unsupported", reason);
  }

  let ctx: AudioContext | undefined;
  const ownsContext = !sharedContext;

  try {
    ctx = sharedContext ?? new AudioContext({ sampleRate: 48000 });
    // AudioContext may start suspended in async callbacks — resume before processing.
    await ctx.resume();
    const audioOnlyStream = new MediaStream(audioTracks);
    const source = ctx.createMediaStreamSource(audioOnlyStream);

    // 1. High-pass — strip rumble.
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = HPF_HZ;
    hpf.Q.value = 0.7;

    // 2. Warmth — gentle peak around 200 Hz.
    const warmth = ctx.createBiquadFilter();
    warmth.type = "peaking";
    warmth.frequency.value = 200;
    warmth.Q.value = 1.0;
    warmth.gain.value = 1.5;

    // 3. Presence — clarity peak around 3 kHz.
    const presence = ctx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = PRESENCE_HZ;
    presence.Q.value = 1.0;
    presence.gain.value = PRESENCE_GAIN_DB;

    // 4. Compressor — even out levels.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = COMP_THRESHOLD_DB;
    compressor.knee.value = 30;
    compressor.ratio.value = COMP_RATIO;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.12;

    // 5. Make-up gain — recover level lost to compression.
    const makeUp = ctx.createGain();
    makeUp.gain.value = 1.55;

    // 6. Air shelf — restore sibilant clarity (s/sh/f/th) lost during noise suppression.
    const air = ctx.createBiquadFilter();
    air.type = "highshelf";
    air.frequency.value = 9000;
    air.gain.value = 1;

    const dest = ctx.createMediaStreamDestination();

    source.connect(hpf);
    hpf.connect(warmth);
    warmth.connect(presence);
    presence.connect(compressor);
    compressor.connect(makeUp);
    makeUp.connect(air);
    air.connect(dest);

    const processedStream = new MediaStream([
      ...inputStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    const cleanup = () => {
      try { source.disconnect(); } catch { /* noop */ }
      try { hpf.disconnect(); } catch { /* noop */ }
      try { warmth.disconnect(); } catch { /* noop */ }
      try { presence.disconnect(); } catch { /* noop */ }
      try { compressor.disconnect(); } catch { /* noop */ }
      try { makeUp.disconnect(); } catch { /* noop */ }
      try { air.disconnect(); } catch { /* noop */ }
      // Only tear down a context we created — a shared one outlives this stage.
      if (ownsContext) ctx?.close().catch(() => {});
      dest.stream.getTracks().forEach((t) => t.stop());
    };

    dspLog.info(
      `voice-eq: active — hpf=${HPF_HZ}Hz presence=+${PRESENCE_GAIN_DB}dB@${PRESENCE_HZ / 1000}kHz ` +
        `comp=${COMP_RATIO}:1@${COMP_THRESHOLD_DB}dB`,
    );
    return { stream: processedStream, cleanup, status: "active" };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    dspLog.error(`voice-eq: FAILED — ${reason}`);
    if (ownsContext) ctx?.close().catch(() => {});
    return passthrough(inputStream, "failed", reason);
  }
};
