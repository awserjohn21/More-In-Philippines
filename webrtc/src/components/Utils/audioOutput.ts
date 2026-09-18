/** Whether the browser supports routing an <audio>/<video> element to a specific output
 * device. Chrome/Edge only as of writing — Firefox and Safari lack setSinkId. */
export const sinkIdSupported = "setSinkId" in HTMLMediaElement.prototype;

/** Routes a media element to a specific output device when supported. No-ops (falls
 * back to the system default) when unsupported or when no device id is given. */
export const trySetSinkId = async (
  element: HTMLMediaElement,
  deviceId: string,
): Promise<void> => {
  if (!sinkIdSupported || !deviceId) return;
  try {
    await (element as HTMLMediaElement & { setSinkId: (id: string) => Promise<void> }).setSinkId(
      deviceId,
    );
  } catch {
    // Ignore — falls back to system default.
  }
};
