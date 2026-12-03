// Checks the site's browser safety rule does not block anything MoreInLaw needs: sign-in, the
// dashboard, chat, profile pictures, the call room and "Download as Word". This runs when someone
// changes that rule in caddy/routes.caddy; if it fails, users would see blank pages, a dead chat,
// a silent call or no export.
//
// The rule is only sent by Caddy, never by `npm run dev`, whose own inline scripts it would
// block. So this serves a production build (`npx vite build` first) itself, under the dev
// server's address so the backend's CORS list still accepts it, and adds the rule exactly as
// routes.caddy writes it: real files for paths that exist, index.html for every other path.
import { existsSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { e2eEnv } from "./support/env";
import { loginWithNsec } from "./support/login";

const DIST = fileURLToPath(new URL("../dist/", import.meta.url));
const CADDY = fileURLToPath(new URL("../caddy/routes.caddy", import.meta.url));
const WORD_HARNESS = "/__word-harness.html";

interface Violation {
  page: string;
  directive: string;
  blocked: string;
  sourceFile: string;
  line: number;
  column: number;
}

function cspFromCaddy(): string {
  const match = readFileSync(CADDY, "utf8").match(/header\s+Content-Security-Policy\s+`([^`]+)`/);
  if (!match) throw new Error("routes.caddy sets no Content-Security-Policy");
  return match[1];
}

async function serveWithCsp(page: Page, origin: string, csp: string): Promise<void> {
  const withCsp = { "content-type": "text/html", "content-security-policy": csp };
  await page.route(`${origin}/**`, async (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === WORD_HARNESS) {
      return route.fulfill({
        headers: withCsp,
        body: `<!doctype html><meta charset="utf-8"><script type="module" src="/e2e/support/word-harness.ts"></script>`,
      });
    }
    // The Word harness's modules come from the dev server; the rule rides on the page only.
    if (/^\/(e2e|src|node_modules|@id|@fs|@vite)\//.test(path)) return route.continue();
    const file = DIST + path.replace(/^\/+/, "");
    if (path !== "/" && existsSync(file) && statSync(file).isFile()) {
      return route.fulfill({ path: file });
    }
    // Caddy 404s a missing build asset rather than serving the app shell as a script.
    if (path.startsWith("/assets/")) return route.fulfill({ status: 404 });
    return route.fulfill({ path: `${DIST}index.html`, headers: withCsp });
  });
}

/**
 * The one block this rule is known to cause, and it is harmless. `docx` (pulled in by
 * quill-to-word for "Download as Word") probes for the global object with
 * `Function("return this")` inside a try/catch and falls back to `window` when the rule refuses
 * it (node_modules/docx/build/index.js:166). Matched by the code at the reported position, so any
 * other blocked eval still fails the test.
 */
async function isDocxGlobalProbe(page: Page, v: Violation): Promise<boolean> {
  if (v.directive !== "script-src" || v.blocked !== "eval" || !v.sourceFile) return false;
  // Build files are read from dist/: page.request bypasses page.route, so fetching them would
  // reach the dev server, which has no /assets/.
  const path = new URL(v.sourceFile).pathname;
  const built = DIST + path.replace(/^\/+/, "");
  let source: string;
  if (path.startsWith("/assets/") && existsSync(built)) {
    source = readFileSync(built, "utf8");
  } else {
    const res = await page.request.get(v.sourceFile);
    if (!res.ok()) return false;
    source = await res.text();
  }
  const line = source.split("\n")[v.line - 1] ?? "";
  const near = line.slice(Math.max(0, v.column - 120), v.column + 120);
  return /Function\(\s*["'`]return this["'`]\s*\)/.test(near);
}

async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  const consoleHits: string[] = [];
  page.on("console", (m) => {
    // The event below carries the detail; this catches a block the event misses.
    if (/Content Security Policy/i.test(m.text()) && !/eval/i.test(m.text())) {
      consoleHits.push(`[console] ${m.text()}`);
    }
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      const w = window as unknown as { __csp?: unknown[] };
      (w.__csp ??= []).push({
        page: location.pathname,
        directive: e.effectiveDirective,
        blocked: e.blockedURI || "inline",
        sourceFile: e.sourceFile,
        line: e.lineNumber,
        column: e.columnNumber,
      });
    });
  });
  const unexplained: string[] = [];
  return async () => {
    const found = await page.evaluate(
      () => ((window as unknown as { __csp?: unknown[] }).__csp ?? []).splice(0),
    );
    for (const v of found as Violation[]) {
      if (!(await isDocxGlobalProbe(page, v))) {
        unexplained.push(`${v.page}: ${v.directive} blocked ${v.blocked} (${v.sourceFile}:${v.line}:${v.column})`);
      }
    }
    return [...unexplained, ...consoleHits];
  };
}

test.use({
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      // A page fulfilled by page.route counts as public to Chrome, which then refuses its calls
      // to the dev backend on the LAN. Production is same-origin and never meets this check.
      "--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights",
    ],
  },
  permissions: ["camera", "microphone", "geolocation"],
});

test("the safety rule blocks nothing the lawyer's pages need", async ({ page, baseURL }) => {
  test.skip(!existsSync(`${DIST}index.html`), "no production build: run npx vite build first");
  test.setTimeout(180_000);
  const env = e2eEnv();
  const collect = await watchViolations(page);
  await serveWithCsp(page, new URL(baseURL!).origin, cspFromCaddy());
  // A refused audio worklet raises no violation event in the page, so the call's own log line
  // is the only proof noise cancellation survived the rule. It once did not: Vite inlined the
  // worklets as data: URLs, which script-src rightly refuses.
  const audioLog: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("[audio-dsp]")) audioLog.push(m.text());
  });

  await loginWithNsec(page, env.lawyerNsec);
  await page.waitForTimeout(3_000);
  await collect();

  // `?role=admin` is how the dashboard's "Open room" enters the call; without it the room
  // treats the visitor as a client and sends a lawyer back to the dashboard.
  for (const path of [
    "/admin/dashboard",
    "/admin/messages",
    "/admin/profile",
    `/session/${env.lawyerId}?role=admin`,
  ]) {
    await page.goto(path);
    // Long enough for the chat engine's WASM and the call's audio worklets to load.
    await page.waitForTimeout(10_000);
    await collect();
  }
  expect(new URL(page.url()).pathname).toBe(`/session/${env.lawyerId}`);
  await page.screenshot({ path: "test-results/csp-smoke-room.png" });
  const failures = audioLog.filter((l) => /FAILED|pipeline degraded/.test(l));
  expect(failures, failures.join("\n")).toEqual([]);
  expect(audioLog.some((l) => l.includes("pipeline ready"))).toBe(true);

  const violations = await collect();
  expect(violations, violations.join("\n")).toEqual([]);
});

test("Download as Word still produces a file under the safety rule", async ({ page, baseURL }) => {
  const collect = await watchViolations(page);
  await serveWithCsp(page, new URL(baseURL!).origin, cspFromCaddy());

  await page.goto(WORD_HARNESS);
  await page.waitForFunction(() => "__runWordHarness" in window);
  const result = await page.evaluate(() =>
    (window as unknown as { __runWordHarness: () => Promise<{ size: number; zipMagic: boolean }> })
      .__runWordHarness(),
  );

  expect(result.zipMagic).toBe(true);
  expect(result.size).toBeGreaterThan(1_000);
  const violations = await collect();
  expect(violations, violations.join("\n")).toEqual([]);
});
