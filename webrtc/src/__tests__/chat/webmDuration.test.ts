import { patchWebmDuration } from "../../components/Utils/webmDuration";

/**
 * Fixtures are built byte by byte rather than taken from a recording: the point is to pin the
 * EBML arithmetic, and a real capture would hide an off-by-one inside megabytes of clusters.
 */

const ID_EBML_HEADER = [0x1a, 0x45, 0xdf, 0xa3];
const ID_SEGMENT = [0x18, 0x53, 0x80, 0x67];
const ID_INFO = [0x15, 0x49, 0xa9, 0x66];
const ID_TIMECODE_SCALE = [0x2a, 0xd7, 0xb1];
const ID_DURATION = [0x44, 0x89];
const ID_CLUSTER = [0x1f, 0x43, 0xb6, 0x75];

/** One-byte size varint. */
const size1 = (n: number) => [0x80 | n];

const f64 = (value: number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, value);
  return [...b];
};

/** TimecodeScale = 1,000,000ns, i.e. one millisecond per tick. */
const timecodeScale = [...ID_TIMECODE_SCALE, ...size1(3), 0x0f, 0x42, 0x40];

function buildWebm(opts: { duration?: number; unknownSegmentSize?: boolean } = {}) {
  const infoPayload = [
    ...timecodeScale,
    ...(opts.duration === undefined ? [] : [...ID_DURATION, ...size1(8), ...f64(opts.duration)]),
  ];
  const info = [...ID_INFO, ...size1(infoPayload.length), ...infoPayload];
  // A cluster, so there is real content after Info that must survive untouched.
  const cluster = [...ID_CLUSTER, ...size1(4), 0xde, 0xad, 0xbe, 0xef];
  const segmentPayload = [...info, ...cluster];
  const segment = [
    ...ID_SEGMENT,
    ...(opts.unknownSegmentSize ? [0xff] : size1(segmentPayload.length)),
    ...segmentPayload,
  ];
  const header = [...ID_EBML_HEADER, ...size1(1), 0x01];
  return new Blob([new Uint8Array([...header, ...segment])], { type: "video/webm" });
}

/** Reads the Duration back out, so assertions go through a parse rather than byte offsets. */
async function readDuration(blob: Blob): Promise<number | null> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  for (let i = 0; i < bytes.length - 10; i += 1) {
    if (bytes[i] === 0x44 && bytes[i + 1] === 0x89 && bytes[i + 2] === 0x88) {
      return new DataView(bytes.buffer).getFloat64(i + 3);
    }
  }
  return null;
}

describe("patchWebmDuration", () => {
  it("adds a duration to a recording that states none", async () => {
    const patched = await patchWebmDuration(buildWebm(), 61_000);
    expect(await readDuration(patched)).toBe(61_000);
  });

  it("grows Info's declared size by exactly the element it inserted", async () => {
    const original = buildWebm();
    const patched = await patchWebmDuration(original, 5_000);
    expect(patched.size).toBe(original.size + 11);

    const bytes = new Uint8Array(await patched.arrayBuffer());
    // Info's size byte sits immediately after its 4-byte id.
    const infoIdAt = bytes.findIndex(
      (_, i) => bytes[i] === 0x15 && bytes[i + 1] === 0x49 && bytes[i + 2] === 0xa9 && bytes[i + 3] === 0x66,
    );
    const infoSize = bytes[infoIdAt + 4] & 0x7f;
    // TimecodeScale (3 id + 1 size + 3 payload = 7) + the inserted Duration (11).
    expect(infoSize).toBe(18);
  });

  it("grows a known Segment size too, so the container stays consistent", async () => {
    const patched = await patchWebmDuration(buildWebm(), 5_000);
    const bytes = new Uint8Array(await patched.arrayBuffer());
    const segIdAt = bytes.findIndex(
      (_, i) => bytes[i] === 0x18 && bytes[i + 1] === 0x53 && bytes[i + 2] === 0x80 && bytes[i + 3] === 0x67,
    );
    const segSize = bytes[segIdAt + 4] & 0x7f;
    // Info (4 id + 1 size + 18 payload) + cluster (4 + 1 + 4).
    expect(segSize).toBe(32);
  });

  it("leaves an unknown-length Segment unknown rather than inventing a size", async () => {
    // MediaRecorder's usual shape. Rewriting this to a real length would be a second,
    // unrelated claim about the file.
    const patched = await patchWebmDuration(buildWebm({ unknownSegmentSize: true }), 9_000);
    const bytes = new Uint8Array(await patched.arrayBuffer());
    const segIdAt = bytes.findIndex(
      (_, i) => bytes[i] === 0x18 && bytes[i + 1] === 0x53 && bytes[i + 2] === 0x80 && bytes[i + 3] === 0x67,
    );
    expect(bytes[segIdAt + 4]).toBe(0xff);
    expect(await readDuration(patched)).toBe(9_000);
  });

  it("overwrites an existing duration in place, without resizing anything", async () => {
    const original = buildWebm({ duration: 1 });
    const patched = await patchWebmDuration(original, 42_000);
    expect(patched.size).toBe(original.size);
    expect(await readDuration(patched)).toBe(42_000);
  });

  it("copies the media bytes through untouched", async () => {
    const patched = await patchWebmDuration(buildWebm(), 1_000);
    const bytes = [...new Uint8Array(await patched.arrayBuffer())];
    expect(bytes.join(",")).toContain("222,173,190,239"); // 0xDEADBEEF
  });

  it("patches a file larger than the header scan without reading it all", async () => {
    // The fixtures above are all smaller than the 64 KiB head, so none of them exercise the
    // head/tail split. A real recording is megabytes: only the head is parsed and the clusters
    // ride along as a Blob slice, because reading the whole thing cost ~3x its size in memory
    // and could outrun finalizeRecording's 3s timeout.
    const small = buildWebm();
    const headBytes = new Uint8Array(await small.arrayBuffer());
    const bulk = new Uint8Array(200_000).fill(0x5a);
    const big = new Blob([headBytes, bulk], { type: "video/webm" });

    const patched = await patchWebmDuration(big, 3_600_000);

    expect(patched.size).toBe(big.size + 11);
    expect(await readDuration(patched)).toBe(3_600_000);

    // The tail survived byte for byte, in the right place.
    const out = new Uint8Array(await patched.arrayBuffer());
    expect(out.slice(-bulk.length)).toEqual(bulk);
  });

  it("returns an MP4 unchanged — it carries its own duration", async () => {
    const mp4 = new Blob([new Uint8Array([1, 2, 3])], { type: "video/mp4" });
    expect(await patchWebmDuration(mp4, 1_000)).toBe(mp4);
  });

  it("returns the original when the duration is not a usable number", async () => {
    const webm = buildWebm();
    expect(await patchWebmDuration(webm, 0)).toBe(webm);
    expect(await patchWebmDuration(webm, -5)).toBe(webm);
    expect(await patchWebmDuration(webm, NaN)).toBe(webm);
  });

  it("returns the original rather than throwing on bytes it cannot parse", async () => {
    // The property that matters most: a recording is worth more than a duration.
    const junk = new Blob([new Uint8Array([0x00, 0x00, 0x00])], { type: "video/webm" });
    expect(await patchWebmDuration(junk, 1_000)).toBe(junk);

    const truncated = new Blob([new Uint8Array([0x1a, 0x45])], { type: "video/webm" });
    expect(await patchWebmDuration(truncated, 1_000)).toBe(truncated);

    const notWebmInside = new Blob([new Uint8Array([0x80, 0x81, 0x01])], { type: "video/webm" });
    expect(await patchWebmDuration(notWebmInside, 1_000)).toBe(notWebmInside);
  });
});
