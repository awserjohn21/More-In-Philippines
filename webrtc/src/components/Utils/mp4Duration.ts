/**
 * Writes the real duration into a MediaRecorder MP4.
 *
 * MediaRecorder emits a *fragmented* MP4: `ftyp` + `moov` are written before a single frame is
 * captured, so every duration field in them is 0 and the real content arrives afterwards as
 * `moof`/`mdat` pairs. Players therefore estimate the length from what they have decoded, which
 * is why the scrub bar reaches the end while seconds are still playing.
 *
 * Every field patched here is fixed-width, so this is pure in-place overwriting — no box grows,
 * nothing shifts, and offsets stay valid. That is the whole reason this is safe to do.
 *
 * Four fields, because different players read different ones:
 *   `mvhd.duration`        — the movie's own length, what most players show
 *   `mvex.mehd.fragment_duration` — the total a fragmented file declares up front
 *   `trak.tkhd.duration`   — per track, in the movie timescale
 *   `trak.mdia.mdhd.duration` — per track, in that track's own timescale
 */

const HEADER_SCAN_BYTES = 1024 * 1024;

interface Box {
  type: string;
  /** Offset of the box's payload (past size + type + any largesize). */
  start: number;
  /** Offset one past the box's end. */
  end: number;
}

/** Reads the boxes directly inside `[from, until)`. Not recursive — callers descend. */
function readBoxes(view: DataView, from: number, until: number): Box[] {
  const out: Box[] = [];
  let pos = from;
  while (pos + 8 <= until) {
    const size = view.getUint32(pos);
    const type = String.fromCharCode(
      view.getUint8(pos + 4), view.getUint8(pos + 5),
      view.getUint8(pos + 6), view.getUint8(pos + 7),
    );
    let start = pos + 8;
    let end: number;
    if (size === 1) {
      // 64-bit largesize. Beyond 2^53 is not representable and not reachable for a recording.
      const large = view.getBigUint64(pos + 8);
      if (large > BigInt(Number.MAX_SAFE_INTEGER)) return out;
      start = pos + 16;
      end = pos + Number(large);
    } else if (size === 0) {
      end = until; // extends to end of file
    } else {
      end = pos + size;
    }
    if (end <= pos || end > until) {
      // Truncated or nonsensical — stop rather than walk off into arbitrary bytes.
      out.push({ type, start, end: until });
      return out;
    }
    out.push({ type, start, end });
    pos = end;
  }
  return out;
}

const find = (boxes: Box[], type: string) => boxes.find((b) => b.type === type);

/**
 * Writes a duration into a version-0/1 full box.
 *
 * `offsets` gives the payload offset of the duration field for each version, since a version-1
 * box widens its timestamps to 64 bits and moves everything after them.
 */
function writeDuration(
  view: DataView,
  box: Box,
  offsets: { v0: number; v1: number },
  value: number,
) {
  const version = view.getUint8(box.start);
  const at = box.start + (version === 1 ? offsets.v1 : offsets.v0);
  if (version === 1) {
    if (at + 8 > box.end) return;
    view.setBigUint64(at, BigInt(Math.round(value)));
  } else {
    if (at + 4 > box.end) return;
    // A 32-bit field saturates rather than wrapping: a wrapped duration is worse than a capped one.
    view.setUint32(at, Math.min(Math.round(value), 0xffffffff));
  }
}

/** Timescale sits just before duration in both mvhd and mdhd. */
function readTimescale(view: DataView, box: Box, offsets: { v0: number; v1: number }): number {
  const version = view.getUint8(box.start);
  const at = box.start + (version === 1 ? offsets.v1 : offsets.v0);
  return at + 4 <= box.end ? view.getUint32(at) : 0;
}

// mvhd: version(1) flags(3) creation modification timescale duration
const MVHD_TIMESCALE = { v0: 12, v1: 20 };
const MVHD_DURATION = { v0: 16, v1: 24 };
// tkhd: version(1) flags(3) creation modification track_id reserved duration
const TKHD_DURATION = { v0: 20, v1: 28 };
// mdhd: same shape as mvhd
const MDHD_TIMESCALE = { v0: 12, v1: 20 };
const MDHD_DURATION = { v0: 16, v1: 24 };
// mehd: version(1) flags(3) fragment_duration
const MEHD_DURATION = { v0: 4, v1: 4 };

/**
 * Returns a blob whose `moov` states `durationMs`, or the original when it is not an MP4 or
 * cannot be parsed with confidence.
 *
 * Only the head is read; the fragments are carried through as a `Blob` slice, so a long
 * recording is never pulled into memory.
 */
export async function patchMp4Duration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!blob.type.includes("mp4") || !Number.isFinite(durationMs) || durationMs <= 0) return blob;

  try {
    const buffer = await blob.slice(0, HEADER_SCAN_BYTES).arrayBuffer();
    const tail = blob.slice(HEADER_SCAN_BYTES);
    const bytes = new Uint8Array(buffer.slice(0));
    const view = new DataView(bytes.buffer);

    const moov = find(readBoxes(view, 0, bytes.length), "moov");
    // `moov` past the head means this is not the front-loaded layout MediaRecorder produces.
    if (!moov || moov.end > bytes.length) return blob;

    const moovChildren = readBoxes(view, moov.start, moov.end);
    const mvhd = find(moovChildren, "mvhd");
    if (!mvhd) return blob;

    const movieTimescale = readTimescale(view, mvhd, MVHD_TIMESCALE);
    if (!movieTimescale) return blob;
    const seconds = durationMs / 1000;

    writeDuration(view, mvhd, MVHD_DURATION, seconds * movieTimescale);

    // The field a fragmented file uses to declare its total length before any fragment lands.
    const mvex = find(moovChildren, "mvex");
    if (mvex) {
      const mehd = find(readBoxes(view, mvex.start, mvex.end), "mehd");
      if (mehd) writeDuration(view, mehd, MEHD_DURATION, seconds * movieTimescale);
    }

    for (const trak of moovChildren.filter((b) => b.type === "trak")) {
      const trakChildren = readBoxes(view, trak.start, trak.end);
      const tkhd = find(trakChildren, "tkhd");
      if (tkhd) writeDuration(view, tkhd, TKHD_DURATION, seconds * movieTimescale);

      const mdia = find(trakChildren, "mdia");
      if (!mdia) continue;
      const mdhd = find(readBoxes(view, mdia.start, mdia.end), "mdhd");
      if (!mdhd) continue;
      // A track carries its own timescale — using the movie's here is the classic way to get
      // audio and video reporting different lengths for the same file.
      const trackTimescale = readTimescale(view, mdhd, MDHD_TIMESCALE);
      if (trackTimescale) writeDuration(view, mdhd, MDHD_DURATION, seconds * trackTimescale);
    }

    return new Blob([bytes, tail], { type: blob.type });
  } catch {
    // A recording is worth more than a duration.
    return blob;
  }
}
