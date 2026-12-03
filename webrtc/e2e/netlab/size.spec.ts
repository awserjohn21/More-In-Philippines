// Calls of 3 and 5 people (a room holds at most 5) where everyone is behind a strict router, so
// every call between homes goes through our relay, with the lawyer sharing the screen. Shows
// whether the relay's per-person limit cuts someone off and where one laptop's CPU runs out.
// Reports only; fails on nothing yet. This runs in the network lab after calibration.
import { test } from "@playwright/test";
import { startCall } from "./support/call";
import { HOMES, coturnLog, resetRouters, setRouterMode, type BotId } from "./support/lab";
import { collectPairStats } from "./support/stats";
import { pairTable } from "./support/verdict";

const SIZES: BotId[][] = [
  ["h1a", "h2a", "h3a"],
  ["h1a", "h2a", "h3a", "h4a", "h5a"],
];

for (const bots of SIZES) {
  test(`${bots.length} people, all relayed, with a shared screen`, async () => {
    await resetRouters();
    for (const home of HOMES) await setRouterMode(home, "strict");
    const since = new Date().toISOString();
    const call = await startCall(bots, test.info());
    const report: string[] = [];
    try {
      await call.lawyer.page.waitForTimeout(25_000);
      await call.shareScreen(bots[0]);
      await call.lawyer.page.waitForTimeout(15_000);
      const rows = await collectPairStats(call, 30_000);
      const connected = rows.filter((r) => r.path !== "none").length;
      report.push(`Connected directions: ${connected} of ${rows.length}\n`, pairTable(rows, `${bots.length} people, all relayed`));
      const log = await coturnLog(since);
      const refusals = log.split("\n").filter((l) => /quota|error 486|Allocation Quota|cannot allocate/i.test(l));
      report.push(
        `### Relay refusals\n\n${refusals.length === 0 ? "None in the relay's log." : "```\n" + refusals.slice(0, 40).join("\n") + "\n```"}\n`,
      );
    } finally {
      await test.info().attach(`size-${bots.length}.md`, { body: report.join("\n"), contentType: "text/markdown" });
      await call.close(test.info());
      await resetRouters();
    }
  });
}
