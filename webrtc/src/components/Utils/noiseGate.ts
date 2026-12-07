// Mutes the microphone between words so background hiss is not sent, easing the sound in and
// out instead of switching it hard. This runs during every video call with noise cancellation
// on. When it misjudges, people report that a quiet speaker's words cut out or sentences lose
// their first or last syllable.

export interface FadeGateSettings {
  openDb: number;
  closeDb: number;
  holdMs: number;
  attackMs: number;
  releaseMs: number;
  sampleRate: number;
}

/** Hold is counted in blocks of this size, the same as the library gate it replaces in A/B runs. */
const RENDER_QUANTUM = 128;

const CLOSED = 0;
const OPEN = 1;
const CLOSING = 2;

export function createFadeGate({ openDb, closeDb, holdMs, attackMs, releaseMs, sampleRate }: FadeGateSettings) {
  const openLevel = Math.pow(10, openDb / 20);
  const closeLevel = Math.pow(10, closeDb / 20);
  const holdBlocks = Math.ceil(holdMs / ((1000 * RENDER_QUANTUM) / sampleRate));
  const upStep = attackMs > 0 ? 1000 / (attackMs * sampleRate) : 1;
  const downStep = releaseMs > 0 ? 1000 / (releaseMs * sampleRate) : 1;
  let state = CLOSED;
  let heldBlocks = 0;
  let gain = 0;

  return {
    process(input: Float32Array[], output: Float32Array[]) {
      const channels = Math.min(input.length, output.length);
      if (channels === 0) return;
      let level = 0;
      for (let c = 0; c < channels; c++) {
        let sum = 0;
        for (const s of input[c]) sum += s * s;
        level += Math.sqrt(sum / input[c].length) / channels;
      }

      // Same state machine as @sapphi-red/web-noise-suppressor's gate, so a 0 ms fade
      // reproduces the gate the 2026-11 baselines were measured on.
      if (state === CLOSED) {
        if (level > openLevel) state = OPEN;
      } else if (state === OPEN) {
        if (level < closeLevel) { state = CLOSING; heldBlocks = 0; }
      } else if (level > closeLevel) {
        state = OPEN;
      } else if (heldBlocks > holdBlocks) {
        state = CLOSED;
      } else {
        heldBlocks++;
      }

      const target = state === CLOSED ? 0 : 1;
      const length = input[0].length;
      for (let i = 0; i < length; i++) {
        gain = target > gain ? Math.min(target, gain + upStep) : Math.max(target, gain - downStep);
        for (let c = 0; c < channels; c++) output[c][i] = input[c][i] * gain;
      }
    },
  };
}
