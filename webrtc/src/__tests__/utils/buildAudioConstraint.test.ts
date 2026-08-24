import { buildAudioConstraint, isRnnoiseLikelyAvailable } from "../../components/Utils/buildAudioConstraint";

/**
 * These assertions encode the measured Chrome behavior that drove the design: the
 * `noiseSuppression` constraint is only honoured at `getUserMedia` time, so the
 * RNNoise-vs-native decision has to be made *before* acquisition. Getting this
 * backwards is what produced either double processing (both on) or completely
 * unprotected audio (neither on).
 */

const originalAudioWorkletNode = (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode;
const originalAudioContext = (globalThis as { AudioContext?: unknown }).AudioContext;

beforeEach(() => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = function () {};
  (globalThis as { AudioContext?: unknown }).AudioContext = function () {};
});

afterAll(() => {
  (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = originalAudioWorkletNode;
  (globalThis as { AudioContext?: unknown }).AudioContext = originalAudioContext;
});

describe("isRnnoiseLikelyAvailable", () => {
  it("is false when AudioWorklet is missing, so we never bet on RNNoise there", () => {
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = undefined;
    expect(isRnnoiseLikelyAvailable()).toBe(false);
  });

  it("is true when the environment exposes the APIs RNNoise needs", () => {
    expect(isRnnoiseLikelyAvailable()).toBe(true);
  });
});

describe("buildAudioConstraint", () => {
  it("requests native suppression OFF when RNNoise is wanted and viable — the two must not stack", () => {
    expect(buildAudioConstraint({ noiseCancellation: true }).noiseSuppression).toBe(false);
  });

  it("requests native suppression ON when the user disabled RNNoise", () => {
    expect(buildAudioConstraint({ noiseCancellation: false }).noiseSuppression).toBe(true);
  });

  it("requests native suppression ON when RNNoise can't run here, so audio is never left unprotected", () => {
    (globalThis as { AudioWorkletNode?: unknown }).AudioWorkletNode = undefined;
    expect(buildAudioConstraint({ noiseCancellation: true }).noiseSuppression).toBe(true);
  });

  it("honours forceNativeSuppression — the re-acquisition path must not re-bet on RNNoise", () => {
    expect(
      buildAudioConstraint({ noiseCancellation: true, forceNativeSuppression: true }).noiseSuppression,
    ).toBe(true);
  });

  it("always requests echo cancellation and AGC — RNNoise replaces neither", () => {
    const constraint = buildAudioConstraint({ noiseCancellation: true });
    expect(constraint.echoCancellation).toBe(true);
    expect(constraint.autoGainControl).toBe(true);
  });

  it("includes the device id only when one is given", () => {
    expect(buildAudioConstraint({ micDeviceId: "mic-1" }).deviceId).toEqual({ ideal: "mic-1" });
    expect(buildAudioConstraint({}).deviceId).toBeUndefined();
  });
});
