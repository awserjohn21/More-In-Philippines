import {
  classifyDspWindow,
  createCutAccumulator,
  startDspCutMonitor,
  CUT_ATTENUATION_DB,
} from "../../components/Utils/dspCutMonitor";

const fromDb = (db: number) => Math.pow(10, db / 20);

describe("classifyDspWindow", () => {
  it("raw speech + output exactly 0 → cut", () => {
    expect(classifyDspWindow(fromDb(-30), 0, true)).toBe("cut");
  });

  it("raw speech + output attenuated past the cut threshold → cut", () => {
    expect(classifyDspWindow(fromDb(-30), fromDb(-30 - CUT_ATTENUATION_DB - 1), true)).toBe("cut");
  });

  it("raw speech + output a few dB lower (normal noise removal) → speech, not cut", () => {
    expect(classifyDspWindow(fromDb(-30), fromDb(-34), true)).toBe("speech");
  });

  it("raw below speech threshold → not speech, not cut", () => {
    expect(classifyDspWindow(fromDb(-60), 0, true)).toBe("silence");
  });

  it("muted track → skipped", () => {
    expect(classifyDspWindow(fromDb(-30), 0, false)).toBe("skipped");
  });

  it("a caller-supplied speech threshold overrides the default", () => {
    expect(classifyDspWindow(fromDb(-60), 0, true, -Infinity)).toBe("cut");
  });
});

describe("createCutAccumulator", () => {
  it("counts a run of cut windows as one cut with its duration", () => {
    const acc = createCutAccumulator(100);
    ["speech", "cut", "cut", "cut", "speech"].forEach((w) => acc.push(w as never, -30));
    expect(acc.summary()).toMatchObject({ cuts: 1, cutMs: 300, speechMs: 500 });
  });

  it("a cut shorter than 100 ms is not counted", () => {
    const acc = createCutAccumulator(50);
    ["speech", "cut", "speech"].forEach((w) => acc.push(w as never, -30));
    expect(acc.summary()).toMatchObject({ cuts: 0, cutMs: 0 });
  });

  it("a cut still running when the summary is taken is included", () => {
    const acc = createCutAccumulator(100);
    ["speech", "cut", "cut"].forEach((w) => acc.push(w as never, -30));
    expect(acc.summary()).toMatchObject({ cuts: 1, cutMs: 200 });
  });

  it("silence and skipped windows count as neither speech nor cut", () => {
    const acc = createCutAccumulator(100);
    ["silence", "skipped", "silence"].forEach((w) => acc.push(w as never, -70));
    expect(acc.summary()).toMatchObject({ speechMs: 0, cutMs: 0, cuts: 0, rawP50Db: null });
  });

  it("reports raw level percentiles over speech windows only", () => {
    const acc = createCutAccumulator(100);
    [-20, -25, -30, -35, -40, -45, -50, -55, -60, -65].forEach((db) => acc.push("speech", db));
    acc.push("silence", -90);
    const s = acc.summary();
    expect(s.rawP50Db).toBe(-40);
    expect(s.rawP10Db).toBe(-60);
  });

  it("reset starts a fresh window", () => {
    const acc = createCutAccumulator(100);
    ["cut", "cut"].forEach((w) => acc.push(w as never, -30));
    acc.reset();
    expect(acc.summary()).toMatchObject({ cuts: 0, cutMs: 0, speechMs: 0, windowMs: 0 });
  });
});

describe("startDspCutMonitor", () => {
  const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;

  afterEach(() => {
    (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
    jest.useRealTimers();
  });

  it("stop function clears the interval and closes its own context", () => {
    jest.useFakeTimers();
    const close = jest.fn().mockResolvedValue(undefined);
    const analyser = { fftSize: 0, getFloatTimeDomainData: jest.fn() };
    (globalThis as { AudioContext?: unknown }).AudioContext = jest.fn(() => ({
      state: "running",
      resume: jest.fn().mockResolvedValue(undefined),
      close,
      createMediaStreamSource: jest.fn(() => ({ connect: jest.fn(), disconnect: jest.fn() })),
      createAnalyser: jest.fn(() => analyser),
    }));
    const track = { enabled: true, readyState: "live" };
    const stream = { getAudioTracks: () => [track] } as unknown as MediaStream;

    const stop = startDspCutMonitor(stream, stream, { intervalMs: 100 });
    jest.advanceTimersByTime(300);
    const reads = analyser.getFloatTimeDomainData.mock.calls.length;
    expect(reads).toBeGreaterThan(0);

    stop();
    jest.advanceTimersByTime(1000);
    expect(analyser.getFloatTimeDomainData.mock.calls.length).toBe(reads);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("never throws when Web Audio is unavailable, and stop is still callable", () => {
    (globalThis as { AudioContext?: unknown }).AudioContext = undefined;
    const stream = { getAudioTracks: () => [] } as unknown as MediaStream;
    const stop = startDspCutMonitor(stream, stream);
    expect(() => stop()).not.toThrow();
  });
});
