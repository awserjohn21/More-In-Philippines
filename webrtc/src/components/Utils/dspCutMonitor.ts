// Watches whether the call's own noise removal mutes the user's words before they are sent,
// which the other person hears as speech cutting in and out. This runs during every video call
// with noise cancellation or voice enhancement on, and when someone reports "my voice keeps
// dropping" or "I can't hear the start of their sentences".

export const DEFAULT_SPEECH_DB = -50;
/** Noise removal on clean speech costs a few dB; a gate closing on a word costs far more. */
export const CUT_ATTENUATION_DB = 20;
/** Shorter than this is not audible as a dropout, and timer jitter makes it unreliable. */
export const MIN_CUT_MS = 100;

export type DspWindow = "skipped" | "silence" | "speech" | "cut";

export interface DspCutSummary {
  windowMs: number;
  speechMs: number;
  cutMs: number;
  cuts: number;
  rawP50Db: number | null;
  rawP10Db: number | null;
}

const toDb = (rms: number) => (rms > 0 ? 20 * Math.log10(rms) : -Infinity);

export function classifyDspWindow(
  rawRms: number,
  outRms: number,
  enabled: boolean,
  speechDb: number = DEFAULT_SPEECH_DB,
): DspWindow {
  if (!enabled) return "skipped";
  const rawDb = toDb(rawRms);
  if (rawDb <= speechDb || rawDb === -Infinity) return "silence";
  return outRms === 0 || toDb(outRms) <= rawDb - CUT_ATTENUATION_DB ? "cut" : "speech";
}

const percentile = (sorted: number[], p: number) =>
  sorted[Math.max(0, Math.ceil((sorted.length * p) / 100) - 1)];

export function createCutAccumulator(intervalMs: number, minCutMs: number = MIN_CUT_MS) {
  let windowMs = 0;
  let speechMs = 0;
  let cutMs = 0;
  let cuts = 0;
  let runMs = 0;
  let speechLevels: number[] = [];

  const closeRun = () => {
    if (runMs >= minCutMs) {
      cutMs += runMs;
      cuts += 1;
    }
    runMs = 0;
  };

  return {
    push(window: DspWindow, rawDb: number) {
      windowMs += intervalMs;
      if (window === "cut") {
        runMs += intervalMs;
      } else {
        closeRun();
      }
      if (window === "speech" || window === "cut") {
        speechMs += intervalMs;
        speechLevels.push(Math.round(rawDb));
      }
    },
    summary(): DspCutSummary {
      const pending = runMs >= minCutMs ? runMs : 0;
      const sorted = [...speechLevels].sort((a, b) => b - a);
      return {
        windowMs,
        speechMs,
        cutMs: cutMs + pending,
        cuts: cuts + (pending > 0 ? 1 : 0),
        rawP50Db: sorted.length ? percentile(sorted, 50) : null,
        // Descending, so the 90th position is the quiet end: how soft this speaker gets.
        rawP10Db: sorted.length ? percentile(sorted, 90) : null,
      };
    },
    reset() {
      windowMs = speechMs = cutMs = cuts = runMs = 0;
      speechLevels = [];
    },
  };
}

/**
 * Taps both streams in its own AudioContext. Tapping the live DSP context instead reads as
 * permanent silence in Chromium (see scheduleSignalCheck in VideoConference.tsx), and a
 * monitor that sees silence everywhere would report every word as cut.
 */
export function startDspCutMonitor(
  raw: MediaStream,
  processed: MediaStream,
  opts: {
    speechDb?: number;
    intervalMs?: number;
    summaryEveryMs?: number;
    onSummary?: (s: DspCutSummary) => void;
  } = {},
): () => void {
  const intervalMs = opts.intervalMs ?? 100;
  const summaryEveryMs = opts.summaryEveryMs ?? 60_000;
  let ctx: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let sinceSummary = 0;

  try {
    if (typeof AudioContext === "undefined") return () => {};
    const rawTrack = raw.getAudioTracks()[0];
    const outTrack = processed.getAudioTracks()[0];
    if (!rawTrack || !outTrack) return () => {};

    ctx = new AudioContext();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const tap = (stream: MediaStream) => {
      const analyser = ctx!.createAnalyser();
      analyser.fftSize = 2048;
      ctx!.createMediaStreamSource(stream).connect(analyser);
      return { analyser, buf: new Float32Array(analyser.fftSize) };
    };
    const rawTap = tap(raw);
    const outTap = tap(processed);
    const rmsOf = ({ analyser, buf }: { analyser: AnalyserNode; buf: Float32Array }) => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
      return Math.sqrt(sum / buf.length);
    };
    const acc = createCutAccumulator(intervalMs);

    timer = setInterval(() => {
      try {
        const rawRms = rmsOf(rawTap);
        const outRms = rmsOf(outTap);
        const enabled = rawTrack.enabled && outTrack.enabled && rawTrack.readyState === "live";
        acc.push(classifyDspWindow(rawRms, outRms, enabled, opts.speechDb), toDb(rawRms));
        sinceSummary += intervalMs;
        if (sinceSummary >= summaryEveryMs) {
          sinceSummary = 0;
          opts.onSummary?.(acc.summary());
          acc.reset();
        }
      } catch {
        /* a monitor must never break the call */
      }
    }, intervalMs);
  } catch {
    /* fall through to a stop that releases whatever was built */
  }

  return () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
    ctx?.close().catch(() => {});
    ctx = null;
  };
}
