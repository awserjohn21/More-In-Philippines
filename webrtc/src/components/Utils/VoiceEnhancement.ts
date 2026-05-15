/**
 * Voice enhancement — broadcaster-style DSP chain:
 *   high-pass → warmth EQ → presence EQ → compressor → make-up gain.
 *
 * Mirrors the voice processing applied by Google Meet, Teams, and Zoom on top of
 * noise removal. Built entirely from Web Audio API primitives, so no WASM and
 * negligible CPU cost.
 */

interface VoiceEnhancementResult {
  stream: MediaStream;
  cleanup: () => void;
}

/**
 * Applies the voice DSP chain to the audio track of `inputStream`.
 * Returns a new MediaStream combining the original video track(s) with a processed audio track.
 * Falls back to the original stream if the Web Audio API is unavailable.
 */
export const applyVoiceEnhancementToStream = async (
  inputStream: MediaStream
): Promise<VoiceEnhancementResult> => {
  if (typeof AudioContext === "undefined") {
    return { stream: inputStream, cleanup: () => {} };
  }

  const audioTracks = inputStream.getAudioTracks();
  if (audioTracks.length === 0) {
    return { stream: inputStream, cleanup: () => {} };
  }

  try {
    const ctx = new AudioContext({ sampleRate: 48000 });
    // AudioContext may start suspended in async callbacks — resume before processing.
    await ctx.resume();
    const audioOnlyStream = new MediaStream(audioTracks);
    const source = ctx.createMediaStreamSource(audioOnlyStream);

    // 1. High-pass — strip rumble below 85 Hz.
    const hpf = ctx.createBiquadFilter();
    hpf.type = "highpass";
    hpf.frequency.value = 110;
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
    presence.frequency.value = 3000;
    presence.Q.value = 1.0;
    presence.gain.value = 3;

    // 4. Compressor — even out levels.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 30;
    compressor.ratio.value = 3;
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
      ctx.close().catch(() => {});
      dest.stream.getTracks().forEach((t) => t.stop());
    };

    return { stream: processedStream, cleanup };
  } catch (err) {
    console.warn("Voice enhancement setup failed, falling back to raw stream:", err);
    return { stream: inputStream, cleanup: () => {} };
  }
};
