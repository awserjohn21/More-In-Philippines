/**
 * Single source of truth for the camera constraint used at acquisition.
 *
 * Why this exists: the same reason `buildAudioConstraint` does. The resolution rule lived at one
 * `getUserMedia` call site (the session's own acquisition) and was simply absent from the other
 * three — the join preview, the device-settings preview, and the permission probe. Those opened
 * the camera at whatever the browser felt like, which on a phone can be several times the size the
 * call will actually use, and meant the preview and the call could run the camera at two different
 * formats seconds apart.
 *
 * The rule, in one place:
 *
 *   Ask for 640x360 at 24fps, up front, every time the camera is opened.
 *
 * Those figures are the mesh's budget, not an arbitrary default. Each participant encodes one
 * outbound stream per peer, so in a five-person room a single device runs four encoders at once;
 * 640x360 is a size that survives that. The matching half of the budget is the bitrate ceiling in
 * `videoEncodingProfile.ts` — change one and the other stops making sense.
 *
 * Requested at acquisition rather than adjusted later because Chrome will otherwise throttle
 * resolution mid-call on its own, unevenly and only once the encoder has already fallen behind
 * (observed dropping 480p to 240p in production). Starting at a sustainable size avoids the
 * question.
 *
 * # `ideal`, not `max`
 *
 * `ideal` is a preference: a camera with no matching mode returns its closest available format and
 * the call still succeeds. `max` would be a hard cap, but it makes `getUserMedia` reject with
 * `OverconstrainedError` on a device whose modes don't fit — a black call instead of a slightly
 * large one. Since the capture format is now recorded in diagnostics, a device that ignores this
 * is visible in an export rather than silent, which is the right order: measure first, tighten only
 * if something real turns up.
 */

/** Width the mesh is budgeted for. Paired with `CAPTURE_HEIGHT` — see the note above. */
export const CAPTURE_WIDTH = 640;
/** Height the mesh is budgeted for. */
export const CAPTURE_HEIGHT = 360;
/**
 * Frame rate requested at capture. Deliberately a request and not a ceiling on the encoder: the
 * encoder side sets no `maxFramerate` at all, because a cap forbids the peak without preventing
 * the drop. See `videoEncodingProfile.ts`.
 */
export const CAPTURE_FRAME_RATE = 24;

export interface VideoConstraintOptions {
  /** Preferred camera device id; omitted from the constraint when absent. */
  cameraDeviceId?: string | null;
}

/** Builds the camera constraint for `getUserMedia`. */
export const buildVideoConstraint = ({
  cameraDeviceId,
}: VideoConstraintOptions = {}): MediaTrackConstraints => ({
  ...(cameraDeviceId ? { deviceId: { ideal: cameraDeviceId } } : {}),
  width: { ideal: CAPTURE_WIDTH },
  height: { ideal: CAPTURE_HEIGHT },
  frameRate: { ideal: CAPTURE_FRAME_RATE },
});

/**
 * Reads back what the camera actually provided, for the diagnostics export.
 *
 * Necessary because the constraint above is a request, not a guarantee, and nothing else in the
 * app can answer "what is this phone really capturing?" — `videoStats.ts` reports `outRes`/`inRes`
 * from the RTP sender, which is *after* `scaleResolutionDownBy` and so describes the encoder
 * rather than the camera.
 *
 * Returns null when there is no video track (audio-only mode, or a camera that failed to open).
 */
export const describeCaptureSettings = (
  stream: MediaStream,
): { width?: number; height?: number; frameRate?: number; deviceId?: string } | null => {
  const track = stream.getVideoTracks()[0];
  if (!track) return null;
  try {
    const { width, height, frameRate, deviceId } = track.getSettings();
    return { width, height, frameRate, deviceId };
  } catch {
    // getSettings is implemented everywhere we support, but it is a diagnostic — never let it
    // be the reason a call fails to start.
    return null;
  }
};
