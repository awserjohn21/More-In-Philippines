import {
  dropNativeNoiseSuppression,
  enableNativeNoiseSuppressionFallback,
  readsNativeNoiseSuppression,
} from "../../components/Utils/AudioDspFallback";

/**
 * The readback is the entire point of this module: `applyConstraints` resolving is
 * not proof the constraint took. These tests exist to make sure a resolved-but-
 * ineffective `applyConstraints` call is reported as failure, not success.
 */

const trackWith = (opts: {
  reportedSuppression: boolean;
  applyConstraints?: jest.Mock;
}): MediaStreamTrack => {
  let reported = opts.reportedSuppression;
  const applyConstraints =
    opts.applyConstraints ??
    jest.fn(async (constraints: MediaTrackConstraints) => {
      reported = constraints.noiseSuppression as boolean;
    });
  return {
    getSettings: () => ({ noiseSuppression: reported }),
    applyConstraints,
  } as unknown as MediaStreamTrack;
};

const streamWith = (track: MediaStreamTrack | undefined): MediaStream =>
  ({ getAudioTracks: () => (track ? [track] : []) }) as unknown as MediaStream;

describe("readsNativeNoiseSuppression", () => {
  it("reflects what the track reports, not an assumption", () => {
    expect(readsNativeNoiseSuppression(streamWith(trackWith({ reportedSuppression: true })))).toBe(true);
    expect(readsNativeNoiseSuppression(streamWith(trackWith({ reportedSuppression: false })))).toBe(false);
  });

  it("is false when the stream carries no audio track", () => {
    expect(readsNativeNoiseSuppression(streamWith(undefined))).toBe(false);
  });
});

describe("dropNativeNoiseSuppression", () => {
  it("reports success when the readback confirms the drop", async () => {
    const track = trackWith({ reportedSuppression: true });
    const stream = streamWith(track);
    await expect(dropNativeNoiseSuppression(stream)).resolves.toBe(true);
  });

  it("reports failure when applyConstraints resolves but the readback still shows it on", async () => {
    // The exact case the design doc calls out: a resolved promise is not proof.
    const applyConstraints = jest.fn().mockResolvedValue(undefined);
    const track = trackWith({ reportedSuppression: true, applyConstraints });
    const stream = streamWith(track);
    await expect(dropNativeNoiseSuppression(stream)).resolves.toBe(false);
  });
});

describe("enableNativeNoiseSuppressionFallback", () => {
  it("confirms success only via the readback, not the resolved promise", async () => {
    const track = trackWith({ reportedSuppression: false });
    const stream = streamWith(track);
    await expect(enableNativeNoiseSuppressionFallback(stream)).resolves.toBe(true);
  });

  it("reports failure when applyConstraints resolves but the setting never took", async () => {
    const applyConstraints = jest.fn().mockResolvedValue(undefined);
    const track = trackWith({ reportedSuppression: false, applyConstraints });
    const stream = streamWith(track);
    await expect(enableNativeNoiseSuppressionFallback(stream)).resolves.toBe(false);
  });

  it("still reads back even when applyConstraints itself rejects", async () => {
    // Some browsers reject yet still apply the constraint — readback is authoritative.
    const applyConstraints = jest.fn().mockRejectedValue(new Error("not supported"));
    const track = trackWith({ reportedSuppression: true, applyConstraints });
    const stream = streamWith(track);
    await expect(enableNativeNoiseSuppressionFallback(stream)).resolves.toBe(true);
  });

  it("is false with no audio track to act on", async () => {
    await expect(enableNativeNoiseSuppressionFallback(streamWith(undefined))).resolves.toBe(false);
  });
});
