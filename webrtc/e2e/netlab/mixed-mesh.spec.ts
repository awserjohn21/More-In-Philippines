// Five people in one call from different kinds of networks: two on the same home network, one
// behind another home router, one behind a strict router, one whose network blocks UDP. Checks that
// everyone hears and sees everyone, then that a shared screen reaches all of them, and that each
// pair took the path its networks allow. This runs in the network lab after calibration.
import { expect, test } from "@playwright/test";
import { startCall } from "./support/call";
import { homeOf, resetRouters, type BotId } from "./support/lab";
import { collectPairStats, pathClass, type Path, type PairStats } from "./support/stats";
import { pairTable } from "./support/verdict";

const BOTS: BotId[] = ["h1a", "h1b", "h2a", "h3a", "h4a"];

// Which paths each direction may take. A strict router against a normal home router can still
// punch through when the home router filters loosely, so that pair accepts either answer.
// Same-home pairs are LAN only because the bots show real local addresses (bot-server.mjs).
function allowedPaths(from: BotId, to: BotId): Path[] {
  const a = homeOf(from);
  const b = homeOf(to);
  if (a === b) return ["lan"];
  // UDP blocked leaves two ways to the relay, TCP 3478 and TLS 443; Chrome may settle on either.
  if (a === "h4") return ["relay-tcp", "relay-tls"];
  if (b === "h4") return ["relay-udp", "relay-tcp", "relay-tls"];
  if (a === "h3" || b === "h3") return ["stun", "relay-udp"];
  return ["stun"];
}

function checkPaths(rows: PairStats[]) {
  for (const r of rows) {
    expect.soft(allowedPaths(r.from, r.to), `${r.from} ← ${r.to} path`).toContain(r.path);
    // Our own [conn] diagnostic must tell the same story as the browser's statistics.
    expect.soft(r.appTier, `${r.from} ← ${r.to} app tier vs measured ${r.path}`).toBe(pathClass(r.path));
    expect.soft(r.audio.packetsIn, `${r.from} ← ${r.to} audio arriving`).toBeGreaterThan(0);
    expect.soft(r.video.bytesIn, `${r.from} ← ${r.to} video arriving`).toBeGreaterThan(0);
  }
}

test("mixed networks: everyone connects, hears, sees, and receives a shared screen", async () => {
  await resetRouters();
  const call = await startCall(BOTS, test.info());
  try {
    // Joins are staggered, so the last guest needs time to reach everyone before measuring.
    await call.lawyer.page.waitForTimeout(20_000);
    const camera = await collectPairStats(call, 40_000);
    await test.info().attach("pairs-camera.md", { body: pairTable(camera, "Camera and microphone"), contentType: "text/markdown" });
    checkPaths(camera);

    await call.shareScreen("h1a");
    await call.lawyer.page.waitForTimeout(20_000);
    const sharing = await collectPairStats(call, 40_000);
    await test.info().attach("pairs-screen-share.md", { body: pairTable(sharing, "Lawyer sharing the screen"), contentType: "text/markdown" });
    checkPaths(sharing);
    for (const r of sharing.filter((x) => x.to === "h1a")) {
      expect.soft(r.video.width, `${r.from} sees the shared screen at a readable size`).toBeGreaterThanOrEqual(1280);
      expect.soft(r.video.fps, `${r.from} receives shared screen frames`).toBeGreaterThan(0);
    }
  } finally {
    await call.close(test.info());
  }
});
