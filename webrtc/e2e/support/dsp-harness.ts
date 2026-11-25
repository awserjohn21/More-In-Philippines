// Plays a speech clip through the call's real microphone chain (noise removal, then voice
// enhancement) at several volumes and measures how much of the speech comes out muted. This
// runs when someone investigates "audio keeps cutting out" in calls; it needs no login.
//
// Speech/pause truth comes from the clip itself at full level, not from the quieter copies:
// a quiet speaker whose words fall under the gate is exactly the case being measured, so the
// quiet copy cannot be the one deciding what counts as speech.
import { applyRnnoiseToStream, type GateSettings } from "../../src/components/Utils/NoiseSuppression";
import { applyVoiceEnhancementToStream } from "../../src/components/Utils/VoiceEnhancement";
import { classifyDspWindow, createCutAccumulator } from "../../src/components/Utils/dspCutMonitor";

const SR = 48000;
const TICK_MS = 20;
const REF_WINDOW = 1024;
const REF_SPEECH_DB = -50;
/** Only pauses this long measure the noise floor; shorter ones still carry the gate's hold tail. */
const PAUSE_SETTLE_MS = 300;

export interface HarnessResult {
  candidate: string;
  levelDb: number;
  rnnoise: string;
  voiceEq: string;
  speechMs: number;
  cutMs: number;
  cuts: number;
  cutPct: number;
  pauseNoiseDb: number | null;
  firstCutsAtSec: number[];
  refSpeechDb: number;
}

const rms = (a: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * a[i];
  return Math.sqrt(s / a.length);
};
/** "current" (production), "none", or o<open>h<hold>f: close is open-10 dB, 5 ms fade in and 80 ms out. */
function gateFor(candidate: string): GateSettings | "none" | undefined {
  if (candidate === "current") return undefined;
  if (candidate === "none") return "none";
  const m = /^o(\d+)h(\d+)f$/.exec(candidate);
  if (!m) throw new Error(`unknown gate candidate "${candidate}"`);
  const openDb = -Number(m[1]);
  return { openDb, closeDb: openDb - 10, holdMs: Number(m[2]), attackMs: 5, releaseMs: 80 };
}

const db = (x: number) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

async function runOne(clip: Float32Array, levelDb: number, candidate: string, refSpeechDb: number): Promise<HarnessResult> {
  const srcCtx = new AudioContext({ sampleRate: SR });
  const dspCtx = new AudioContext({ sampleRate: SR });
  const measureCtx = new AudioContext({ sampleRate: SR });

  const gain = Math.pow(10, levelDb / 20);
  const buffer = srcCtx.createBuffer(1, clip.length, SR);
  const scaled = new Float32Array(clip.length);
  for (let i = 0; i < clip.length; i++) scaled[i] = clip[i] * gain;
  buffer.copyToChannel(scaled, 0);
  const source = srcCtx.createBufferSource();
  source.buffer = buffer;
  const rawDest = srcCtx.createMediaStreamDestination();
  source.connect(rawDest);
  const raw = rawDest.stream;

  // Same order and shared context as buildDspChain in VideoConference.tsx. "eq-only" is a
  // control (no noise removal): it measured 0% at every level, which is what shows the
  // cuts the real chain reports are real and not this harness's timing.
  const passthrough = { stream: raw, cleanup: () => {}, status: "disabled" };
  const rn = candidate === "eq-only" ? passthrough : await applyRnnoiseToStream(raw, dspCtx, gateFor(candidate));
  const eq = await applyVoiceEnhancementToStream(rn.stream, dspCtx);

  const tap = (stream: MediaStream) => {
    const analyser = measureCtx.createAnalyser();
    analyser.fftSize = 1024;
    measureCtx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    return () => {
      analyser.getFloatTimeDomainData(buf);
      return rms(buf);
    };
  };
  const rawRms = tap(raw);
  const outRms = tap(eq.stream);

  const acc = createCutAccumulator(TICK_MS);
  let pauseRunMs = 0;
  let pauseEnergy = 0;
  let pauseTicks = 0;
  let cutRunStart: number | null = null;
  const firstCutsAtSec: number[] = [];

  await Promise.all([srcCtx.resume(), dspCtx.resume(), measureCtx.resume()]);
  const startAt = srcCtx.currentTime + 0.1;
  source.start(startAt);

  await new Promise<void>((resolve) => {
    const timer = setInterval(() => {
      const t = srcCtx.currentTime - startAt;
      if (t < 0) return;
      if (t >= clip.length / SR) {
        clearInterval(timer);
        resolve();
        return;
      }
      const end = Math.floor(t * SR);
      const ref = clip.subarray(Math.max(0, end - REF_WINDOW), Math.max(1, end));
      const isSpeech = db(rms(ref)) > refSpeechDb;
      const r = rawRms();
      const o = outRms();
      const w = isSpeech ? classifyDspWindow(r, o, true, -Infinity) : "silence";
      acc.push(w, db(r));

      if (w === "cut" && cutRunStart === null) cutRunStart = t;
      if (w !== "cut" && cutRunStart !== null) {
        if (firstCutsAtSec.length < 40 && t - cutRunStart >= 0.1) firstCutsAtSec.push(Math.round(cutRunStart * 10) / 10);
        cutRunStart = null;
      }

      pauseRunMs = isSpeech ? 0 : pauseRunMs + TICK_MS;
      if (pauseRunMs >= PAUSE_SETTLE_MS) {
        pauseEnergy += o * o;
        pauseTicks += 1;
      }
    }, TICK_MS);
  });

  const s = acc.summary();
  rn.cleanup();
  eq.cleanup();
  await Promise.all([srcCtx.close(), dspCtx.close(), measureCtx.close()]);

  return {
    candidate,
    levelDb,
    rnnoise: rn.status,
    voiceEq: eq.status,
    speechMs: s.speechMs,
    cutMs: s.cutMs,
    cuts: s.cuts,
    cutPct: s.speechMs ? Math.round((s.cutMs / s.speechMs) * 1000) / 10 : 0,
    pauseNoiseDb: pauseTicks ? Math.round(db(Math.sqrt(pauseEnergy / pauseTicks)) * 10) / 10 : null,
    firstCutsAtSec,
    refSpeechDb,
  };
}

async function runDspHarness(opts: { wavUrl: string; levelsDb: number[]; candidates: string[] }) {
  const decodeCtx = new AudioContext({ sampleRate: SR });
  const bytes = await (await fetch(opts.wavUrl)).arrayBuffer();
  const clip = (await decodeCtx.decodeAudioData(bytes)).getChannelData(0).slice();
  await decodeCtx.close();

  // A real recording's background can sit near -50 dB (a laptop mic at 30% gain measured -48),
  // which would make every pause count as speech and every gate closing as a cut.
  const levels: number[] = [];
  for (let i = 0; i + 960 <= clip.length; i += 960) levels.push(db(rms(clip.subarray(i, i + 960))));
  levels.sort((a, b) => a - b);
  const refSpeechDb = Math.max(REF_SPEECH_DB, Math.round(levels[Math.floor(levels.length * 0.2)] + 6));

  const results: HarnessResult[] = [];
  for (const candidate of opts.candidates) {
    // Levels in parallel: each has its own contexts, and running them one by one would
    // triple a run that already lasts as long as the clip.
    results.push(...(await Promise.all(opts.levelsDb.map((l) => runOne(clip, l, candidate, refSpeechDb)))));
  }
  return results;
}

(window as unknown as { __runDspHarness: typeof runDspHarness }).__runDspHarness = runDspHarness;