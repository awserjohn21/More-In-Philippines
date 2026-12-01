// Settings for the video-call network lab tests in e2e/netlab/, which drive bot browsers inside the
// lab's pretend homes. Run with `npm run netlab` once `e2e/netlab/up.sh` has started the lab; see
// docs/testing/netlab.md. Calibration runs first: if a router is not what it claims, no call is run.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/netlab",
  outputDir: "./netlab-results",
  // One lab, one set of routers: two tests changing them at once would measure each other.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 15 * 60_000,
  reporter: [["list"], ["html", { open: "never", outputFolder: "netlab-report" }]],
  projects: [
    { name: "calibrate", testMatch: /(calibrate|verdict)\.spec\.ts/ },
    { name: "calls", testMatch: /(mixed-mesh|strict-443|impairment|size)\.spec\.ts/, dependencies: ["calibrate"] },
  ],
});
