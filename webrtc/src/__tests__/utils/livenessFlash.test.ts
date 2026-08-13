import {
  generateFlashSequence,
  sampleFaceRegion,
  scoreFlashResponse,
  flashOverlayCss,
  FlashStep,
  FlashSample,
  FLASH_SWEEP_MS,
  FLASH_SAMPLE_AT_MS,
  FLASH_MIN_STEP_MS,
  FLASH_OPACITY,
  FLASH_BASELINE_OPACITY,
} from '../../components/Utils/livenessFlash';

describe('flashOverlayCss', () => {
  it('keeps the "off" baseline faintly visible so the overlay never pops out', () => {
    // A fully transparent baseline makes the overlay vanish between every colour,
    // which reads as four separate pop-ins instead of one continuous sequence.
    expect(flashOverlayCss('off')).toBe(`rgba(0, 0, 0, ${FLASH_BASELINE_OPACITY})`);
    expect(FLASH_BASELINE_OPACITY).toBeGreaterThan(0);
    expect(FLASH_BASELINE_OPACITY).toBeLessThan(FLASH_OPACITY);
  });

  it('renders colours translucent rather than opaque', () => {
    expect(flashOverlayCss('red')).toBe(`rgba(255, 0, 0, ${FLASH_OPACITY})`);
  });

  it('keeps opacity above the level where the colour shift stops being detectable', () => {
    // Simulated against skin reflectance across three lighting levels: 0.7 clears
    // the threshold even in a bright room, 0.4 fails there, 0.25 fails outright.
    // Lowering this without re-checking MIN_SHARE_DELTA silently weakens the check.
    expect(FLASH_OPACITY).toBeGreaterThanOrEqual(0.55);
    expect(FLASH_OPACITY).toBeLessThanOrEqual(1);
  });
});

describe('generateFlashSequence', () => {
  it('interleaves every colored step with an adjacent "off" baseline step', () => {
    const sequence = generateFlashSequence();

    expect(sequence[0].color).toBe('off');
    for (let i = 0; i < sequence.length; i++) {
      if (sequence[i].color !== 'off') {
        expect(sequence[i - 1].color).toBe('off');
      }
    }
  });

  it('includes all four colors exactly once, in a randomized order across runs', () => {
    const sequence = generateFlashSequence();
    const colors = sequence.map((s) => s.color).filter((c) => c !== 'off');
    expect(colors.sort()).toEqual(['blue', 'green', 'red', 'violet']);

    // Regression guard against a hardcoded order defeating the anti-replay property.
    const orders = new Set(Array.from({ length: 20 }, () => generateFlashSequence().map((s) => s.color).join(',')));
    expect(orders.size).toBeGreaterThan(1);
  });

  it('samples after the sweep completes but still inside every step', () => {
    // Two constraints pull against each other: sampling before the sweep ends
    // reads a screen showing two colours, while sampling late lets the camera's
    // auto white balance cancel the colour cast. Every step must contain the
    // fixed sample point, and that point must land after the sweep.
    expect(FLASH_SAMPLE_AT_MS).toBeGreaterThan(FLASH_SWEEP_MS);
    for (let i = 0; i < 25; i++) {
      for (const step of generateFlashSequence()) {
        expect(step.durationMs).toBeGreaterThanOrEqual(FLASH_MIN_STEP_MS);
        expect(step.durationMs).toBeGreaterThan(FLASH_SAMPLE_AT_MS);
      }
    }
  });

  it('does not linger on a colour longer than it needs to', () => {
    // Every extra ms on a coloured step is more time for auto white balance to
    // erase the signal, so steps stay close to the minimum.
    for (const step of generateFlashSequence()) {
      expect(step.durationMs).toBeLessThan(FLASH_SAMPLE_AT_MS + 600);
    }
  });

  it('holds the leading baseline longest, since it also covers the first appearance', () => {
    for (let i = 0; i < 10; i++) {
      const sequence = generateFlashSequence();
      expect(sequence[0].color).toBe('off');
      expect(sequence[0].durationMs).toBeGreaterThan(FLASH_MIN_STEP_MS);
    }
  });

  it('keeps the whole sequence inside a tolerable wait', () => {
    const total = generateFlashSequence().reduce((sum, s) => sum + s.durationMs, 0);
    expect(total).toBeLessThan(9000);
  });
});

describe('sampleFaceRegion', () => {
  function fakeCanvasWithPixel(r: number, g: number, b: number) {
    const drawImage = jest.fn();
    const getImageData = jest.fn(() => ({
      data: new Uint8ClampedArray([r, g, b, 255, r, g, b, 255]),
    }));
    const canvas = {
      width: 0,
      height: 0,
      getContext: jest.fn(() => ({ drawImage, getImageData })),
    } as unknown as HTMLCanvasElement;
    return canvas;
  }

  function fakeVideo(readyState = 2, videoWidth = 640, videoHeight = 480) {
    return { readyState, videoWidth, videoHeight } as unknown as HTMLVideoElement;
  }

  it('returns null when the video is not ready', () => {
    const canvas = fakeCanvasWithPixel(200, 10, 10);
    const result = sampleFaceRegion(fakeVideo(0), { x: 0, y: 0, width: 50, height: 50 }, canvas, 'red');
    expect(result).toBeNull();
  });

  it('clamps an overhanging face box instead of dropping the sample', () => {
    // face-api returns boxes past the frame edge whenever the subject is close
    // to the camera — the normal framing here. Rejecting those used to null out
    // every sample and fail the whole check.
    const canvas = fakeCanvasWithPixel(200, 10, 10);
    const result = sampleFaceRegion(fakeVideo(), { x: 600, y: 0, width: 100, height: 100 }, canvas, 'red');
    expect(result).not.toBeNull();
    expect(result!.r).toBeCloseTo(200);
  });

  it('returns null when the box leaves no usable region at all', () => {
    const canvas = fakeCanvasWithPixel(200, 10, 10);
    const result = sampleFaceRegion(fakeVideo(), { x: 0, y: 0, width: 0, height: 0 }, canvas, 'red');
    expect(result).toBeNull();
  });

  it('averages sampled pixel data into r/g/b/brightness', () => {
    const canvas = fakeCanvasWithPixel(200, 10, 10);
    const result = sampleFaceRegion(fakeVideo(), { x: 0, y: 0, width: 50, height: 50 }, canvas, 'red');

    expect(result).not.toBeNull();
    expect(result!.r).toBeCloseTo(200);
    expect(result!.g).toBeCloseTo(10);
    expect(result!.b).toBeCloseTo(10);
    expect(result!.brightness).toBeCloseTo(0.299 * 200 + 0.587 * 10 + 0.114 * 10);
  });
});

function sample(color: FlashSample['color'], r: number, g: number, b: number): FlashSample {
  const brightness = 0.299 * r + 0.587 * g + 0.114 * b;
  return { color, r, g, b, brightness };
}

describe('scoreFlashResponse', () => {
  // Baseline steps show a near-black screen, so the face is lit only by ambient
  // room light (roughly neutral); each colored flash then *adds* its own color.
  const AMBIENT = 60;

  const STEPS: FlashStep[] = [
    { color: 'off', durationMs: 900 },
    { color: 'red', durationMs: 700 },
    { color: 'off', durationMs: 450 },
    { color: 'green', durationMs: 700 },
    { color: 'off', durationMs: 450 },
    { color: 'blue', durationMs: 700 },
    { color: 'off', durationMs: 450 },
    { color: 'violet', durationMs: 700 },
    { color: 'off', durationMs: 450 },
  ];

  /** A live face: each flash shifts the color mix toward the flashed color. */
  function responsiveSamples(): FlashSample[] {
    return [
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('red', 100, 60, 60),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('green', 60, 100, 60),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('blue', 60, 60, 100),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      // #8A2BE2 is blue-dominant with real red and suppressed green.
      sample('violet', 80, 58, 110),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
    ];
  }

  it('passes when every colored step shifts the color mix toward its flashed color', () => {
    const result = scoreFlashResponse(STEPS, responsiveSamples());
    expect(result.pass).toBe(true);
    expect(result.confidence).toBe(1);
  });

  it('fails a static printed photo, which does not respond to the flashes at all', () => {
    const flat = STEPS.map((step) => sample(step.color, AMBIENT, AMBIENT, AMBIENT));
    const result = scoreFlashResponse(STEPS, flat);
    expect(result.pass).toBe(false);
    expect(result.confidence).toBe(0);
  });

  it('still passes when exactly one of four colored steps is noisy/missing', () => {
    const withMissingSample: (FlashSample | null)[] = responsiveSamples();
    withMissingSample[1] = null; // drop the "red" sample
    const result = scoreFlashResponse(STEPS, withMissingSample);
    expect(result.confidence).toBeCloseTo(0.75);
    expect(result.pass).toBe(true);
  });

  it('survives a bright room, where ambient light dilutes the screen contribution', () => {
    const brightRoom = responsiveSamples().map((s) => ({ ...s, r: s.r + 120, g: s.g + 120, b: s.b + 120 }));
    const result = scoreFlashResponse(STEPS, brightRoom);
    expect(result.pass).toBe(true);
  });

  it('is not fooled by auto-exposure scaling every channel uniformly', () => {
    // A webcam raising gain multiplies all channels, leaving the mix unchanged —
    // the check must key on the mix, so a uniformly brighter frame with no color
    // shift still fails.
    const gainOnly = STEPS.map((step, i) =>
      sample(step.color, AMBIENT * (1 + i * 0.2), AMBIENT * (1 + i * 0.2), AMBIENT * (1 + i * 0.2))
    );
    const result = scoreFlashResponse(STEPS, gainOnly);
    expect(result.pass).toBe(false);
  });

  it('accepts a real webcam capture measured on a live face', () => {
    // Raw channel averages recorded from an actual run on a laptop webcam at
    // normal working distance. The screen only contributes ~4% of the light on
    // the face here, so the correct-channel share shifts land around
    // 0.007-0.016 — an earlier MIN_SHARE_DELTA of 0.015 sat above most of that
    // and rejected genuine responses. This pins the thresholds to hardware
    // reality so they cannot quietly drift back out of range.
    const measured: FlashSample[] = [
      sample('off', 147, 117, 110),
      sample('green', 150, 123, 110),
      sample('off', 150, 120, 110),
      sample('blue', 149, 119, 121),
      sample('off', 153, 121, 118),
      sample('red', 162, 124, 113),
      sample('off', 157, 122, 112),
      sample('violet', 154, 122, 120),
      sample('off', 153, 121, 116),
    ];
    // The colours are shuffled per sequence, so mirror the recorded order.
    const measuredSteps: FlashStep[] = measured.map((s, i) => ({
      color: s.color,
      durationMs: STEPS[i].durationMs,
    }));
    const result = scoreFlashResponse(measuredSteps, measured);
    expect(result.details.filter((d) => !d.ok)).toEqual([]);
    expect(result.pass).toBe(true);
  });

  it('requires the share shift to clear the noise floor, not merely be nonzero', () => {
    const barelyThere: FlashSample[] = [
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('red', AMBIENT + 1, AMBIENT, AMBIENT),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('green', AMBIENT, AMBIENT + 1, AMBIENT),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('blue', AMBIENT, AMBIENT, AMBIENT + 1),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
      sample('violet', AMBIENT + 1, AMBIENT, AMBIENT + 1),
      sample('off', AMBIENT, AMBIENT, AMBIENT),
    ];
    const result = scoreFlashResponse(STEPS, barelyThere);
    expect(result.pass).toBe(false);
  });
});
