// The page head is what Google and link previews read, and the tab icon and search-result icon
// must come from one set. This reads the files because none of it runs in the app: a dropped tag,
// a stale icon link or a manifest pointing at a deleted image would only show up after deploy.
import { existsSync, readFileSync } from "fs";
import { resolve } from "path";

const root = resolve(__dirname, "../../..");
const html = readFileSync(resolve(root, "index.html"), "utf8");
const manifest = JSON.parse(readFileSync(resolve(root, "public/manifest.json"), "utf8"));
const faviconSvg = readFileSync(resolve(root, "public/icons/favicon.svg"), "utf8");

const TITLE = "MoreInLaw - Philippines' virtual legal counsel";
const DESCRIPTION =
  "MoreInLaw Philippines (MoreInPhilippines) lets you book a lawyer, meet by private video consultations, secure chat and shared documents with your lawyer.";

const meta = (attr: "name" | "property", key: string) => {
  const m = html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`));
  return m?.[1];
};

describe("index.html head", () => {
  it("has the branded title and description", () => {
    expect(html).toContain(`<title>${TITLE}</title>`);
    expect(meta("name", "description")).toBe(DESCRIPTION);
  });

  it("declares og and twitter tags", () => {
    expect(meta("property", "og:title")).toBe(TITLE);
    expect(meta("property", "og:description")).toBe(DESCRIPTION);
    expect(meta("property", "og:type")).toBe("website");
    expect(meta("property", "og:url")).toMatch(/^%VITE_SITE_URL%\//);
    expect(meta("property", "og:image")).toMatch(/^%VITE_SITE_URL%\/icons\/android-chrome-512x512\.png$/);
    expect(meta("name", "twitter:card")).toBe("summary");
    expect(meta("name", "twitter:title")).toBe(TITLE);
    expect(meta("name", "twitter:description")).toBe(DESCRIPTION);
    expect(meta("name", "twitter:image")).toMatch(/^%VITE_SITE_URL%\//);
  });

  it("has a canonical link", () => {
    expect(html).toContain('<link rel="canonical" href="%VITE_SITE_URL%/" />');
  });

  it("declares one icon set: svg, ico and a single 180 touch icon", () => {
    // The sized .ico comes first and the SVG last: Chrome takes the last usable icon, and an
    // unsized "alternate icon" .ico was beating the SVG, so the tab never switched to white.
    // ?v bumps the URL because browsers keep favicons in a cache a normal refresh does not clear.
    const svg = html.indexOf('rel="icon" type="image/svg+xml" href="/icons/favicon.svg?v=');
    const ico = html.indexOf('rel="icon" href="/icons/favicon.ico?v=');
    expect(ico).toBeGreaterThan(-1);
    expect(svg).toBeGreaterThan(ico);
    const touch = html.match(/rel="apple-touch-icon"[^>]*>/g) ?? [];
    expect(touch).toHaveLength(1);
    expect(touch[0]).toContain('sizes="180x180"');
  });
});

describe("manifest.json", () => {
  it("uses the brand name and icons that exist on disk", () => {
    expect(manifest.name).toBe("MoreInLaw");
    expect(manifest.short_name).toBe("MoreInLaw");
    expect(manifest.description).toBe(DESCRIPTION);
    expect(manifest.icons.length).toBeGreaterThan(0);
    for (const icon of manifest.icons) {
      expect(existsSync(resolve(root, "public", icon.src.replace(/^\//, "")))).toBe(true);
    }
  });
});

describe("favicon.svg", () => {
  it("is transparent and switches to white in dark mode", () => {
    expect(faviconSvg).toContain("prefers-color-scheme: dark");
    expect(faviconSvg).not.toMatch(/<rect/);
  });
});
