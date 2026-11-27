// Runs the microphone gate inside the browser's audio thread during a video call, so speech is
// eased in and out without delay. When it fails to load, noise cancellation reports itself
// failed and the call falls back to the browser's own noise suppression.
import { createFadeGate, type FadeGateSettings } from "./noiseGate";

// The audio-worklet global scope, which TypeScript's DOM library does not describe.
declare const sampleRate: number;
declare class AudioWorkletProcessor {}
declare function registerProcessor(name: string, processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor): void;

class FadeGateProcessor extends AudioWorkletProcessor {
  private gate: ReturnType<typeof createFadeGate>;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const o = options.processorOptions as Partial<FadeGateSettings>;
    this.gate = createFadeGate({
      openDb: o.openDb ?? -45,
      closeDb: o.closeDb ?? -55,
      holdMs: o.holdMs ?? 150,
      attackMs: o.attackMs ?? 0,
      releaseMs: o.releaseMs ?? 0,
      sampleRate,
    });
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    if (inputs[0]?.[0]?.length) this.gate.process(inputs[0], outputs[0]);
    return true;
  }
}

registerProcessor("mil-noise-gate", FadeGateProcessor);
