// How a two-person call holds up when one person's internet is slow, lossy or briefly drops, and
// how long it takes to recover after a 10-second outage. Reports grades only and fails on nothing
// yet: thresholds come from these first readings. This runs in the network lab after calibration.
import { expect, test } from "@playwright/test";
import { startCall } from "./support/call";
import { clearImpair, impair, resetRouters } from "./support/lab";
import { collectPairStats, type PairStats } from "./support/stats";
import { pairTable } from "./support/verdict";

// Each is applied to the guest's connection in both directions, so "delay 75ms" adds 150 ms round trip.
const PROFILES: { name: string; netem: string | null }[] = [
  { name: "clean", netem: null },
  { name: "150 ms round trip, 30 ms jitter", netem: "delay 75ms 15ms" },
  { name: "2% packet loss", netem: "loss 2%" },
  { name: "5% packet loss", netem: "loss 5%" },
  { name: "10% packet loss", netem: "loss 10%" },
  { name: "500 kbit/s each way", netem: "rate 500kbit" },
];

test("one person's bad connection: quality at each impairment and recovery after an outage", async () => {
  await resetRouters();
  const call = await startCall(["h2a", "h3a"], test.info());
  const tables: string[] = [];
  try {
    await call.lawyer.page.waitForTimeout(20_000);
    for (const profile of PROFILES) {
      if (profile.netem) await impair("h3", profile.netem);
      else await clearImpair("h3");
      await call.lawyer.page.waitForTimeout(10_000);
      tables.push(pairTable(await collectPairStats(call, 20_000), profile.name));
    }
    await clearImpair("h3");

    // Outage: everything from and to the guest is lost for 10 s, then the line comes back.
    await call.lawyer.page.waitForTimeout(10_000);
    await impair("h3", "loss 100%");
    await call.lawyer.page.waitForTimeout(10_000);
    await clearImpair("h3");
    const restoredAt = Date.now();
    let recoveredAfterMs: number | null = null;
    let last: PairStats[] = [];
    while (Date.now() - restoredAt < 60_000) {
      last = await collectPairStats(call, 2_000);
      if (last.every((r) => r.path !== "none" && r.audio.packetsIn > 0 && r.video.bytesIn > 0)) {
        recoveredAfterMs = Date.now() - restoredAt;
        break;
      }
    }
    tables.push(
      `### 10-second outage\n\nRecovered: ${recoveredAfterMs === null ? "**no, not within 60 s**" : `after ${(recoveredAfterMs / 1000).toFixed(1)} s`}\n`,
      pairTable(last, "Right after recovery"),
    );
  } finally {
    await clearImpair("h3").catch(() => undefined);
    await test.info().attach("impairment.md", { body: tables.join("\n"), contentType: "text/markdown" });
    await call.close(test.info());
  }
  expect(tables.length).toBeGreaterThan(0);
});
