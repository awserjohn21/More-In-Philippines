// Opens the camera or microphone picked in the call's Settings, so switching to a headset or
// another webcam mid-call takes effect. When the new device won't open (unplugged, or in use by
// another app) these give nothing back and the call keeps the device it already has.
import { buildVideoConstraint } from "../Utils/buildVideoConstraint";
import { buildAudioConstraint } from "../Utils/buildAudioConstraint";

export interface DeviceIds {
  cameraId?: string;
  micId?: string;
}

/** Which devices a Settings pick changes. An empty pick never switches anything. */
export function changedDevices(current: DeviceIds, picked: { cameraId: string; micId: string }) {
  return {
    camera: picked.cameraId !== "" && picked.cameraId !== (current.cameraId ?? ""),
    mic: picked.micId !== "" && picked.micId !== (current.micId ?? ""),
  };
}

/**
 * The picked camera's track, carrying over whether the camera was switched off. `exact`, not the
 * `ideal` the call starts with: a deliberate pick must open that camera or fail, never quietly
 * reopen the old one.
 */
export async function openCamera(deviceId: string, cameraOff: boolean): Promise<MediaStreamTrack | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { ...buildVideoConstraint(), deviceId: { exact: deviceId } },
      audio: false,
    });
    const track = stream.getVideoTracks()[0] ?? null;
    if (track) track.enabled = !cameraOff;
    return track;
  } catch (err: unknown) {
    console.warn("[devices] could not open the picked camera", err);
    return null;
  }
}

/** The picked microphone, opened the way the call opens its first one for these noise settings. */
export async function openMicrophone(deviceId: string, noiseCancellation: boolean): Promise<MediaStream | null> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { ...buildAudioConstraint({ micDeviceId: deviceId, noiseCancellation }), deviceId: { exact: deviceId } },
    });
    if (stream.getAudioTracks().length === 0) {
      stream.getTracks().forEach((t) => t.stop());
      return null;
    }
    return stream;
  } catch (err: unknown) {
    console.warn("[devices] could not open the picked microphone", err);
    return null;
  }
}
