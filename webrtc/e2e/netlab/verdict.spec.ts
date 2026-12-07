// Checks the good / degraded / bad grades the lab gives each pair in a call, at every boundary, so a
// report never calls a choppy call good. Fails when a threshold or the worst-wins rule changes.
// This runs first in every network lab run; it needs no lab.
import { expect, test } from "@playwright/test";
import type { PairStats } from "./support/stats";
import { grade } from "./support/verdict";

const healthy = (): PairStats => ({
  from: "h1a",
  to: "h2a",
  path: "stun",
  appTier: "stun",
  appVerdict: "connected-stun",
  rttMs: 40,
  audio: { packetsIn: 1000, lossPct: 0, jitterMs: 5, concealedPct: 0 },
  video: { fps: 25, freezes: 0, width: 640, height: 480, bytesIn: 500_000 },
  limitedBy: "none",
});

const with_ = (patch: (p: PairStats) => void): PairStats => {
  const p = healthy();
  patch(p);
  return p;
};

test("a healthy pair is good with no reasons", () => {
  expect(grade(healthy())).toEqual({ overall: "good", reasons: [] });
});

test("an unconnected pair is bad", () => {
  expect(grade(with_((p) => { p.path = "none"; })).overall).toBe("bad");
});

for (const [label, patch, expected] of [
  ["rtt 149 ms", (p: PairStats) => { p.rttMs = 149; }, "good"],
  ["rtt 150 ms", (p: PairStats) => { p.rttMs = 150; }, "degraded"],
  ["rtt 300 ms", (p: PairStats) => { p.rttMs = 300; }, "degraded"],
  ["rtt 301 ms", (p: PairStats) => { p.rttMs = 301; }, "bad"],
  ["loss 0.9%", (p: PairStats) => { p.audio.lossPct = 0.9; }, "good"],
  ["loss 1%", (p: PairStats) => { p.audio.lossPct = 1; }, "degraded"],
  ["loss 5%", (p: PairStats) => { p.audio.lossPct = 5; }, "degraded"],
  ["loss 5.1%", (p: PairStats) => { p.audio.lossPct = 5.1; }, "bad"],
  ["jitter 29 ms", (p: PairStats) => { p.audio.jitterMs = 29; }, "good"],
  ["jitter 30 ms", (p: PairStats) => { p.audio.jitterMs = 30; }, "degraded"],
  ["jitter 61 ms", (p: PairStats) => { p.audio.jitterMs = 61; }, "bad"],
  ["concealed 1.9%", (p: PairStats) => { p.audio.concealedPct = 1.9; }, "good"],
  ["concealed 2%", (p: PairStats) => { p.audio.concealedPct = 2; }, "degraded"],
  ["concealed 5.1%", (p: PairStats) => { p.audio.concealedPct = 5.1; }, "bad"],
  ["video 12 fps", (p: PairStats) => { p.video.fps = 12; }, "good"],
  ["video 11.9 fps", (p: PairStats) => { p.video.fps = 11.9; }, "degraded"],
  ["video 5 fps", (p: PairStats) => { p.video.fps = 5; }, "degraded"],
  ["video 4.9 fps", (p: PairStats) => { p.video.fps = 4.9; }, "bad"],
  ["one freeze", (p: PairStats) => { p.video.freezes = 1; }, "degraded"],
  ["no audio packets", (p: PairStats) => { p.audio.packetsIn = 0; }, "bad"],
  ["no video bytes", (p: PairStats) => { p.video.bytesIn = 0; }, "bad"],
] as const) {
  test(`${label} grades ${expected}`, () => {
    expect(grade(with_(patch)).overall).toBe(expected);
  });
}

test("the worst metric decides, and every failing metric is named", () => {
  const g = grade(with_((p) => { p.rttMs = 200; p.audio.lossPct = 8; }));
  expect(g.overall).toBe("bad");
  expect(g.reasons).toHaveLength(2);
});
