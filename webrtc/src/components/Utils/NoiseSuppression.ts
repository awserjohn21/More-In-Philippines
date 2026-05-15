import { loadRnnoise, RnnoiseWorkletNode, NoiseGateWorkletNode } from "@sapphi-red/web-noise-suppressor";
import rnnoiseWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import rnnoiseSimdWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import rnnoiseWorkletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import noiseGateWorkletUrl from "@sapphi-red/web-noise-suppressor/noiseGateWorklet.js?url";

/**
 * RNNoise — open-source ML-based noise suppression model (Xiph.org / Mozilla).
 * Same approach Jitsi Meet uses. Removes non-stationary noise (keyboard, dogs,
 * fans, music, background voices) far better than browser-native `noiseSuppression`.
 *
 * Sample rate must be 48 kHz — the model was trained on 48 kHz audio.
 */

let cachedWasm: ArrayBuffer | null = null;

interface NoiseSuppressionResult {
  stream: MediaStream;
  cleanup: () => void;
}

/**
 * Applies RNNoise to the audio track of `inputStream`.
 * Returns a new MediaStream combining the original video track(s) with a processed audio track.
 * On unsupported browsers (no AudioWorklet / WebAssembly) returns the original stream untouched.
 */
export const applyRnnoiseToStream = async (
  inputStream: MediaStream
): Promise<NoiseSuppressionResult> => {
  if (typeof AudioWorkletNode === "undefined" || typeof WebAssembly === "undefined") {
    return { stream: inputStream, cleanup: () => {} };
  }

  const audioTracks = inputStream.getAudioTracks();
  if (audioTracks.length === 0) {
    return { stream: inputStream, cleanup: () => {} };
  }

  try {
    // RNNoise requires 48 kHz sample rate.
    const ctx = new AudioContext({ sampleRate: 48000 });
    // AudioContext may start suspended in async callbacks — resume before processing.
    await ctx.resume();

    if (!cachedWasm) {
      cachedWasm = await loadRnnoise({
        url: rnnoiseWasmUrl,
        simdUrl: rnnoiseSimdWasmUrl,
      });
    }

    await ctx.audioWorklet.addModule(noiseGateWorkletUrl);
    await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);

    const audioOnlyStream = new MediaStream(audioTracks);
    const source = ctx.createMediaStreamSource(audioOnlyStream);

    const gate = new NoiseGateWorkletNode(ctx, {
      openThreshold: -45,
      closeThreshold: -55,
      holdMs: 150,
      maxChannels: 2,
    });

    const rnnoiseNode = new RnnoiseWorkletNode(ctx, {
      wasmBinary: cachedWasm,
      maxChannels: 2,
    });
    const dest = ctx.createMediaStreamDestination();

    source.connect(rnnoiseNode);
    rnnoiseNode.connect(gate);
    gate.connect(dest);

    // New stream: original video tracks + processed audio.
    const processedStream = new MediaStream([
      ...inputStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    const cleanup = () => {
      try { gate.disconnect(); } catch { /* noop */ }
      try { rnnoiseNode.disconnect(); } catch { /* noop */ }
      try { source.disconnect(); } catch { /* noop */ }
      try { rnnoiseNode.destroy(); } catch { /* noop */ }
      ctx.close().catch(() => {});
      dest.stream.getTracks().forEach((t) => t.stop());
    };

    return { stream: processedStream, cleanup };
  } catch (err) {
    console.warn("RNNoise setup failed, falling back to raw stream:", err);
    return { stream: inputStream, cleanup: () => {} };
  }
};
