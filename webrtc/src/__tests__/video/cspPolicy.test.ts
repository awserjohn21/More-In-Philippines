// The site's browser safety rule must block script that sneaks into a page, while still letting
// the MoreInLaw app show the site. If this fails, an injected script could run, or the app's
// portal could open blank.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_ORIGINS } from "../../components/Auth/milBridge";

function policy(): Map<string, string[]> {
  const caddy = readFileSync(join(__dirname, "../../../caddy/routes.caddy"), "utf8");
  const match = caddy.match(/header\s+Content-Security-Policy\s+`([^`]+)`/);
  if (!match) throw new Error("routes.caddy sets no Content-Security-Policy");
  const directives = new Map<string, string[]>();
  for (const raw of match[1].split(";")) {
    const [name, ...sources] = raw.trim().split(/\s+/);
    if (name) directives.set(name, sources);
  }
  return directives;
}

describe("Content-Security-Policy in routes.caddy", () => {
  it("script-src allows no inline script or eval", () => {
    const script = policy().get("script-src");
    expect(script).toBeDefined();
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).not.toContain("'unsafe-eval'");
    expect(script!.some((s) => s.endsWith(":") || s === "*")).toBe(false);
  });

  it("frame-ancestors is exactly 'self' plus the MoreInLaw app origins", () => {
    const ancestors = policy().get("frame-ancestors") ?? [];
    expect(new Set(ancestors)).toEqual(new Set(["'self'", ...APP_ORIGINS]));
  });

  it("object-src and base-uri are restricted", () => {
    const p = policy();
    for (const name of ["object-src", "base-uri", "default-src"]) {
      const sources = p.get(name);
      expect(sources).toBeDefined();
      expect(sources).not.toContain("*");
      expect(sources).not.toContain("https:");
    }
  });
});
