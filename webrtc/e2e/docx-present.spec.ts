// Proves a presented Word file cannot run code hidden inside it, in a real browser (audit H-03).
// This runs when someone checks the Word file fix; it needs `npm run dev` and no login. If it
// fails, a file presented in a call could take over the accounts of everyone watching.
import { expect, test } from "@playwright/test";
import type { DocxHarnessResult, DocxMode } from "./support/docx-harness";

declare global {
  interface Window {
    __runDocxHarness: (mode: DocxMode) => Promise<DocxHarnessResult>;
    __h03?: string;
    __h03link?: string;
  }
}

test.beforeEach(async ({ page }) => {
  await page.goto("/e2e/support/docx-harness.html");
  await page.waitForFunction(() => "__runDocxHarness" in window);
});

test("control: the hostile file does run script with the library defaults", async ({ page }) => {
  // Without this the next test could pass on a fixture that never worked.
  const result = await page.evaluate(() => window.__runDocxHarness("library-defaults"));
  expect(await page.evaluate(() => window.__h03)).toBe("ran");
  expect(result.iframes).toBe(1);
  expect(result.scriptLinks).toBe(1);
});

test("presented file runs no script and keeps no script link", async ({ page }) => {
  const result = await page.evaluate(() => window.__runDocxHarness("safe"));
  expect(result.text).toContain("Lease agreement");
  expect(result.text).toContain("Click to sign");
  expect(result.iframes).toBe(0);
  expect(result.scriptLinks).toBe(0);
  expect(await page.evaluate(() => window.__h03)).toBeUndefined();

  await page.getByText("Click to sign").click();
  expect(await page.evaluate(() => window.__h03link)).toBeUndefined();
});
