import { useCallTypes } from "../States/GlobalTypes";

/**
 * Stops all tracks (camera and microphone) in the local media stream.
 * Also clears the localStreamRef in the global state to ensure browser indicators are turned off.
 */
export function stopAllLocalMediaTracks(): void {
  const ref = useCallTypes.getState().localStreamRef;
  const stream = ref.current;
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    ref.current = null;
  }
}
