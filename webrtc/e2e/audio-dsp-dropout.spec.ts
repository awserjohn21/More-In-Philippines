// Measures how much speech the call's microphone chain mutes, at a normal, a quiet and a
// distant speaking volume, which is what users hear as "audio keeps cutting out". This runs
// when someone investigates audio dropouts or changes noise cancellation. It reports the
// numbers and does not fail on them yet; it needs `npm run dev` and a speech clip.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { HarnessResult } from "./support/dsp-harness";

const WAV =
  process.env.E2E_SPEECH_WAV || fileURLToPath(new URL("./.audio/speech.wav", import.meta.url));
const CANDIDATES = (process.env.E2E_GATE_CANDIDATES || "current").split(",");

// Headless Chromium otherwise starts every AudioContext suspended and the clip never plays.
test.use({ launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] } });

test("mic chain: speech muted at normal, quiet and distant volume", async ({ page }) => {
  test.skip(!existsSync(WAV), "no speech clip: run bash e2e/support/make-speech-fixture.sh");
  test.setTimeout(CANDIDATES.length * 120_000 + 60_000);

  await page.route("**/__speech.wav", (route) =>
    route.fulfill({ body: readFileSync(WAV), contentType: "audio/wav" }),
  );
  page.on("console", (m) => {
    if (m.type() === "error") console.log(`[page] ${m.text()}`);
  });
  await page.goto("/e2e/support/dsp-harness.html");
  await page.waitForFunction(() => "__runDspHarness" in window);

  const results = await page.evaluate(
    (candidates) =>
      (window as unknown as {
        __runDspHarness: (o: { wavUrl: string; levelsDb: number[]; candidates: string[] }) => Promise<HarnessResult[]>;
      }).__runDspHarness({ wavUrl: "/__speech.wav", levelsDb: [0, -10, -20], candidates }),
    CANDIDATES,
  );

  console.log(JSON.stringify(results, null, 2));
  await test.info().attach("results.json", { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  expect(results.filter((r) => r.candidate !== "eq-only").every((r) => r.rnnoise === "active")).toBe(true);
});
