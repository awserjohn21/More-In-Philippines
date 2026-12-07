// Grades each pair in a lab call as good, degraded or bad, using common call-quality rules of thumb,
// and lays the results out as the table in the test report. A wrong grade here misreports a call.
// This runs whenever a lab test reports its measurements.
import type { PairStats } from "./stats";

export type Grade = "good" | "degraded" | "bad";

const RANK: Record<Grade, number> = { good: 0, degraded: 1, bad: 2 };

// [metric, value, worst still good (exclusive), worst still degraded (inclusive)]. Delay follows
// the usual 150 ms comfortable / 300 ms hard-to-talk-over line; the rest are WebRTC norms.
function higherIsWorse(name: string, value: number, goodBelow: number, degradedUpTo: number, unit: string) {
  if (value < goodBelow) return null;
  return { grade: (value <= degradedUpTo ? "degraded" : "bad") as Grade, reason: `${name} ${value}${unit}` };
}

export function grade(p: PairStats): { overall: Grade; reasons: string[] } {
  if (p.path === "none") return { overall: "bad", reasons: ["not connected"] };
  const findings = [
    higherIsWorse("delay", p.rttMs, 150, 300, " ms"),
    higherIsWorse("audio loss", p.audio.lossPct, 1, 5, "%"),
    higherIsWorse("jitter", p.audio.jitterMs, 30, 60, " ms"),
    higherIsWorse("audio filled in", p.audio.concealedPct, 2, 5, "%"),
    p.video.fps >= 12 ? null : { grade: (p.video.fps >= 5 ? "degraded" : "bad") as Grade, reason: `video ${p.video.fps} fps` },
    p.video.freezes > 0 ? { grade: "degraded" as Grade, reason: `${p.video.freezes} video freeze(s)` } : null,
    p.audio.packetsIn === 0 ? { grade: "bad" as Grade, reason: "no audio arriving" } : null,
    p.video.bytesIn === 0 ? { grade: "bad" as Grade, reason: "no video arriving" } : null,
  ].filter((f): f is { grade: Grade; reason: string } => f !== null);
  const overall = findings.reduce<Grade>((worst, f) => (RANK[f.grade] > RANK[worst] ? f.grade : worst), "good");
  return { overall, reasons: findings.map((f) => f.reason) };
}

/** One markdown row per pair, for the HTML report. */
export function pairTable(rows: PairStats[], title: string): string {
  const head = [
    `### ${title}`,
    "",
    "| from ← to | path | app says | grade | delay | audio loss | jitter | filled in | video | freezes | encoder held back by | why |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  const body = rows.map((r) => {
    const g = grade(r);
    // A laptop running eight Chromes runs out of CPU before any network does; say so, or the
    // report blames the network for the lab's own limit.
    const lab = r.limitedBy === "cpu" ? " (lab CPU limit)" : "";
    return `| ${r.from} ← ${r.to} | ${r.path} | ${r.appTier} / ${r.appVerdict} | **${g.overall}**${lab} | ${r.rttMs} ms | ${r.audio.lossPct}% | ${r.audio.jitterMs} ms | ${r.audio.concealedPct}% | ${r.video.width}x${r.video.height} @ ${r.video.fps} fps | ${r.video.freezes} | ${r.limitedBy} | ${g.reasons.join(", ")} |`;
  });
  return [...head, ...body, ""].join("\n");
}
