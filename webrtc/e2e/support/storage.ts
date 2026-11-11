// Watches, and optionally fakes, the browser's upload to Google Cloud Storage.
// A refused upload (the bucket does not allow this page's address) shows up only as a failed
// request with no status, so it is turned into a message that says so. A faked upload skips
// that CORS check, which is the very thing a real upload tests. This runs around every test
// that submits a certificate.
import type { Page, Request } from "@playwright/test";

const STORAGE_HOST = "https://storage.googleapis.com/";

const isStoragePut = (request: Request) =>
  request.url().startsWith(STORAGE_HOST) && request.method() === "PUT";

export async function maybeMockStorage(page: Page, mock: boolean): Promise<void> {
  if (!mock) return;
  await page.route(`${STORAGE_HOST}**`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" } })
      : route.continue(),
  );
}

/**
 * Resolves with the status of the first upload PUT; rejects if it never reaches the bucket.
 * Start it before the click that triggers the upload, and await it after.
 */
export function watchStoragePut(page: Page, origin: string, timeoutMs = 60_000): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => done(() => reject(new Error("No upload to Cloud Storage was attempted"))), timeoutMs);
    const onResponse = (response: { request(): Request; status(): number }) => {
      if (isStoragePut(response.request())) done(() => resolve(response.status()));
    };
    const onFailed = (request: Request) => {
      if (!isStoragePut(request)) return;
      const bucketUrl = request.url().split("?")[0];
      done(() =>
        reject(
          new Error(
            `Upload to ${bucketUrl} failed (${request.failure()?.errorText}). ` +
              `Usually the bucket's CORS does not list ${origin}.`,
          ),
        ),
      );
    };
    const done = (settle: () => void) => {
      clearTimeout(timer);
      page.off("response", onResponse);
      page.off("requestfailed", onFailed);
      settle();
    };
    page.on("response", onResponse);
    page.on("requestfailed", onFailed);
  });
}
