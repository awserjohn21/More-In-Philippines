/**
 * Shared result and status types for the local audio DSP pipeline
 * (`NoiseSuppression.ts` → `VoiceEnhancement.ts`), plus the `[audio-dsp]` logger.
 *
 * Before this existed, both stages returned `{ stream, cleanup }` on success *and* on
 * every failure path — a shape identical to success, so the caller could not tell that
 * processing had silently been skipped. `DspResult` makes failure a value the caller
 * has to look at.
 */

/** Outcome of attempting to build one DSP stage. */
export type DspStatus =
  /** Stage is built and processing. */
  | "active"
  /** Stage failed; the browser's own noise suppression is carrying the load instead. */
  | "fallback-native"
  /** Environment can't run this stage (no AudioWorklet / WebAssembly / AudioContext). */
  | "unsupported"
  /** Setup threw. `reason` carries the cause. */
  | "failed"
  /** Turned off by the user — not a fault, and must not read as one in the UI. */
  | "disabled";

export interface DspResult {
  /** Processed stream, or the input stream untouched when `status !== "active"`. */
  stream: MediaStream;
  cleanup: () => void;
  status: DspStatus;
  /** Short human-readable cause. Present whenever status is not "active"/"disabled". */
  reason?: string;
}

/** Live pipeline state, mirrored into `useCallTypes` so the UI can subscribe. */
export interface AudioDspStatus {
  rnnoise: DspStatus;
  voiceEnhancement: DspStatus;
  /** What the mic track *actually* reports, not what we asked for. */
  nativeSuppression: boolean;
  updatedAt: number;
}

export const initialAudioDspStatus: AudioDspStatus = {
  rnnoise: "disabled",
  voiceEnhancement: "disabled",
  nativeSuppression: false,
  updatedAt: 0,
};

/** True when the outgoing stream has no noise suppression of any kind. */
export const isPipelineUnprotected = (s: AudioDspStatus): boolean =>
  s.rnnoise !== "active" && s.rnnoise !== "fallback-native" && !s.nativeSuppression;

const PREFIX = "[audio-dsp]";

/**
 * One line per event, `key=value` for facts, never a raw object or MediaStream dump.
 * A healthy join is ~6 lines, so a degraded one is obvious at a glance rather than
 * needing a diff against a known-good run.
 */
export const dspLog = {
  /** Normal progress. */
  info: (message: string) => console.info(`${PREFIX} ${message}`),
  /** Degraded but compensated — still usable audio. */
  warn: (message: string) => console.warn(`${PREFIX} ${message}`),
  /** Genuine failure, including the unprotected case. */
  error: (message: string) => console.error(`${PREFIX} ${message}`),
};

/** Formats the `✓ / ⚠ / ✗ pipeline …` summary — the one line that answers "is this working?". */
export const logPipelineSummary = (s: AudioDspStatus, sampleRate: number, channels: number) => {
  const shape = `${sampleRate}Hz ${channels}ch`;
  if (isPipelineUnprotected(s)) {
    dspLog.error("✗ pipeline unprotected — no noise suppression on the outgoing stream");
    return;
  }
  if (s.rnnoise === "active") {
    dspLog.info(
      `✓ pipeline ready — rnnoise=active eq=${s.voiceEnhancement} ` +
        `native-ns=${s.nativeSuppression ? "on" : "off"} · ${shape}`,
    );
    return;
  }
  dspLog.warn(
    `⚠ pipeline degraded — rnnoise=${s.rnnoise} eq=${s.voiceEnhancement} · ` +
      "you are hearing browser suppression only",
  );
};
