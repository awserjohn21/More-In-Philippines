// Signs a test account in through the real login page, so the tests run as a user would.
// If the key is wrong or the dev server is down, the wait for the page to leave /login times
// out. This runs at the start of every test that needs a signed-in client or lawyer.
import type { Page } from "@playwright/test";

export async function loginWithNsec(page: Page, nsec: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Secret Key (nsec)").fill(nsec);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}
