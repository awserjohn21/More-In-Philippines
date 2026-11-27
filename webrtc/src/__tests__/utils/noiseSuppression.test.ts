/**
 * @sapphi-red/web-noise-suppressor's worklet-node module references `AudioWorkletNode`
 * at module load time, which throws under jsdom before this file ever gets to assert
 * anything. Mocked narrowly here — not a general Web Audio polyfill — so each test can
 * still control what "loading" and "registering" do.
 */
jest.mock("@sapphi-red/web-noise-suppressor", () => ({
  loadRnnoise: jest.fn(),
  RnnoiseWorkletNode: jest.fn(),
}));

import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import { applyRnnoiseToStream, __resetRnnoiseWasmCache } from "../../components/Utils/NoiseSuppression";

const mockedLoadRnnoise = loadRnnoise as jest.Mock;
const mockedRnnoiseNode = RnnoiseWorkletNode as jest.Mock;
const mockedGateNode = jest.fn();

const fakeTrack = () => ({ kind: "audio" }) as unknown as MediaStreamTrack;
const streamWithAudio = () =>
  ({ getAudioTracks: () => [fakeTrack()], getVideoTracks: () => [] }) as unknown as MediaStream;
const streamWithoutAudio = () =>
  ({ getAudioTracks: () => [], getVideoTracks: () => [] }) as unknown as MediaStream;

const nodeStub = () => ({ connect: jest.fn(), disconnect: jest.fn(), destroy: jest.fn() });

const fakeAudioContext = (overrides: Partial<AudioContext> = {}): AudioContext =>
  ({
    resume: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    audioWorklet: { addModule: jest.fn().mockResolvedValue(undefined) },
    createMediaStreamSource: jest.fn().mockReturnValue(nodeStub()),
    createMediaStreamDestination: jest.fn().mockReturnValue({
      stream: { getTracks: () => [], getAudioTracks: () => [] },
    }),
    state: "running",
    ...overrides,
  }) as unknown as AudioContext;

const originalAudioWorkletNode = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
const originalMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;

// jsdom has no MediaStream constructor; the module only uses it to bundle tracks,
// so a bare stand-in is enough for these tests.
class FakeMediaStream {
  private tracks: MediaStreamTrack[];
  constructor(tracks: MediaStreamTrack[] = []) { this.tracks = tracks; }
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks; }
}

beforeEach(() => {
  (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
  __resetRnnoiseWasmCache();
  jest.clearAllMocks();
  mockedLoadRnnoise.mockResolvedValue(new ArrayBuffer(0));
  mockedRnnoiseNode.mockImplementation(() => nodeStub());
  mockedGateNode.mockImplementation(() => nodeStub());
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = mockedGateNode;
});

afterAll(() => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = originalAudioWorkletNode;
  (globalThis as { MediaStream?: unknown }).MediaStream = originalMediaStream;
});

describe("applyRnnoiseToStream", () => {
  it("reports unsupported, not active, when AudioWorkletNode is unavailable", async () => {
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = undefined;
    const input = streamWithAudio();
    const result = await applyRnnoiseToStream(input);
    expect(result.status).toBe("unsupported");
    expect(result.stream).toBe(input); // untouched passthrough, not a rebuilt stream
  });

  it("reports unsupported when the stream has no audio track", async () => {
    const result = await applyRnnoiseToStream(streamWithoutAudio());
    expect(result.status).toBe("unsupported");
  });

  it("reports failed when the worklet fails to register", async () => {
    const ctx = fakeAudioContext({
      audioWorklet: { addModule: jest.fn().mockRejectedValue(new Error("404")) } as unknown as AudioWorklet,
    });
    const result = await applyRnnoiseToStream(streamWithAudio(), ctx);
    expect(result.status).toBe("failed");
    expect(result.reason).toContain("404");
  });

  it("reports failed when the wasm load rejects, and does not retry on the next call", async () => {
    mockedLoadRnnoise.mockRejectedValue(new Error("wasm fetch rejected"));
    const first = await applyRnnoiseToStream(streamWithAudio(), fakeAudioContext());
    expect(first.status).toBe("failed");
    expect(mockedLoadRnnoise).toHaveBeenCalledTimes(1);

    // Tri-state cache: a second call must not retry a load that already failed.
    const second = await applyRnnoiseToStream(streamWithAudio(), fakeAudioContext());
    expect(second.status).toBe("failed");
    expect(mockedLoadRnnoise).toHaveBeenCalledTimes(1);
  });

  it("reports active on a healthy setup", async () => {
    const result = await applyRnnoiseToStream(streamWithAudio(), fakeAudioContext());
    expect(result.status).toBe("active");
    expect(typeof result.cleanup).toBe("function");
  });

  it("does not close a caller-supplied context on cleanup or failure", async () => {
    const ctx = fakeAudioContext();
    const result = await applyRnnoiseToStream(streamWithAudio(), ctx);
    result.cleanup();
    expect(ctx.close).not.toHaveBeenCalled();
  });

  it("disconnects nodes already built when a later node fails to construct, on a shared context", async () => {
    // source and gate are built before rnnoiseNode; a throw constructing rnnoiseNode must
    // not leave them orphaned on a shared context — that pins the MediaStreamAudioSourceNode's
    // underlying track for the rest of the call, and stacks with every mic re-acquisition.
    const sourceStub = nodeStub();
    const gateStub = nodeStub();
    const ctx = fakeAudioContext({
      createMediaStreamSource: jest.fn().mockReturnValue(sourceStub),
    } as unknown as Partial<AudioContext>);
    mockedGateNode.mockImplementation(() => gateStub);
    mockedRnnoiseNode.mockImplementation(() => {
      throw new Error("rnnoise node construction failed");
    });

    const result = await applyRnnoiseToStream(streamWithAudio(), ctx);

    expect(result.status).toBe("failed");
    expect(sourceStub.disconnect).toHaveBeenCalled();
    expect(gateStub.disconnect).toHaveBeenCalled();
    // A shared context must still outlive this failed attempt.
    expect(ctx.close).not.toHaveBeenCalled();
  });
  it("uses the fading gate with the production settings when no gate argument is given", async () => {
    await applyRnnoiseToStream(streamWithAudio(), fakeAudioContext());
    expect(mockedGateNode).toHaveBeenCalledWith(
      expect.anything(),
      "mil-noise-gate",
      expect.objectContaining({ processorOptions: { openDb: -60, closeDb: -70, holdMs: 300, attackMs: 5, releaseMs: 80 } }),
    );
  });

  it('gate "none" connects rnnoise straight to the output', async () => {
    const rnnoiseStub = nodeStub();
    mockedRnnoiseNode.mockImplementation(() => rnnoiseStub);
    const dest = { stream: { getTracks: () => [], getAudioTracks: () => [] } };
    const ctx = fakeAudioContext({ createMediaStreamDestination: jest.fn().mockReturnValue(dest) } as unknown as Partial<AudioContext>);

    const result = await applyRnnoiseToStream(streamWithAudio(), ctx, "none");

    expect(result.status).toBe("active");
    expect(mockedGateNode).not.toHaveBeenCalled();
    expect(rnnoiseStub.connect).toHaveBeenCalledWith(dest);
  });

  it("a gate argument builds the mil-noise-gate worklet with those settings", async () => {
    const gate = { openDb: -50, closeDb: -60, holdMs: 300, attackMs: 5, releaseMs: 80 };

    const result = await applyRnnoiseToStream(streamWithAudio(), fakeAudioContext(), gate);

    expect(result.status).toBe("active");
    expect(mockedGateNode).toHaveBeenCalledWith(
      expect.anything(),
      "mil-noise-gate",
      expect.objectContaining({ processorOptions: gate }),
    );
  });
});
