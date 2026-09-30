import { patchMp4Duration } from "../../components/Utils/mp4Duration";
import { patchRecordingDuration } from "../../components/Utils/recordingDuration";

/**
 * Fixtures are assembled box by box: the point is to pin the offset arithmetic, which a real
 * capture would bury under megabytes of fragments.
 */

const MOVIE_TIMESCALE = 1000;
const TRACK_TIMESCALE = 48000;

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** size + type + payload. */
function box(type: string, payload: number[]): number[] {
  return [...u32(payload.length + 8), ...ascii(type), ...payload];
}

/** version 0 mvhd: creation, modification, timescale, duration. */
const mvhd = (duration: number) =>
  box("mvhd", [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(MOVIE_TIMESCALE), ...u32(duration)]);

/** version 0 tkhd: creation, modification, track_id, reserved, duration. */
const tkhd = (duration: number) =>
  box("tkhd", [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(1), ...u32(0), ...u32(duration)]);

const mdhd = (duration: number) =>
  box("mdhd", [0, 0, 0, 0, ...u32(0), ...u32(0), ...u32(TRACK_TIMESCALE), ...u32(duration)]);

const mehd = (duration: number) => box("mehd", [0, 0, 0, 0, ...u32(duration)]);

function buildMp4(opts: { withMehd?: boolean } = {}) {
  const trak = box("trak", [...tkhd(0), ...box("mdia", mdhd(0))]);
  const mvex = box("mvex", opts.withMehd ? mehd(0) : box("trex", u32(1)));
  const moov = box("moov", [...mvhd(0), ...trak, ...mvex]);
  const ftyp = box("ftyp", ascii("isom"));
  // A fragment, so there is content after moov that must survive untouched.
  const moof = box("moof", [0xde, 0xad, 0xbe, 0xef]);
  return new Blob([new Uint8Array([...ftyp, ...moov, ...moof])], { type: "video/mp4" });
}

/** Walks to a box and reads its version-0 duration field at `offset` into the payload. */
async function readField(blob: Blob, type: string, offset: number): Promise<number | null> {
  const b = new Uint8Array(await blob.arrayBuffer());
  for (let i = 0; i + 8 <= b.length; i += 1) {
    const t = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    if (t === type) {
      const at = i + 8 + offset;
      return new DataView(b.buffer).getUint32(at);
    }
  }
  return null;
}

const MVHD_DURATION_OFFSET = 16;
const TKHD_DURATION_OFFSET = 20;
const MDHD_DURATION_OFFSET = 16;
const MEHD_DURATION_OFFSET = 4;

describe("patchMp4Duration", () => {
  it("writes the movie duration in the movie timescale", async () => {
    // 90s at timescale 1000 = 90,000 units. A zero here is what makes the scrub bar guess.
    const patched = await patchMp4Duration(buildMp4(), 90_000);
    expect(await readField(patched, "mvhd", MVHD_DURATION_OFFSET)).toBe(90_000);
  });

  it("writes the fragment duration a fragmented file declares up front", async () => {
    const patched = await patchMp4Duration(buildMp4({ withMehd: true }), 90_000);
    expect(await readField(patched, "mehd", MEHD_DURATION_OFFSET)).toBe(90_000);
  });

  it("writes the track duration in the TRACK's own timescale, not the movie's", async () => {
    // Using the movie timescale here is the classic way to make audio and video disagree
    // about the length of the same file: 90s at 48kHz is 4,320,000, not 90,000.
    const patched = await patchMp4Duration(buildMp4(), 90_000);
    expect(await readField(patched, "mdhd", MDHD_DURATION_OFFSET)).toBe(4_320_000);
    expect(await readField(patched, "tkhd", TKHD_DURATION_OFFSET)).toBe(90_000);
  });

  it("leaves the file the same size — every field is fixed width", async () => {
    const original = buildMp4({ withMehd: true });
    const patched = await patchMp4Duration(original, 12_345);
    expect(patched.size).toBe(original.size);
  });

  it("carries the fragments through untouched", async () => {
    const patched = await patchMp4Duration(buildMp4(), 5_000);
    const bytes = [...new Uint8Array(await patched.arrayBuffer())];
    expect(bytes.join(",")).toContain("222,173,190,239"); // 0xDEADBEEF
  });

  it("tolerates a file with no mvex at all", async () => {
    const patched = await patchMp4Duration(buildMp4(), 7_000);
    expect(await readField(patched, "mvhd", MVHD_DURATION_OFFSET)).toBe(7_000);
  });

  it("returns the original for a WebM, a bad duration, or bytes it cannot parse", async () => {
    const webm = new Blob([new Uint8Array([1, 2, 3])], { type: "video/webm" });
    expect(await patchMp4Duration(webm, 1_000)).toBe(webm);

    const mp4 = buildMp4();
    expect(await patchMp4Duration(mp4, 0)).toBe(mp4);
    expect(await patchMp4Duration(mp4, NaN)).toBe(mp4);

    const junk = new Blob([new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0])], { type: "video/mp4" });
    expect(await patchMp4Duration(junk, 1_000)).toBe(junk);
  });
});

describe("patchRecordingDuration", () => {
  it("routes an MP4 to the MP4 patcher", async () => {
    const patched = await patchRecordingDuration(buildMp4(), 30_000);
    expect(await readField(patched, "mvhd", MVHD_DURATION_OFFSET)).toBe(30_000);
  });

  it("leaves a container it does not handle alone", async () => {
    const other = new Blob([new Uint8Array([1, 2, 3])], { type: "video/ogg" });
    expect(await patchRecordingDuration(other, 1_000)).toBe(other);
  });
});
