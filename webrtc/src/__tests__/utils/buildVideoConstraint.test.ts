import {
  buildVideoConstraint,
  describeCaptureSettings,
  CAPTURE_WIDTH,
  CAPTURE_HEIGHT,
  CAPTURE_FRAME_RATE,
  SCREEN_CAPTURE_WIDTH,
  SCREEN_CAPTURE_HEIGHT,
  SCREEN_CAPTURE_FRAME_RATE,
  buildScreenShareConstraint,
} from "../../components/Utils/buildVideoConstraint";

/**
 * The resolution rule used to live at exactly one of the four places the camera is opened, and
 * was simply missing from the join preview, the settings preview, and the permission probe — so
 * a phone could run its camera at one format in the preview and another in the call. These
 * assertions exist so that regressing to a bare `true` or a deviceId-only constraint fails here
 * rather than on someone's handset.
 */
describe("buildVideoConstraint", () => {
  it("always requests the mesh's budgeted size and frame rate", () => {
    const c = buildVideoConstraint();
    expect(c.width).toEqual({ ideal: CAPTURE_WIDTH });
    expect(c.height).toEqual({ ideal: CAPTURE_HEIGHT });
    expect(c.frameRate).toEqual({ ideal: CAPTURE_FRAME_RATE });
  });

  it("still carries the resolution when a specific camera is chosen", () => {
    // The regression this guards: `cameraId ? {deviceId} : true` drops the resolution entirely
    // the moment a device is picked, which is the common case on a phone with two cameras.
    const c = buildVideoConstraint({ cameraDeviceId: "cam-1" });
    expect(c.deviceId).toEqual({ ideal: "cam-1" });
    expect(c.width).toEqual({ ideal: CAPTURE_WIDTH });
  });

  it("omits deviceId when none is supplied, rather than sending undefined", () => {
    expect(buildVideoConstraint()).not.toHaveProperty("deviceId");
    expect(buildVideoConstraint({ cameraDeviceId: null })).not.toHaveProperty("deviceId");
  });

  it("produces the same constraint with and without options, apart from deviceId", () => {
    // Preview and call must agree, or the camera is reconfigured between them.
    const withDevice = buildVideoConstraint({ cameraDeviceId: "cam-1" });
    delete (withDevice as { deviceId?: unknown }).deviceId;
    expect(withDevice).toEqual(buildVideoConstraint());
  });

  it("asks rather than demands, so an unusual camera cannot fail the call", () => {
    // `max` would reject with OverconstrainedError on a device with no matching mode. Every
    // dimension must stay expressed as `ideal`.
    const c = buildVideoConstraint({ cameraDeviceId: "cam-1" });
    for (const key of ["width", "height", "frameRate", "deviceId"] as const) {
      expect(Object.keys(c[key] as object)).toEqual(["ideal"]);
    }
  });
});

/**
 * Screen share was captured with the camera's 640x360 budget, which shrinks a 1080p screen until
 * document text cannot be read. These lock the screen share to its own, larger budget.
 */
describe("buildScreenShareConstraint", () => {
  it("captures up to 1920x1080 so shared text stays legible", () => {
    const c = buildScreenShareConstraint();
    expect(c.width).toEqual({ ideal: 1920, max: 1920 });
    expect(c.height).toEqual({ ideal: 1080, max: 1080 });
    expect(SCREEN_CAPTURE_WIDTH).toBe(1920);
    expect(SCREEN_CAPTURE_HEIGHT).toBe(1080);
  });

  it("caps frame rate at 15, lower than the camera, to keep 1080p from stuttering", () => {
    const c = buildScreenShareConstraint();
    expect(c.frameRate).toEqual({ ideal: 15, max: 15 });
    expect(SCREEN_CAPTURE_FRAME_RATE).toBeLessThan(CAPTURE_FRAME_RATE);
  });

  it("is a larger capture than the camera budget", () => {
    expect(SCREEN_CAPTURE_WIDTH).toBeGreaterThan(CAPTURE_WIDTH);
    expect(SCREEN_CAPTURE_HEIGHT).toBeGreaterThan(CAPTURE_HEIGHT);
  });

  it("carries no deviceId, since a display capture has no device", () => {
    expect(buildScreenShareConstraint()).not.toHaveProperty("deviceId");
  });
});

describe("describeCaptureSettings", () => {
  const streamWith = (tracks: MediaStreamTrack[]) =>
    ({ getVideoTracks: () => tracks }) as unknown as MediaStream;

  const track = (settings: MediaTrackSettings) =>
    ({ getSettings: () => settings }) as unknown as MediaStreamTrack;

  it("reports what the camera actually returned, which may differ from the request", () => {
    // The whole point of the sample: `ideal` means a device can hand back something larger and
    // the call still succeeds. That has to be visible in an export.
    const s = describeCaptureSettings(
      streamWith([track({ width: 1280, height: 720, frameRate: 30, deviceId: "cam-1" })]),
    );
    expect(s).toEqual({ width: 1280, height: 720, frameRate: 30, deviceId: "cam-1" });
  });

  it("returns null with no video track, so audio-only mode records nothing", () => {
    expect(describeCaptureSettings(streamWith([]))).toBeNull();
  });

  it("returns null rather than throwing if getSettings fails", () => {
    // It is a diagnostic. It must never be the reason a call doesn't start.
    const hostile = {
      getSettings: () => {
        throw new Error("not implemented");
      },
    } as unknown as MediaStreamTrack;
    expect(describeCaptureSettings(streamWith([hostile]))).toBeNull();
  });
});
