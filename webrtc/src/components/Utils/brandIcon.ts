// Helpers for the organization icon: which tile colour and ink an icon gets, and how an uploaded
// SVG or PNG becomes the transparent PNG the server stores. An icon upload refused as "not
// transparent", an SVG that cannot be read, or an icon unreadable on its tile starts here.
// This runs when a Host picks an icon on the Branding page and whenever the app draws the logo.

import { createElement, type ElementType } from "react";
import { getContrastRatio, type Theme } from "@mui/material/styles";

/** The palette colours an icon can be drawn in. The outside logo's tile adds dark-mode shades:
 *  see `TILE_BG_TOKENS`. */
export const ICON_BG_TOKENS = ["accent", "sidebar", "highlight", "black", "white"] as const;
export type IconBgToken = (typeof ICON_BG_TOKENS)[number];

export const ICON_BG_LABELS: Record<IconBgToken, string> = {
  accent: "Accent",
  sidebar: "Sidebar",
  highlight: "Highlight",
  black: "Black",
  white: "White",
};

/** Must match `ICON_INK_TOKENS` on the server. `auto` is white or black by contrast. */
export const ICON_INK_TOKENS = ["auto", "accent", "sidebar", "highlight", "black", "white"] as const;
export type IconInkToken = (typeof ICON_INK_TOKENS)[number];

export const ICON_INK_LABELS: Record<IconInkToken, string> = {
  auto: "Automatic",
  ...ICON_BG_LABELS,
};

const ICON_RENDER_SIZE = 512;
// Same share as `ICON_MIN_TRANSPARENT_SHARE` on the server, which re-checks every save.
const MIN_CLEAR_SHARE = 0.1;
const CHECK_SIZE = 128;

/** Which of the Host's two icon colours the logo outside the app uses. Must match
 *  `validate_tile_ink` on the server. */
export const TILE_INK_CHOICES = ["light", "dark"] as const;
export type TileInkChoice = (typeof TILE_INK_CHOICES)[number];

/** The icon's colour on the outside logo: the light-surface or dark-surface colour the Host set,
 *  the dark-surface one when no choice was made. */
export function resolveTileInk(
  choice: TileInkChoice | null,
  inkLight: IconInkToken | null,
  inkDark: IconInkToken | null,
  bgColor: string,
  theme: Theme,
): string {
  return resolveIconInk(choice === "light" ? inkLight : inkDark, bgColor, theme);
}

/** Below this the icon is hard to pick out of its tile; WCAG asks 3:1 for large graphics. */
export const HARD_TO_SEE_RATIO = 3;

export const BAD_CONTRAST_WARNING =
  "Bad design: the icon is hard to see on this background. You can still save it, but people may not recognise your mark.";

export const SVG_UNREADABLE = "We couldn't read this SVG. Try exporting it again.";
export const ICON_NOT_TRANSPARENT =
  "An icon needs a transparent background. Upload it as an Image instead, or remove the background.";

/** White or black, whichever has the higher WCAG contrast against the tile. A tie goes to white,
 *  as on the server (`ink_for` in brand_icon.rs), so the app and a relay draw the same icon. */
export function iconInk(bgColor: string): "#ffffff" | "#000000" {
  return getContrastRatio(bgColor, "#000000") > getContrastRatio(bgColor, "#ffffff")
    ? "#000000"
    : "#ffffff";
}

/** Reads the branded theme, not the raw palette, so the tile is the colour the app really shows
 *  in that mode. No choice means the accent. */
/** The outside logo's tile colours. A `_dark` token is the dark-mode shade of that palette colour,
 *  which differs from the light one only where the Host left it at the default. Must match
 *  `TILE_BG_TOKENS` in `src-rust/.../structs/host_branding.rs`. */
export const TILE_BG_TOKENS = [
  "accent", "sidebar", "highlight", "accent_dark", "sidebar_dark", "highlight_dark", "black", "white",
] as const;
export type TileBgToken = (typeof TILE_BG_TOKENS)[number];

export const TILE_BG_LABELS: Record<TileBgToken, string> = {
  ...ICON_BG_LABELS,
  accent_dark: "Accent (dark mode)",
  sidebar_dark: "Sidebar (dark mode)",
  highlight_dark: "Highlight (dark mode)",
};

/** A dark-mode shade is read from the dark theme, everything else from the light one, which is
 *  how the server draws the relay copy. */
export function resolveTileBg(token: TileBgToken | null, lightTheme: Theme, darkTheme: Theme): string {
  if (token !== null && token.endsWith("_dark")) {
    return resolveIconBg(token.slice(0, -"_dark".length) as IconBgToken, darkTheme);
  }
  return resolveIconBg(token as IconBgToken | null, lightTheme);
}

export function resolveIconBg(token: IconBgToken | null, theme: Theme): string {
  switch (token) {
    case "black":
      return "#000000";
    case "white":
      return "#ffffff";
    case "sidebar":
      return theme.palette.brand.sidebar;
    case "highlight":
      return theme.palette.brand.gold;
    default:
      return theme.palette.primary.main;
  }
}

/** The icon's own colour. Automatic, and no choice, is white or black by contrast with the tile;
 *  anything else is a palette colour, looked up the same way as the tile's. */
export function resolveIconInk(token: IconInkToken | null, bgColor: string, theme: Theme): string {
  return token === null || token === "auto" ? iconInk(bgColor) : resolveIconBg(token, theme);
}

export function isHardToSee(bgColor: string, inkColor: string): boolean {
  return getContrastRatio(bgColor, inkColor) < HARD_TO_SEE_RATIO;
}

/** Only fully clear pixels count: a faint wash of colour is a picture, not a clear canvas. */
export function isMostlyTransparent(rgbaPixels: Uint8ClampedArray): boolean {
  const total = rgbaPixels.length / 4;
  if (total === 0) return false;
  let clear = 0;
  for (let i = 3; i < rgbaPixels.length; i += 4) if (rgbaPixels[i] === 0) clear++;
  return clear / total >= MIN_CLEAR_SHARE;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image failed to load"));
    img.src = src;
  });
}

/**
 * Draws an SVG to a transparent PNG at its own aspect ratio. Going through an `<img>` is the
 * safety here: scripts and outside links in an SVG never run in an image, and only the PNG is
 * ever sent to the server.
 */
export async function svgFileToPngDataUrl(file: File, size = ICON_RENDER_SIZE): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url).catch(() => {
      throw new Error(SVG_UNREADABLE);
    });
    if (!img.naturalWidth || !img.naturalHeight) throw new Error(SVG_UNREADABLE);
    const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(SVG_UNREADABLE);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/png");
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Whether a PNG has the clear canvas an icon needs. Shrunk first: the share of clear pixels
 *  survives it and a large upload would otherwise be walked pixel by pixel. */
export async function pngHasTransparentBackground(dataUrl: string): Promise<boolean> {
  const img = await loadImage(dataUrl);
  const scale = Math.min(1, CHECK_SIZE / Math.max(img.naturalWidth, img.naturalHeight, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return isMostlyTransparent(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
}

/** A built-in icon as a standalone SVG. MUI draws icons with `currentColor` and no `xmlns`, which
 *  an `<img>` cannot load, and the server only keeps the icon's shape, so it is drawn white. */
export async function builtInIconSvg(Icon: ElementType): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const markup = renderToStaticMarkup(createElement(Icon));
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(markup)?.[1];
  if (!inner) throw new Error(SVG_UNREADABLE);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#ffffff">${inner}</svg>`;
}

/** Recolouring a built-in icon stores it like an uploaded icon: a transparent PNG of its shape. */
export async function builtInIconToPngDataUrl(Icon: ElementType): Promise<string> {
  const svg = await builtInIconSvg(Icon);
  return svgFileToPngDataUrl(new File([svg], "icon.svg", { type: "image/svg+xml" }));
}
