// Checks the 5-second microphone reading logged at the start of a call, which support uses to
// tell a quiet person from noise cancellation that has really stopped sending sound.
import { formatSignalCheck, measurePeak } from "../../components/Utils/dspSignalCheck";

const track = (overrides: Partial<MediaStreamTrack> = {}) =>
  ({ kind: "audio", enabled: true, readyState: "live", ...overrides }) as unknown as MediaStreamTrack;
const streamOf = (...tracks: MediaStreamTrack[]) =>
  ({ getAudioTracks: () => tracks }) as unknown as MediaStream;

const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
let contexts: Array<{ close: jest.Mock }> = [];

/** Every sample the analyser hands back has this amplitude. */
function installAudioContext(sampleValue: number) {
  contexts = [];
  (globalThis as { AudioContext?: unknown }).AudioContext = jest.fn().mockImplementation(() => {
    const ctx = {
      state: "running",
      resume: jest.fn().mockResolvedValue(undefined),
      close: jest.fn().mockResolvedValue(undefined),
      createMediaStreamSource: jest.fn().mockReturnValue({ connect: jest.fn() }),
      createAnalyser: jest.fn().mockReturnValue({
        fftSize: 2048,
        getFloatTimeDomainData: (buf: Float32Array) => buf.fill(sampleValue),
      }),
    };
    contexts.push(ctx);
    return ctx;
  });
}

afterEach(() => {
  (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
});

describe("measurePeak", () => {
  it("reads quiet sound that 8-bit samples round to zero", async () => {
    installAudioContext(0.0005);
    const result = await measurePeak(streamOf(track()), 2, 0);
    expect(result.state).toBe("live");
    expect(result.peak).toBeCloseTo(0.0005, 6);
  });

  it("reports a muted or missing track without opening an audio context", async () => {
    installAudioContext(0.5);
    expect(await measurePeak(streamOf(), 2, 0)).toEqual({ peak: 0, state: "no-track" });
    expect(await measurePeak(streamOf(track({ enabled: false })), 2, 0)).toEqual({
      peak: 0,
      state: "disabled(muted)",
    });
    expect(await measurePeak(streamOf(track({ readyState: "ended" })), 2, 0)).toEqual({
      peak: 0,
      state: "ended",
    });
    expect(contexts).toHaveLength(0);
  });

  it("closes its audio context", async () => {
    installAudioContext(0.1);
    await measurePeak(streamOf(track()), 2, 0);
    expect(contexts).toHaveLength(1);
    expect(contexts[0].close).toHaveBeenCalled();
  });
});

describe("formatSignalCheck", () => {
  it("prints -inf only for exact silence and rounds dB", () => {
    expect(
      formatSignalCheck({ peak: 0.1, state: "live" }, { peak: 0.0005, state: "live" }),
    ).toBe("signal check (5s) — input -20dB [live], output -66dB [live]");
    expect(
      formatSignalCheck({ peak: 0, state: "disabled(muted)" }, { peak: 0, state: "live" }),
    ).toBe("signal check (5s) — input -infdB [disabled(muted)], output -infdB [live]");
  });
});
