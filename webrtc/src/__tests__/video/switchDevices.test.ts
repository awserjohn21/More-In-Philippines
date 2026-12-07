/**
 * Picking another camera or microphone in the call's Settings must open exactly that device, keep
 * a camera that was off switched off, and leave the old device in place when the new one won't open.
 */
import { changedDevices, followsSystemDefault, openCamera, openMicrophone, realMicId } from "../../components/Video/switchDevices";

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
const device = (deviceId: string, groupId: string, kind: MediaDeviceKind = "audioinput") =>
  ({ deviceId, groupId, kind, label: "" }) as MediaDeviceInfo;

describe("followsSystemDefault", () => {
  it("is true for the browser's moving default entries, false for a real device", () => {
    expect(followsSystemDefault("default")).toBe(true);
    expect(followsSystemDefault("communications")).toBe(true);
    expect(followsSystemDefault(undefined)).toBe(true);
    expect(followsSystemDefault("mic-2")).toBe(false);
  });
});

describe("realMicId", () => {
  it("finds the microphone behind the browser's default entry", () => {
    const devices = [device("default", "g2"), device("mic-1", "g1"), device("mic-2", "g2")];
    expect(realMicId(devices)).toBe("mic-2");
  });

  it("never picks the microphone that was just unplugged, even while it is still listed", () => {
    const devices = [device("default", "g1"), device("mic-1", "g1"), device("mic-2", "g2")];
    expect(realMicId(devices, "mic-1")).toBe("mic-2");
  });

  it("gives nothing back when no other microphone is left", () => {
    const devices = [device("default", "g1"), device("mic-1", "g1"), device("spk", "g1", "audiooutput")];
    expect(realMicId(devices, "mic-1")).toBeNull();
  });
});
