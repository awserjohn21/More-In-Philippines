import { useCallTypes } from "../States/GlobalTypes";

/**
 * Stop all local camera/mic tracks and clear the store ref.
 * Call from End Call handler or on unmount so the browser stops the camera/mic indicators.
 */
export function stopAllLocalMediaTracks(): void {
  const ref = useCallTypes.getState().localStreamRef;
  const stream = ref.current;
  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    ref.current = null;
  }
}
