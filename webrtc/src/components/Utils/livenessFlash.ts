// Full-viewport color-flash reflectance check — a defense against holding up
// a static photo/print during the liveness capture window. See CLAUDE.md-adjacent
// plan notes in livenessChallenge.ts for the full threat model.

export type FlashColor = "red" | "green" | "blue" | "violet";
export type FlashStepColor = FlashColor | "off";

export interface FlashStep {
    color: FlashStepColor;
    durationMs: number;
}

export interface FlashSample {
    color: FlashStepColor;
    r: number;
    g: number;
    b: number;
    brightness: number;
}

export interface FaceBox {
    x: number;
    y: number;
    width: number;
    height: number;
}

/** Per-step scoring breakdown, for diagnosing why a sequence was rejected. */
export interface FlashStepScore {
    color: FlashStepColor;
    /** Change in each channel's share of total light, vs the adjacent baseline. */
    dr: number;
    dg: number;
    db: number;
    ok: boolean;
    reason?: string;
}

export const FLASH_COLORS: FlashColor[] = ["red", "green", "blue", "violet"];

export const FLASH_RGB: Record<FlashColor, readonly [number, number, number]> = {
    red: [255, 0, 0],
    green: [0, 255, 0],
    blue: [0, 0, 255],
    violet: [138, 43, 226],
};

// The overlay is translucent so the page stays visible behind it. This works
// because scoreFlashResponse compares each channel's *share* of the mix, not
// its raw value: a translucent red over the light page doesn't raise the red
// value, it suppresses green and blue — which shifts the mix just as
// measurably. (Under the older raw-value scoring this was a genuine bug; with
// share-based scoring it is not.)
//
// Opacity is a direct security/visibility trade: the lower it goes, the smaller
// the colour shift reaching the face. Simulated across skin reflectance and
// three lighting levels, 0.7 clears the detection threshold even in a bright
// room, 0.4 fails there, and 0.25 fails outright. Don't drop this below ~0.55
// without re-checking against MIN_SHARE_DELTA.
export const FLASH_OPACITY = 0.7;

// The "off" baseline is a dim neutral scrim rather than fully transparent, so
// the overlay stays continuously on screen and merely changes hue between
// steps. Going fully transparent made it vanish between every colour, which
// reads as the overlay popping in and out four times instead of one smooth
// sequence.
//
// Unlike FLASH_OPACITY this value is purely cosmetic and safe to tune: a
// neutral baseline's channel *mix* is fixed by skin reflectance regardless of
// how bright it is, so scoring is identical whether this is 0.05 or 1.0. It
// only has to stay neutral (equal R/G/B) — tinting it would skew the reference
// the coloured steps are measured against.
export const FLASH_BASELINE_OPACITY = 0.35;

/** CSS colour for a flash step — a dim neutral scrim for the "off" baseline. */
export function flashOverlayCss(color: FlashStepColor): string {
    if (color === "off") return `rgba(0, 0, 0, ${FLASH_BASELINE_OPACITY})`;
    const [r, g, b] = FLASH_RGB[color];
    return `rgba(${r}, ${g}, ${b}, ${FLASH_OPACITY})`;
}

// Each step's colour sweeps down over the previous one rather than cross-fading.
// Mid-sweep the screen shows two colours at once, so every step must outlast the
// sweep plus the sampling lead — sampling during a sweep reads a mixed screen
// and corrupts the measurement. generateFlashSequence guarantees this.
export const FLASH_SWEEP_MS = 350;

/**
 * Camera latency to absorb after the sweep finishes before reading the frame:
 * enough for the new light level to reach the sensor, but deliberately short.
 *
 * Sampling must happen EARLY in a step, not late. A webcam's auto white balance
 * applies per-channel gains specifically to cancel colour casts — exactly the
 * signal this check measures — and it settles within a few hundred ms. Waiting
 * until the end of a step reads the frame after AWB has already erased the
 * colour, which makes even a live face look unresponsive.
 */
export const FLASH_SETTLE_MS = 130;

/** Offset into a step at which the frame is sampled. */
export const FLASH_SAMPLE_AT_MS = FLASH_SWEEP_MS + FLASH_SETTLE_MS;

/** Shortest step that still finishes sweeping and settling before sampling. */
export const FLASH_MIN_STEP_MS = FLASH_SAMPLE_AT_MS + 80;

// NOTE: do not try to pin the camera with `exposureMode`/`whiteBalanceMode:
// "manual"` constraints. Switching a track to manual exposure makes it use
// whatever manual value the device happens to hold, which on many webcams is an
// extreme one — the preview goes black. The constraint also persists on the
// MediaStreamTrack for the rest of the session, so it survives the sequence
// ending and requires a fresh getUserMedia to clear.
//
// It is also unnecessary: exposure/gain changes are already invisible to
// scoreFlashResponse, which compares channel *shares* rather than absolute
// brightness. Auto white balance is the only camera behaviour that fights this
// check, and sampling early in each step (see FLASH_SETTLE_MS) is the safe way
// to get ahead of it.

// Above every other overlay in the app (AlertModal also uses 9999, and this
// must win while a sequence is running). Deliberately covers the camera preview
// as well, so the colour washes over the on-screen face.
export const FLASH_Z_INDEX = 9999;

// Minimum rise in a channel's *share* of total light (channels sum to 1.0, so
// neutral is ~0.333). Shares rather than raw 0-255 deltas because webcam
// auto-exposure/auto-gain cancels absolute brightness changes within a few
// hundred ms but cannot hide a shift in the color mix.
// Calibrated against real webcam measurements, not estimates. On a laptop at
// normal working distance the screen contributes only ~4% of the light on the
// face (raw channels move ~10/255), which puts the correct-channel share shift
// at 0.007-0.017. An earlier guess of 0.015 sat above most of that range and
// rejected genuine responses. A static subject produces deltas near 0.000-0.002,
// so this keeps roughly a 3x margin over the noise floor.
export const MIN_SHARE_DELTA = 0.006;
// Fraction of colored steps that must correlate for the sequence to pass —
// tolerant of one noisy sample (e.g. a blink) out of four.
export const PASS_FRACTION = 0.75;

const SAMPLE_SIZE = 32;

function shuffle<T>(arr: T[]): T[] {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

/**
 * Random color order + random per-step durations, each flash bookended by an
 * "off" baseline step. Randomized per session so a pre-recorded reaction to a
 * fixed/known sequence can't be timed against it.
 *
 * Durations are deliberately generous — a webcam's auto-exposure/white-balance
 * takes a few hundred ms to settle after a lighting change, and sampling too
 * early reads a weak, unreliable response even from a real face.
 */
export function generateFlashSequence(): FlashStep[] {
    const order = shuffle(FLASH_COLORS);
    // The leading baseline runs longest: it covers the overlay's first appearance
    // on screen and still has to settle before it is sampled as the reference.
    const steps: FlashStep[] = [
        { color: "off", durationMs: FLASH_MIN_STEP_MS + 300 + Math.random() * 150 },
    ];
    for (const color of order) {
        // Kept close to the minimum: every extra ms is more time for the
        // camera's auto white balance to cancel the colour being measured.
        steps.push({ color, durationMs: FLASH_MIN_STEP_MS + Math.random() * 160 });
        steps.push({ color: "off", durationMs: FLASH_MIN_STEP_MS + Math.random() * 140 });
    }
    return steps;
}

/**
 * Samples the average color of a face region from the current video frame.
 * Returns null only if the video isn't ready or there's no usable region —
 * the caller treats that as a sample failure, not a silent pass-through.
 *
 * The face box is clamped to the frame rather than rejected when it overhangs:
 * face-api routinely returns boxes extending past the edge when the subject is
 * close to the camera, which is the normal framing here, and rejecting those
 * dropped every sample to null and failed the whole check.
 */
export function sampleFaceRegion(
    video: HTMLVideoElement,
    box: FaceBox,
    canvas: HTMLCanvasElement,
    color: FlashStepColor
): FlashSample | null {
    const frameW = video.videoWidth;
    const frameH = video.videoHeight;
    if (video.readyState < 2 || frameW <= 0 || frameH <= 0) return null;

    const x = Math.max(0, Math.min(box.x, frameW - 1));
    const y = Math.max(0, Math.min(box.y, frameH - 1));
    const width = Math.min(box.x + box.width, frameW) - x;
    const height = Math.min(box.y + box.height, frameH) - y;
    if (width <= 1 || height <= 1) return null;

    canvas.width = SAMPLE_SIZE;
    canvas.height = SAMPLE_SIZE;
    // willReadFrequently: this canvas exists only to be read back via
    // getImageData, once per flash step — without it the browser keeps the
    // surface GPU-side and warns about the repeated readbacks.
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(video, x, y, width, height, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const { data } = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);

    let r = 0, g = 0, b = 0;
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
    }
    r /= pixelCount;
    g /= pixelCount;
    b /= pixelCount;
    const brightness = 0.299 * r + 0.587 * g + 0.114 * b;

    return { color, r, g, b, brightness };
}

function avg(nums: number[]): number {
    return nums.reduce((a, b) => a + b, 0) / nums.length;
}

/** Finds the nearest adjacent "off" baseline sample in one direction, stopping at the next colored step. */
function nearestOffSample(
    steps: FlashStep[],
    samples: (FlashSample | null)[],
    from: number,
    dir: 1 | -1
): FlashSample | null {
    const i = from + dir;
    if (i < 0 || i >= steps.length || steps[i].color !== "off") return null;
    return samples[i] ?? null;
}

/** Each channel's share of the sample's total light. Channels sum to 1.0. */
function channelShares(s: { r: number; g: number; b: number }) {
    const total = s.r + s.g + s.b + 1e-6;
    return { r: s.r / total, g: s.g / total, b: s.b / total };
}

/**
 * Scores whether the sampled color response correlates with the flashed colors.
 *
 * Compares each channel's *share* of total light against the adjacent dark
 * baseline, not its raw 0-255 value: a webcam's auto-exposure cancels absolute
 * brightness changes within a few hundred ms, but it can't hide a shift in the
 * color mix. Using the adjacent baseline (rather than an absolute reference)
 * also cancels out whatever ambient light is in the room.
 */
export function scoreFlashResponse(
    steps: FlashStep[],
    samples: (FlashSample | null)[]
): { pass: boolean; confidence: number; details: FlashStepScore[] } {
    const colorIndices = steps
        .map((step, i) => (step.color !== "off" ? i : -1))
        .filter((i) => i !== -1);

    if (colorIndices.length === 0) return { pass: false, confidence: 0, details: [] };

    const details: FlashStepScore[] = [];
    let correlated = 0;
    for (const i of colorIndices) {
        const sample = samples[i];
        if (!sample) {
            // a failed/missing sample never counts toward a pass
            details.push({ color: steps[i].color, dr: 0, dg: 0, db: 0, ok: false, reason: "no sample" });
            continue;
        }

        const baselineSamples = [
            nearestOffSample(steps, samples, i, -1),
            nearestOffSample(steps, samples, i, 1),
        ].filter((s): s is FlashSample => s !== null);
        if (baselineSamples.length === 0) {
            details.push({ color: sample.color, dr: 0, dg: 0, db: 0, ok: false, reason: "no baseline" });
            continue;
        }

        const flashShare = channelShares(sample);
        const baseShare = channelShares({
            r: avg(baselineSamples.map((s) => s.r)),
            g: avg(baselineSamples.map((s) => s.g)),
            b: avg(baselineSamples.map((s) => s.b)),
        });

        const dr = flashShare.r - baseShare.r;
        const dg = flashShare.g - baseShare.g;
        const db = flashShare.b - baseShare.b;

        let ok = false;
        switch (sample.color) {
            case "red":
                ok = dr > MIN_SHARE_DELTA && dr > dg && dr > db;
                break;
            case "green":
                ok = dg > MIN_SHARE_DELTA && dg > dr && dg > db;
                break;
            case "blue":
                ok = db > MIN_SHARE_DELTA && db > dr && db > dg;
                break;
            case "violet":
                // Scored as blue-dominant, same as "blue". #8A2BE2 does carry
                // substantial red, but skin already reflects red strongly, so on
                // a real face adding violet lifts blue while red's *share* drops
                // hardest of all. An earlier rule required green's share to fall
                // further than red's, which measurement showed never happens on
                // skin — it rejected every genuine violet response regardless of
                // threshold. Violet and blue therefore test the same direction;
                // that is fine, since the check asks "did the face respond to the
                // flash", not "which colour was it".
                ok = db > MIN_SHARE_DELTA && db > dr && db > dg;
                break;
        }
        if (ok) correlated++;
        details.push({ color: sample.color, dr, dg, db, ok });
    }

    const confidence = correlated / colorIndices.length;
    return { pass: confidence >= PASS_FRACTION, confidence, details };
}
