/**
 * Picking another camera or microphone in the call's Settings must open exactly that device, keep
 * a camera that was off switched off, and leave the old device in place when the new one won't open.
 */
import { changedDevices, openCamera, openMicrophone } from "../../components/Video/switchDevices";

const getUserMedia = jest.fn();

beforeAll(() => {
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
});
beforeEach(() => getUserMedia.mockReset());

const fakeTrack = () => ({ enabled: true, stop: jest.fn() });
const streamOf = (kind: "video" | "audio", track = fakeTrack()) => ({
  getVideoTracks: () => (kind === "video" ? [track] : []),
  getAudioTracks: () => (kind === "audio" ? [track] : []),
  getTracks: () => [track],
});

describe("openCamera", () => {
  it("asks for exactly the picked camera, at the call's capture size", async () => {
    getUserMedia.mockResolvedValue(streamOf("video"));
    await openCamera("cam-2", false);

    const [constraints] = getUserMedia.mock.calls[0];
    expect(constraints.audio).toBe(false);
    expect(constraints.video.deviceId).toEqual({ exact: "cam-2" });
    expect(constraints.video.width).toEqual({ ideal: 640 });
  });

  it("keeps a camera that was off, off", async () => {
    getUserMedia.mockResolvedValue(streamOf("video"));
    expect((await openCamera("cam-2", true))?.enabled).toBe(false);

    getUserMedia.mockResolvedValue(streamOf("video"));
    expect((await openCamera("cam-2", false))?.enabled).toBe(true);
  });

  it("gives nothing back when the camera won't open, so the old one stays", async () => {
    getUserMedia.mockRejectedValue(Object.assign(new Error("busy"), { name: "NotReadableError" }));
    expect(await openCamera("cam-2", false)).toBeNull();
  });
});

describe("openMicrophone", () => {
  it("asks for exactly the picked microphone, with echo cancellation on", async () => {
    getUserMedia.mockResolvedValue(streamOf("audio"));
    await openMicrophone("mic-2", false);

    const [constraints] = getUserMedia.mock.calls[0];
    expect(constraints.video).toBe(false);
    expect(constraints.audio.deviceId).toEqual({ exact: "mic-2" });
    expect(constraints.audio.echoCancellation).toBe(true);
    // Noise cancellation off means nothing else suppresses noise, so the browser's own must be on.
    expect(constraints.audio.noiseSuppression).toBe(true);
  });

  it("gives nothing back when the microphone won't open", async () => {
    getUserMedia.mockRejectedValue(new Error("gone"));
    expect(await openMicrophone("mic-2", true)).toBeNull();
  });
});

describe("changedDevices", () => {
  it("reports only what the person actually changed", () => {
    expect(changedDevices({ cameraId: "cam-1", micId: "mic-1" }, { cameraId: "cam-1", micId: "mic-1" }))
      .toEqual({ camera: false, mic: false });
    expect(changedDevices({ cameraId: "cam-1", micId: "mic-1" }, { cameraId: "cam-1", micId: "mic-2" }))
      .toEqual({ camera: false, mic: true });
    expect(changedDevices({ cameraId: "cam-1", micId: "mic-1" }, { cameraId: "cam-2", micId: "mic-1" }))
      .toEqual({ camera: true, mic: false });
  });

  it("never switches to an empty pick", () => {
    expect(changedDevices({ cameraId: "cam-1", micId: "mic-1" }, { cameraId: "", micId: "" }))
      .toEqual({ camera: false, mic: false });
  });
});
