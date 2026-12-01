import BalanceIcon from "@mui/icons-material/Balance";
import { lightTheme, darkTheme, applyBranding } from "../../theme";
import {
  iconInk,
  isHardToSee,
  isMostlyTransparent,
  resolveIconBg,
  resolveIconInk,
  resolveTileInk,
  resolveTileBg,
  TILE_BG_TOKENS,
  TILE_INK_CHOICES,
  ICON_INK_TOKENS,
  builtInIconSvg,
} from "../../components/Utils/brandIcon";

const rgba = (pixels: Array<[number, number, number, number]>) =>
  new Uint8ClampedArray(pixels.flat());

describe("iconInk", () => {
  it("is white on dark grounds and black on light ones", () => {
    expect(iconInk("#000000")).toBe("#ffffff");
    expect(iconInk("#ffffff")).toBe("#000000");
    expect(iconInk("#1f6f78")).toBe("#ffffff");
    expect(iconInk("#f1e9d2")).toBe("#000000");
  });
});

describe("resolveIconBg", () => {
  const branded = applyBranding(lightTheme, {
    accent_color: "#1f6f78",
    sidebar_color: "#112233",
    highlight_color: "#445566",
  });

  it("maps each palette token to the Host's branded colour", () => {
    expect(resolveIconBg("accent", branded)).toBe("#1f6f78");
    expect(resolveIconBg("sidebar", branded)).toBe("#112233");
    expect(resolveIconBg("highlight", branded)).toBe("#445566");
  });

  it("offers black and white whatever the palette is", () => {
    expect(resolveIconBg("black", branded)).toBe("#000000");
    expect(resolveIconBg("white", branded)).toBe("#ffffff");
  });

  it("treats no choice as the accent", () => {
    expect(resolveIconBg(null, branded)).toBe("#1f6f78");
  });

  it("lists the eight tile background tokens the server accepts", () => {
    expect([...TILE_BG_TOKENS]).toEqual([
      "accent", "sidebar", "highlight", "accent_dark", "sidebar_dark", "highlight_dark", "black", "white",
    ]);
  });

  // The server draws the relay and watermark copy with its own copy of these defaults
  // (`resolve_icon_bg` in brand_icon.rs). If a theme colour changes here and not there, a relay
  // would show a different tile than the app.
  it("matches the built-in colours the server falls back to", () => {
    const serverDefaults = {
      light: { accent: "#8c5c46", sidebar: "#102d37", highlight: "#a9752a" },
      dark: { accent: "#f1e9d2", sidebar: "#0a181d", highlight: "#c9a24a" },
    } as const;
    for (const [mode, theme] of [["light", lightTheme], ["dark", darkTheme]] as const) {
      for (const token of ["accent", "sidebar", "highlight"] as const) {
        expect(resolveIconBg(token, theme).toLowerCase()).toBe(serverDefaults[mode][token]);
      }
    }
  });
});

describe("resolveIconInk", () => {
  const branded = applyBranding(lightTheme, {
    accent_color: "#1f6f78",
    sidebar_color: "#112233",
    highlight_color: "#445566",
  });

  it("is white or black by contrast when nothing was chosen or the choice is automatic", () => {
    expect(resolveIconInk(null, "#1f6f78", branded)).toBe("#ffffff");
    expect(resolveIconInk("auto", "#f1e9d2", branded)).toBe("#000000");
  });

  it("reads a palette choice from the branded theme", () => {
    expect(resolveIconInk("accent", "#ffffff", branded)).toBe("#1f6f78");
    expect(resolveIconInk("sidebar", "#ffffff", branded)).toBe("#112233");
    expect(resolveIconInk("highlight", "#ffffff", branded)).toBe("#445566");
    expect(resolveIconInk("black", "#ffffff", branded)).toBe("#000000");
    expect(resolveIconInk("white", "#000000", branded)).toBe("#ffffff");
  });

  it("lists the six tokens the server accepts", () => {
    expect([...ICON_INK_TOKENS]).toEqual(["auto", "accent", "sidebar", "highlight", "black", "white"]);
  });
});

describe("resolveTileBg", () => {
  const brandedLight = applyBranding(lightTheme, { accent_color: "#1f6f78" });
  const brandedDark = applyBranding(darkTheme, { accent_color: "#1f6f78" });

  it("reads a dark-mode shade from the dark theme and everything else from the light one", () => {
    const at = (t: Parameters<typeof resolveTileBg>[0]) => resolveTileBg(t, lightTheme, darkTheme).toLowerCase();
    expect(at("accent")).toBe("#8c5c46");
    expect(at("accent_dark")).toBe("#f1e9d2");
    expect(at("sidebar_dark")).toBe("#0a181d");
    expect(at("highlight_dark")).toBe("#c9a24a");
    expect(at(null)).toBe("#8c5c46");
    expect(at("black")).toBe("#000000");
    expect(at("white")).toBe("#ffffff");
  });

  it("is the Host's own colour in both themes when they set one", () => {
    expect(resolveTileBg("accent", brandedLight, brandedDark)).toBe("#1f6f78");
    expect(resolveTileBg("accent_dark", brandedLight, brandedDark)).toBe("#1f6f78");
  });
});

describe("resolveTileInk", () => {
  const branded = applyBranding(lightTheme, { accent_color: "#1f6f78" });

  it("picks one of the Host's two icon colours", () => {
    expect(resolveTileInk("light", "black", "white", "#ffffff", branded)).toBe("#000000");
    expect(resolveTileInk("dark", "black", "white", "#102d37", branded)).toBe("#ffffff");
  });

  it("is the dark-surface colour when nothing was chosen", () => {
    expect(resolveTileInk(null, "black", "accent", "#ffffff", branded)).toBe("#1f6f78");
  });

  it("is white or black against the tile when the chosen colour is automatic or unset", () => {
    expect(resolveTileInk("light", null, null, "#ffffff", branded)).toBe("#000000");
    expect(resolveTileInk("dark", "black", "auto", "#102d37", branded)).toBe("#ffffff");
  });

  it("lists the two choices the server accepts", () => {
    expect([...TILE_INK_CHOICES]).toEqual(["light", "dark"]);
  });
});

describe("isHardToSee", () => {
  it("flags an icon the same colour as its tile", () => {
    expect(isHardToSee("#1f6f78", "#1f6f78")).toBe(true);
  });

  it("flags a pale icon on a pale tile", () => {
    expect(isHardToSee("#ffffff", "#f1e9d2")).toBe(true);
  });

  it("accepts a clear pairing", () => {
    expect(isHardToSee("#000000", "#ffffff")).toBe(false);
    expect(isHardToSee("#1f6f78", "#ffffff")).toBe(false);
  });
});

describe("isMostlyTransparent", () => {
  it("accepts an icon on a clear canvas", () => {
    const clear: [number, number, number, number] = [0, 0, 0, 0];
    const ink: [number, number, number, number] = [255, 255, 255, 255];
    expect(isMostlyTransparent(rgba([ink, clear, clear, clear]))).toBe(true);
  });

  it("refuses a picture with no clear background", () => {
    const solid: [number, number, number, number] = [200, 10, 10, 255];
    expect(isMostlyTransparent(rgba([solid, solid, solid, solid]))).toBe(false);
  });

  it("counts only fully clear pixels, so a faint wash does not pass as transparent", () => {
    const faint: [number, number, number, number] = [255, 255, 255, 12];
    expect(isMostlyTransparent(rgba([faint, faint, faint, faint]))).toBe(false);
  });

  it("refuses an empty image", () => {
    expect(isMostlyTransparent(new Uint8ClampedArray(0))).toBe(false);
  });
});

describe("builtInIconSvg", () => {
  it("is a standalone white SVG of the icon's shape, which an <img> can load", async () => {
    const svg = await builtInIconSvg(BalanceIcon);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 24 24" fill="#ffffff">/);
    expect(svg).toContain("<path");
    expect(svg).not.toContain("currentColor");
    expect(svg.match(/<svg/g)).toHaveLength(1);
  });
});
