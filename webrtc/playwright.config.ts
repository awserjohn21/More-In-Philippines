// Settings for the browser tests in e2e/, which drive the running dev app. They are run by
// hand with `npm run e2e` after `npm run dev`; there is deliberately no webServer block,
// because the dev command starts five processes including the backend.
import { defineConfig, devices } from "@playwright/test";
import { e2eBaseUrl } from "./e2e/support/env";

export default defineConfig({
  testDir: "./e2e",
  // The network lab has its own config (playwright.netlab.config.ts) and needs the lab running.
  testIgnore: "netlab/**",
  // One shared client and lawyer account: two runs interleaving would approve each other's requests.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: e2eBaseUrl(),
    // The dev server uses a mkcert certificate that Playwright's bundled Chromium does not trust.
    ignoreHTTPSErrors: true,
    // Manila: the form records whether the client is in the Philippines, and a refused or
    // missing location would be saved as "not checked".
    geolocation: { latitude: 14.5995, longitude: 120.9842 },
    permissions: ["geolocation"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
