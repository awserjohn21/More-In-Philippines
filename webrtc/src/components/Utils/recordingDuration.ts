import { patchWebmDuration } from "./webmDuration";
import { patchMp4Duration } from "./mp4Duration";

/**
 * Writes the real length into a finished recording, whichever container it is.
 *
 * Both formats need this for the same reason and neither can avoid it: MediaRecorder writes the
 * header before the recording has a length. WebM omits `Duration` entirely; MP4 writes a `moov`
 * full of zeros ahead of its fragments. Either way the player has to guess, which is a scrub bar
 * that finishes early and a file some players refuse to seek.
 *
 * Both patchers read only the head, carry the media through as a `Blob` slice, and return the
 * original on anything they cannot parse.
 */
export async function patchRecordingDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (blob.type.includes("mp4")) return patchMp4Duration(blob, durationMs);
  if (blob.type.includes("webm")) return patchWebmDuration(blob, durationMs);
  return blob;
}
