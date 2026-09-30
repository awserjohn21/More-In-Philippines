/**
 * Writes the real duration into a MediaRecorder WebM.
 *
 * MediaRecorder produces a live stream, so at the moment it writes the header it does not know
 * how long the recording will be: it emits no `Duration`, and usually an unknown-length
 * `Segment`. Players therefore show 0:00, cannot seek, and some refuse the file outright —
 * which is what "the recording doesn't work" actually means. The media data is fine.
 *
 * Only Firefox still needs this: Chrome and Safari record MP4, which carries its own duration.
 *
 * Header-only surgery. The clusters — the actual audio and video — are copied byte for byte,
 * and every failure path returns the original blob, so a recording can never be lost to a
 * parse this module got wrong.
 */

/** EBML element ids, as they appear on the wire (the id includes its own marker bits). */
const ID_EBML_HEADER = 0x1a45dfa3;
const ID_SEGMENT = 0x18538067;
const ID_INFO = 0x1549a966;
const ID_DURATION = 0x4489;

/** `Duration` as a 64-bit float: id (2) + size (1) + payload (8). */
const DURATION_ELEMENT_BYTES = 11;

/**
 * How much of the front of the file is read to find Info.
 *
 * Only this much is ever pulled into memory: the rest is carried through as a `Blob` slice,
 * which the browser keeps on disk. Reading the whole recording instead cost roughly three
 * times its size in peak memory and — on a 50-minute capture — long enough to outrun the 3s
 * `finalizeRecording` timeout, which would let the room close and deliver the blob to an
 * unmounted page. Info sits in the first few hundred bytes in practice; 64 KiB is slack.
 */
const HEADER_SCAN_BYTES = 64 * 1024;

interface Parsed {
  id: number;
  /** Byte offset of the element's payload. */
  start: number;
  /** Payload length, or null for EBML's "unknown size" form. */
  size: number | null;
  /** Byte offset of the size field, and how many bytes it occupies. */
  sizePos: number;
  sizeLen: number;
}

/** An element id is a varint whose leading-zero count gives its width; the marker bit stays. */
function readId(view: DataView, pos: number): { id: number; len: number } {
  const first = view.getUint8(pos);
  const len = first >= 0x80 ? 1 : first >= 0x40 ? 2 : first >= 0x20 ? 3 : first >= 0x10 ? 4 : 0;
  if (len === 0) throw new Error("not an EBML id");
  let id = 0;
  for (let i = 0; i < len; i += 1) id = id * 256 + view.getUint8(pos + i);
  return { id, len };
}

/** A size varint, with the marker bit stripped. All value bits set means "unknown length". */
function readSize(view: DataView, pos: number): { size: number | null; len: number } {
  const first = view.getUint8(pos);
  let len = 0;
  for (let i = 0; i < 8; i += 1) {
    if (first & (0x80 >> i)) {
      len = i + 1;
      break;
    }
  }
  if (len === 0) throw new Error("not an EBML size");

  const mask = 0xff >> len;
  let value = first & mask;
  let unknown = value === mask;
  for (let i = 1; i < len; i += 1) {
    const byte = view.getUint8(pos + i);
    if (byte !== 0xff) unknown = false;
    value = value * 256 + byte;
  }
  return { size: unknown ? null : value, len };
}

function readElement(view: DataView, pos: number): Parsed {
  const { id, len: idLen } = readId(view, pos);
  const sizePos = pos + idLen;
  const { size, len: sizeLen } = readSize(view, sizePos);
  return { id, start: sizePos + sizeLen, size, sizePos, sizeLen };
}

/**
 * Re-encodes `value` into exactly `len` bytes.
 *
 * EBML permits a non-minimal encoding, which is what lets a size be rewritten in place: the
 * field keeps its original width and nothing downstream shifts. Refuses rather than truncating
 * if the new value no longer fits, and refuses an all-ones result, which would read as
 * "unknown length".
 */
function encodeSize(value: number, len: number): Uint8Array {
  const capacity = 2 ** (7 * len) - 1;
  if (value < 0 || value >= capacity) throw new Error("size no longer fits its field");
  const out = new Uint8Array(len);
  let rest = value;
  for (let i = len - 1; i > 0; i -= 1) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  out[0] = (0x80 >> (len - 1)) | rest;
  return out;
}

/** Walks the direct children of a container, stopping at the first `id`. */
function findChild(view: DataView, from: number, until: number, id: number): Parsed | null {
  let pos = from;
  while (pos < until) {
    const el = readElement(view, pos);
    if (el.id === id) return el;
    // A child of unknown length cannot be stepped over, so the scan ends rather than guessing.
    if (el.size === null) return null;
    pos = el.start + el.size;
  }
  return null;
}

/**
 * Returns a blob whose header states `durationMs`, or the original blob when it is not a WebM,
 * is already correct, or cannot be parsed with confidence.
 *
 * `durationMs` is measured by the caller from start to stop — the file itself is precisely what
 * does not know it.
 */
export async function patchWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  if (!blob.type.includes("webm") || !Number.isFinite(durationMs) || durationMs <= 0) return blob;

  try {
    // Head only. `tail` is a lazy slice — referencing it costs nothing until the Blob is read.
    const buffer = await blob.slice(0, HEADER_SCAN_BYTES).arrayBuffer();
    const tail = blob.slice(HEADER_SCAN_BYTES);
    const view = new DataView(buffer);

    const header = readElement(view, 0);
    if (header.id !== ID_EBML_HEADER || header.size === null) return blob;

    const segment = readElement(view, header.start + header.size);
    if (segment.id !== ID_SEGMENT) return blob;

    // Clamped to what was actually read: a known Segment size describes the whole file, and
    // scanning past the head would read uninitialised bytes.
    const segmentEnd =
      segment.size === null
        ? buffer.byteLength
        : Math.min(segment.start + segment.size, buffer.byteLength);
    const info = findChild(view, segment.start, segmentEnd, ID_INFO);
    // Info beyond the head is not something to guess at — leave the file alone.
    if (!info || info.size === null || info.start + info.size > buffer.byteLength) return blob;

    // Duration is in TimecodeScale units. MediaRecorder writes the default scale, 1,000,000ns
    // — one millisecond per tick — which is what makes this a straight millisecond count.
    const existing = findChild(view, info.start, info.start + info.size, ID_DURATION);

    // Already stated: overwrite the float where it sits, no resizing, nothing moves.
    if (existing && existing.size === 8) {
      const out = new Uint8Array(buffer.slice(0));
      new DataView(out.buffer).setFloat64(existing.start, durationMs);
      return new Blob([out, tail], { type: blob.type });
    }
    if (existing) return blob; // present but an unexpected width — leave it alone

    // Absent, the usual case: splice one in at the end of Info and widen its parents' sizes.
    const newInfoSize = encodeSize(info.size + DURATION_ELEMENT_BYTES, info.sizeLen);
    const newSegmentSize =
      segment.size === null
        ? null
        : encodeSize(segment.size + DURATION_ELEMENT_BYTES, segment.sizeLen);

    const element = new Uint8Array(DURATION_ELEMENT_BYTES);
    const elementView = new DataView(element.buffer);
    elementView.setUint16(0, ID_DURATION);
    element[2] = 0x88; // 8-byte payload
    elementView.setFloat64(3, durationMs);

    const insertAt = info.start + info.size;
    const out = new Uint8Array(buffer.byteLength + DURATION_ELEMENT_BYTES);
    out.set(new Uint8Array(buffer, 0, insertAt), 0);
    out.set(element, insertAt);
    out.set(new Uint8Array(buffer, insertAt), insertAt + DURATION_ELEMENT_BYTES);

    out.set(newInfoSize, info.sizePos);
    if (newSegmentSize) out.set(newSegmentSize, segment.sizePos);

    // Only `out` — the patched head — was ever materialised; the clusters ride along as a slice.
    return new Blob([out, tail], { type: blob.type });
  } catch {
    // A recording is worth more than a duration.
    return blob;
  }
}
