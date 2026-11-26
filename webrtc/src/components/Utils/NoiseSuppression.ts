import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import rnnoiseWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import rnnoiseSimdWasmUrl from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import rnnoiseWorkletUrl from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import fadeGateWorkletUrl from "./noiseGate.worklet.ts?worker&url";
import { DspResult, dspLog } from "./AudioDspTypes";

/**
 * RNNoise — open-source ML-based noise suppression model (Xiph.org / Mozilla).
 * Same approach Jitsi Meet uses. Removes non-stationary noise (keyboard, dogs,
 * fans, music, background voices) far better than browser-native `noiseSuppression`.
 *
 * Sample rate must be 48 kHz — the model was trained on 48 kHz audio.
 *
 * Every exit path returns a `DspResult` with a status and logs why. Returning the raw
 * stream silently — which this file used to do on three separate paths — is what let a
 * call run with no suppression at all while the UI reported it enabled.
 */

export interface GateSettings {
  openDb: number;
  closeDb: number;
  holdMs: number;
  attackMs: number;
  releaseMs: number;
}

// Measured 2026-11-25 on a real voice (docs/video/audio-health-logs.md): the old -45 dB hard gate
// cut 66% of quiet speech; this one cuts about 20%, against about 10% for RNNoise with no gate.
const PRODUCTION_GATE: GateSettings = { openDb: -60, closeDb: -70, holdMs: 300, attackMs: 5, releaseMs: 80 };

/**
 * Tri-state WASM cache. Previously a plain `ArrayBuffer | null`, which meant a failed
 * load looked identical to "not loaded yet" and was retried from scratch on every
 * subsequent call in the same tab.
 */
type WasmCache =
  | { state: "unloaded" }
  | { state: "loaded"; binary: ArrayBuffer }
  | { state: "failed"; reason: string };

let wasmCache: WasmCache = { state: "unloaded" };

/** Exposed for tests — module state otherwise persists across cases. */
export const __resetRnnoiseWasmCache = () => {
  wasmCache = { state: "unloaded" };
};

const passthrough = (
  stream: MediaStream,
  status: DspResult["status"],
  reason?: string,
): DspResult => ({ stream, cleanup: () => {}, status, reason });

/**
 * Applies RNNoise to the audio track of `inputStream`.
 *
 * Returns a new MediaStream combining the original video track(s) with a processed
 * audio track when `status === "active"`; otherwise returns `inputStream` untouched
 * with a status explaining why.
 *
 * `sharedContext` lets the caller run this and `VoiceEnhancement` in one AudioContext
 * instead of two chained graphs. When omitted, a 48 kHz context is created and owned
 * by the returned `cleanup`.
 */
export const applyRnnoiseToStream = async (
  inputStream: MediaStream,
  sharedContext?: AudioContext,
  gateSettings: GateSettings | "none" = PRODUCTION_GATE,
): Promise<DspResult> => {
  if (typeof AudioWorkletNode === "undefined" || typeof WebAssembly === "undefined") {
    const reason = "AudioWorklet or WebAssembly unavailable in this browser";
    dspLog.warn(`rnnoise: UNAVAILABLE — ${reason}`);
    return passthrough(inputStream, "unsupported", reason);
  }

  const audioTracks = inputStream.getAudioTracks();
  if (audioTracks.length === 0) {
    const reason = "stream carries no audio track";
    dspLog.warn(`rnnoise: UNAVAILABLE — ${reason}`);
    return passthrough(inputStream, "unsupported", reason);
  }

  if (wasmCache.state === "failed") {
    dspLog.warn(`rnnoise: FAILED — wasm load previously failed (${wasmCache.reason}), not retrying`);
    return passthrough(inputStream, "failed", wasmCache.reason);
  }

  let ctx: AudioContext | undefined;
  const ownsContext = !sharedContext;

  // Built up incrementally so a mid-setup throw can tear down exactly what exists so far —
  // see `teardownBuilt` below. On a *shared* context (the real call path: buildDspChain
  // passes one context to both this and VoiceEnhancement), a throw from e.g.
  // `new RnnoiseWorkletNode(...)` used to leave whatever was already built (in particular
  // `source`, a MediaStreamAudioSourceNode that pins the underlying MediaStreamTrack)
  // attached to that context for the rest of the call — each mic re-acquisition added
  // another orphan set, since only an owned context's `.close()` cleans up its nodes.
  let source: MediaStreamAudioSourceNode | undefined;
  let gate: AudioNode | undefined;
  let rnnoiseNode: RnnoiseWorkletNode | undefined;
  let dest: MediaStreamAudioDestinationNode | undefined;

  // Shared by the success-path `cleanup()` and the catch block, so the two can't drift
  // apart on which nodes/tracks get released. Only tears down a context this call
  // created — a shared one outlives this stage regardless of how it went.
  const teardownBuilt = () => {
    try { gate?.disconnect(); } catch { /* noop */ }
    try { rnnoiseNode?.disconnect(); } catch { /* noop */ }
    try { source?.disconnect(); } catch { /* noop */ }
    try { rnnoiseNode?.destroy(); } catch { /* noop */ }
    try { dest?.stream.getTracks().forEach((t) => t.stop()); } catch { /* noop */ }
    if (ownsContext) ctx?.close().catch(() => {});
  };

  try {
    // RNNoise requires 48 kHz sample rate.
    ctx = sharedContext ?? new AudioContext({ sampleRate: 48000 });
    // AudioContext may start suspended in async callbacks — resume before processing.
    await ctx.resume();

    if (wasmCache.state === "unloaded") {
      const startedAt = performance.now();
      try {
        const binary = await loadRnnoise({
          url: rnnoiseWasmUrl,
          simdUrl: rnnoiseSimdWasmUrl,
        });
        wasmCache = { state: "loaded", binary };
        dspLog.info(`rnnoise: wasm loaded in ${Math.round(performance.now() - startedAt)}ms`);
      } catch (err) {
        const reason = err instanceof Error ? err.message : "wasm fetch rejected";
        wasmCache = { state: "failed", reason };
        throw err;
      }
    }

    if (gateSettings !== "none") await ctx.audioWorklet.addModule(fadeGateWorkletUrl);
    await ctx.audioWorklet.addModule(rnnoiseWorkletUrl);
    dspLog.info(`rnnoise: worklets registered — rnnoise, gate=${gateSettings === "none" ? "none" : "fade"}`);

    const audioOnlyStream = new MediaStream(audioTracks);
    source = ctx.createMediaStreamSource(audioOnlyStream);

    if (gateSettings !== "none") {
      gate = new AudioWorkletNode(ctx, "mil-noise-gate", { processorOptions: gateSettings });
    }

    rnnoiseNode = new RnnoiseWorkletNode(ctx, {
      wasmBinary: (wasmCache as { state: "loaded"; binary: ArrayBuffer }).binary,
      maxChannels: 2,
    });
    dest = ctx.createMediaStreamDestination();

    source.connect(rnnoiseNode);
    if (gate) {
      rnnoiseNode.connect(gate);
      gate.connect(dest);
    } else {
      rnnoiseNode.connect(dest);
    }

    // New stream: original video tracks + processed audio.
    const processedStream = new MediaStream([
      ...inputStream.getVideoTracks(),
      ...dest.stream.getAudioTracks(),
    ]);

    dspLog.info(
      gateSettings === "none"
        ? "rnnoise: active — no gate"
        : `rnnoise: active — gate open=${gateSettings.openDb}dB close=${gateSettings.closeDb}dB hold=${gateSettings.holdMs}ms` +
            ` attack=${gateSettings.attackMs}ms release=${gateSettings.releaseMs}ms`,
    );
    return { stream: processedStream, cleanup: teardownBuilt, status: "active" };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    dspLog.error(`rnnoise: FAILED — ${reason}`);
    teardownBuilt();
    return passthrough(inputStream, "failed", reason);
  }
};