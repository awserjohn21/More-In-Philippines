import { applyVoiceEnhancementToStream } from "../../components/Utils/VoiceEnhancement";

/**
 * There is no fallback for this stage — the browser has no native EQ/compressor to
 * fall back to. The contract is narrower: never disable silently. These tests check
 * that every exit path reports a status and, on failure, a reason.
 */

const fakeTrack = () => ({ kind: "audio" }) as unknown as MediaStreamTrack;
const streamWithAudio = () =>
  ({ getAudioTracks: () => [fakeTrack()], getVideoTracks: () => [] }) as unknown as MediaStream;
const streamWithoutAudio = () =>
  ({ getAudioTracks: () => [], getVideoTracks: () => [] }) as unknown as MediaStream;

const filterStub = () => ({
  type: "",
  frequency: { value: 0 },
  Q: { value: 0 },
  gain: { value: 0 },
  connect: jest.fn(),
  disconnect: jest.fn(),
});

const fakeAudioContext = (overrides: Partial<AudioContext> = {}): AudioContext =>
  ({
    resume: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    createMediaStreamSource: jest.fn().mockReturnValue({ connect: jest.fn(), disconnect: jest.fn() }),
    createMediaStreamDestination: jest.fn().mockReturnValue({
      stream: { getTracks: () => [], getAudioTracks: () => [] },
    }),
    createBiquadFilter: jest.fn().mockImplementation(filterStub),
    createDynamicsCompressor: jest.fn().mockReturnValue({
      threshold: { value: 0 }, knee: { value: 0 }, ratio: { value: 0 },
      attack: { value: 0 }, release: { value: 0 },
      connect: jest.fn(), disconnect: jest.fn(),
    }),
    createGain: jest.fn().mockReturnValue({ gain: { value: 0 }, connect: jest.fn(), disconnect: jest.fn() }),
    state: "running",
    ...overrides,
  }) as unknown as AudioContext;

const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;
const originalMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;

class FakeMediaStream {
  private tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
}

beforeEach(() => {
  (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
  // Constructible, but resume() throws — the shape of a context that exists but fails
  // during setup, distinct from AudioContext being entirely undefined (unsupported).
  (globalThis as { AudioContext?: unknown }).AudioContext = function (this: {
    resume: () => Promise<void>;
    close: () => Promise<void>;
  }) {
    this.resume = () => Promise.reject(new Error("resume failed"));
    this.close = () => Promise.resolve();
  } as unknown;
});

afterAll(() => {
  (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
  (globalThis as { MediaStream?: unknown }).MediaStream = originalMediaStream;
});

describe("applyVoiceEnhancementToStream", () => {
  it("reports unsupported when the Web Audio API is unavailable", async () => {
    (globalThis as { AudioContext?: unknown }).AudioContext = undefined;
    const input = streamWithAudio();
    const result = await applyVoiceEnhancementToStream(input);
    expect(result.status).toBe("unsupported");
    expect(result.stream).toBe(input);
  });

  it("reports unsupported when the stream has no audio track", async () => {
    const result = await applyVoiceEnhancementToStream(streamWithoutAudio());
    expect(result.status).toBe("unsupported");
  });

  it("reports failed, with a reason, when context construction throws", async () => {
    const result = await applyVoiceEnhancementToStream(streamWithAudio(), undefined);
    // No injected context and the global constructor above is a no-op object —
    // calling resume() on it throws, which is exactly a "setup threw" case.
    expect(result.status).toBe("failed");
    expect(result.reason).toBeTruthy();
  });

  it("reports active on a healthy setup with an injected context", async () => {
    const result = await applyVoiceEnhancementToStream(streamWithAudio(), fakeAudioContext());
    expect(result.status).toBe("active");
    expect(typeof result.cleanup).toBe("function");
  });

  it("does not close a caller-supplied context on cleanup", async () => {
    const ctx = fakeAudioContext();
    const result = await applyVoiceEnhancementToStream(streamWithAudio(), ctx);
    result.cleanup();
    expect(ctx.close).not.toHaveBeenCalled();
  });
});
