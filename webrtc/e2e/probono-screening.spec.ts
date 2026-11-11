// Walks the pro-bono screening flow as a real client and lawyer: the client fills the
// declaration and uploads a certificate, the lawyer approves it, the client sees it approved.
// The upload goes to the real Cloud Storage bucket unless E2E_MOCK_STORAGE=1, so a bucket that
// refuses this page's address fails here. This runs when someone reports that submitting a
// certificate fails, or after a change to the screening form or the lawyer queue.
import { expect, test, type Page } from "@playwright/test";
import { e2eEnv, type E2eEnv } from "./support/env";
import { loginWithNsec } from "./support/login";
import { maybeMockStorage, watchStoragePut } from "./support/storage";

const CLIENT_FORM = "/screening/certificate-indigency";

// 1x1 transparent PNG: small enough to upload in well under a second.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

let env: E2eEnv;
let tag: string;
let submissionId: string;
let deniedId: string;

test.beforeAll(() => {
  env = e2eEnv();
  tag = `e2e-${Date.now()}`;
});

async function pickLawyer(page: Page) {
  await page.getByRole("combobox", { name: /Assign to Lawyer/ }).click();
  await page.locator(`li[data-value="${env.lawyerId}"]`).click();
}

async function attachCertificate(page: Page) {
  await page
    .locator('input[type="file"][accept="image/png,image/jpeg"]')
    .setInputFiles({ name: "certificate.png", mimeType: "image/png", buffer: PNG });
}

async function fillDeclarationText(page: Page) {
  await page.getByLabel(/^City/).fill("Quezon City");
  await page.getByLabel(/^Full name/).fill("E2E Test Client");
  await page.getByLabel(/^Residence/).fill("1 Test Street, Quezon City");
  await page.getByLabel(/^Contact no\./).fill("09170000000");
  await page.getByLabel(/^Source\/s of income/).fill("Odd jobs");
  await page.getByLabel(/^Combined monthly family income/).fill("5000");
  await page.getByLabel(/^Legal aid sought/).fill("Help with a tenancy dispute");
  await page.getByLabel(/^Explain your circumstances/).fill(`Test submission ${tag}`);
}

async function fillDeclaration(page: Page) {
  await fillDeclarationText(page);
  await page.getByRole("checkbox").first().check();
}

/** Signs in as the client, submits a complete request and returns its id, shown as pending. */
async function submitCertificate(page: Page): Promise<string> {
  await maybeMockStorage(page, env.mockStorage);
  await loginWithNsec(page, env.clientNsec);
  await page.goto(CLIENT_FORM);

  await fillDeclaration(page);
  await attachCertificate(page);
  await pickLawyer(page);
  await page.getByLabel("Notes for reviewer (optional)").fill(tag);

  const upload = watchStoragePut(page, new URL(env.baseUrl).origin);
  await page.getByRole("button", { name: "Submit for Screening" }).click();
  expect(await upload).toBe(200);

  await expect(page.getByText("Certificate submitted. Status is now Pending review.")).toBeVisible();
  // The new submission is prepended, so the first card is this run's.
  const firstCard = page.getByText(/^Submission #\d+$/).first();
  const id = /#(\d+)/.exec((await firstCard.textContent()) ?? "")?.[1] ?? "";
  expect(id).not.toBe("");
  await expect(firstCard.locator("xpath=..").getByText("pending", { exact: true })).toBeVisible();
  return id;
}

test.describe.serial("pro-bono screening", () => {
  test("an incomplete declaration is refused before anything is sent", async ({ page }) => {
    await maybeMockStorage(page, env.mockStorage);
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/screening/submissions")) sent.push(request.url());
    });

    await loginWithNsec(page, env.clientNsec);
    await page.goto(CLIENT_FORM);
    await attachCertificate(page);
    await pickLawyer(page);
    await page.getByRole("button", { name: "Submit for Screening" }).click();

    // The text fields are `required`, so the browser stops a blank form itself and the app's own
    // "still needs" message never runs for them.
    const cityMissing = await page.getByLabel(/^City/).evaluate((el) => (el as HTMLInputElement).validity.valueMissing);
    expect(cityMissing).toBe(true);

    // Only the grounds checkboxes have no browser check, so that is where the app's message shows.
    await fillDeclarationText(page);
    await page.getByRole("button", { name: "Submit for Screening" }).click();
    await expect(page.getByText(/Your declaration still needs:.*at least one ground in section 3/)).toBeVisible();
    expect(sent).toEqual([]);
  });

  test("client submits a certificate and it is pending", async ({ page }) => {
    submissionId = await submitCertificate(page);
  });

  test("lawyer approves the request", async ({ page }) => {
    expect(submissionId, "the previous test did not produce a submission").toBeTruthy();
    await loginWithNsec(page, env.lawyerNsec);

    // Approving claims one of the lawyer's monthly codes; make one the way a lawyer would.
    const now = new Date();
    await page.goto("/admin/gain");
    await page.getByLabel("Note (optional)").fill("e2e");
    await page.getByRole("button", { name: `Generate Code for ${MONTHS[now.getMonth()]} ${now.getFullYear()}` }).click();
    await expect(page.getByText(/Code generated for/)).toBeVisible();

    await page.goto("/lawyer/screening");
    await page.getByRole("button", { name: `Approve request #${submissionId}` }).first().click();
    await page.getByRole("button", { name: "Approve", exact: true }).click();
    await expect(page.getByText("Request approved successfully.")).toBeVisible();
  });

  test("client sees the request approved", async ({ page }) => {
    expect(submissionId, "the previous tests did not produce a submission").toBeTruthy();
    await loginWithNsec(page, env.clientNsec);
    await page.goto(CLIENT_FORM);

    const card = page.getByText(`Submission #${submissionId}`, { exact: true }).locator("xpath=../..");
    await expect(card.getByText("approved", { exact: true })).toBeVisible();
  });

  // Deny goes through the same endpoint as Approve but not the same checks: no badge, no code claimed.
  test("client submits a second request for the lawyer to deny", async ({ page }) => {
    deniedId = await submitCertificate(page);
    expect(deniedId).not.toBe(submissionId);
  });

  test("lawyer denies the second request", async ({ page }) => {
    expect(deniedId, "the previous test did not produce a submission").toBeTruthy();
    await loginWithNsec(page, env.lawyerNsec);
    await page.goto("/lawyer/screening");
    await page.getByRole("button", { name: `Deny request #${deniedId}` }).first().click();
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    await expect(page.getByText("Request rejected successfully.")).toBeVisible();
  });

  test("client sees the second request rejected", async ({ page }) => {
    expect(deniedId, "the previous tests did not produce a submission").toBeTruthy();
    await loginWithNsec(page, env.clientNsec);
    await page.goto(CLIENT_FORM);

    const card = page.getByText(`Submission #${deniedId}`, { exact: true }).locator("xpath=../..");
    await expect(card.getByText("rejected", { exact: true })).toBeVisible();
  });
});
