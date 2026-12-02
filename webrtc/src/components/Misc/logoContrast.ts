// Decides whether a firm's uploaded logo stands out on the background it sits on. Where it would
// vanish (a white logo on light, a black or dark brand-coloured one on dark), a transparent logo
// is redrawn in a colour that stands out and any other logo gets a contrasting plate. If this
// misjudges, a logo is invisible or gets a needless box. This runs whenever the app shows the logo.

import { isMostlyTransparent } from "../Utils/brandIcon";

export type Surface = "light" | "dark";

/** Relative luminance (WCAG) of the light and dark backgrounds the app uses. */
const SURFACE_LUMINANCE: Record<Surface, number> = { light: 1, dark: 0.01 };
/** WCAG's minimum contrast for graphics; below it the logo needs a plate. */
const MIN_CONTRAST = 3;

const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};

/** Average relative luminance of the logo's visible pixels, weighted by opacity; null if none. */
export function logoLuminance(rgba: Uint8ClampedArray): number | null {
  let weight = 0;
  let sum = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const alpha = rgba[i + 3] / 255;
    if (alpha < 0.125) continue;
    weight += alpha;
    sum += alpha * (0.2126 * channel(rgba[i]) + 0.7152 * channel(rgba[i + 1]) + 0.0722 * channel(rgba[i + 2]));
  }
  return weight === 0 ? null : sum / weight;
}

/** The plate a logo needs on a surface, or null when it already stands out. Judged by contrast
 *  rather than "white" or "black", so a dark brand colour (navy, teal) counts as dark too. */
export function plateFor(luminance: number | null, surface: Surface): Surface | null {
  if (luminance === null) return null;
  const bg = SURFACE_LUMINANCE[surface];
  const contrast = (Math.max(luminance, bg) + 0.05) / (Math.min(luminance, bg) + 0.05);
  if (contrast >= MIN_CONTRAST) return null;
  return surface === "light" ? "dark" : "light";
}

const cache = new Map<string, Promise<number | null>>();

/** Draws the logo small and measures it once per source; null whenever it cannot be read. */
export function measureLogo(src: string): Promise<number | null> {
  const hit = cache.get(src);
  if (hit) return hit;
  const result = new Promise<number | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, 48, 48);
        resolve(logoLuminance(ctx.getImageData(0, 0, 48, 48).data));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
  cache.set(src, result);
  return result;
}

const clearCache = new Map<string, Promise<boolean>>();

/** Whether the logo is a shape on a clear canvas, so it can be redrawn in one colour instead of
 *  being put on a plate. An SVG always is; a raster needs the same clear share the server asks
 *  of an icon. False whenever it cannot be read. */
export function logoHasClearBackground(src: string): Promise<boolean> {
  if (src.startsWith("data:image/svg+xml")) return Promise.resolve(true);
  const hit = clearCache.get(src);
  if (hit) return hit;
  const result = new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(false);
        ctx.drawImage(img, 0, 0, 48, 48);
        resolve(isMostlyTransparent(ctx.getImageData(0, 0, 48, 48).data));
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = src;
  });
  clearCache.set(src, result);
  return result;
}
