// Checks the microphone gate that mutes hiss between words and eases speech in and out, the
// part that decides whether a quiet speaker's words get cut.
import { createFadeGate } from "../../components/Utils/noiseGate";

const SR = 48000;
const BLOCK = 128;
const msToBlocks = (ms: number) => Math.round((ms * SR) / 1000 / BLOCK);

/** Feeds constant-level blocks and returns the gain the gate applied to each sample. */
function run(gate: ReturnType<typeof createFadeGate>, segments: Array<[db: number, ms: number]>) {
  const gains: number[] = [];
  for (const [db, ms] of segments) {
    const amp = Math.pow(10, db / 20);
    for (let b = 0; b < msToBlocks(ms); b++) {
      const input = [new Float32Array(BLOCK).fill(amp)];
      const output = [new Float32Array(BLOCK)];
      gate.process(input, output);
      // Float32 samples: round off the last bits so a fully open gate reads as exactly 1.
      output[0].forEach((s) => gains.push(Math.round((s / amp) * 1e5) / 1e5));
    }
  }
  return gains;
}
const at = (gains: number[], ms: number) => gains[Math.round((ms * SR) / 1000)];

const settings = { openDb: -45, closeDb: -55, holdMs: 150, attackMs: 5, releaseMs: 80, sampleRate: SR };

describe("createFadeGate", () => {
  it("stays silent below the open level", () => {
    const gains = run(createFadeGate(settings), [[-60, 200]]);
    expect(Math.max(...gains)).toBe(0);
  });

  it("does not open between the close and open levels (hysteresis)", () => {
    const gate = createFadeGate(settings);
    expect(Math.max(...run(gate, [[-50, 200]]))).toBe(0);
    const gains = run(gate, [[-40, 50], [-50, 500]]);
    expect(at(gains, 549)).toBe(1);
  });

  it("fades in over attackMs", () => {
    const gains = run(createFadeGate(settings), [[-40, 20]]);
    expect(at(gains, 2.5)).toBeCloseTo(0.5, 1);
    expect(at(gains, 5)).toBeCloseTo(1, 2);
    expect(at(gains, 10)).toBe(1);
  });

  it("holds, then fades out over releaseMs to silence", () => {
    const gains = run(createFadeGate(settings), [[-40, 100], [-70, 400]]);
    expect(at(gains, 100 + 140)).toBe(1);
    const mid = at(gains, 100 + 155 + 40);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(at(gains, 100 + 260)).toBe(0);
  });

  it("reopening mid-fade-out ramps up from the current gain", () => {
    const gains = run(createFadeGate(settings), [[-40, 100], [-70, 195], [-40, 100]]);
    const upStep = 1000 / (settings.attackMs * SR);
    let maxJump = 0;
    for (let i = 1; i < gains.length; i++) maxJump = Math.max(maxJump, Math.abs(gains[i] - gains[i - 1]));
    expect(maxJump).toBeLessThanOrEqual(upStep + 1e-4);
    expect(Math.min(...gains.slice(Math.round(0.1 * SR)))).toBeGreaterThan(0);
    expect(gains[gains.length - 1]).toBe(1);
  });

  it("with 0 ms fades it switches instantly, like the library gate", () => {
    const gains = run(createFadeGate({ ...settings, attackMs: 0, releaseMs: 0 }), [[-40, 100], [-70, 300]]);
    expect(gains.every((g) => g === 0 || g === 1)).toBe(true);
    expect(gains[0]).toBe(1);
    expect(at(gains, 100 + 140)).toBe(1);
    expect(at(gains, 100 + 170)).toBe(0);
  });
});
