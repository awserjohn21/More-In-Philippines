// Decides whether a firm's uploaded logo is mostly white or mostly black, so it can sit on a
// contrasting plate only where it would otherwise vanish: a white logo in light mode, a black logo
// in dark mode. If this misjudges, a logo is invisible or gets a needless box.
// This runs whenever the app shows the firm's logo.

export type LogoTone = "light" | "dark" | "neutral";
export type Surface = "light" | "dark";

/** Mostly near-white or mostly near-black opaque pixels; anything else is a coloured logo. */
export function logoTone(rgba: Uint8ClampedArray): LogoTone {
  let opaque = 0;
  let light = 0;
  let dark = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 32) continue;
    opaque += 1;
    const luminance = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255;
    if (luminance > 0.85) light += 1;
    else if (luminance < 0.15) dark += 1;
  }
  if (opaque === 0) return "neutral";
  if (light / opaque > 0.7) return "light";
  if (dark / opaque > 0.7) return "dark";
  return "neutral";
}

/** The plate a logo needs on a surface, or null when it already contrasts. */
export function plateFor(tone: LogoTone, surface: Surface): Surface | null {
  if (tone === "light" && surface === "light") return "dark";
  if (tone === "dark" && surface === "dark") return "light";
  return null;
}

const cache = new Map<string, Promise<LogoTone>>();

/** Draws the logo small and measures it once per source; "neutral" whenever it cannot be read. */
export function measureLogo(src: string): Promise<LogoTone> {
  const hit = cache.get(src);
  if (hit) return hit;
  const result = new Promise<LogoTone>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve("neutral");
        ctx.drawImage(img, 0, 0, 48, 48);
        resolve(logoTone(ctx.getImageData(0, 0, 48, 48).data));
      } catch {
        resolve("neutral");
      }
    };
    img.onerror = () => resolve("neutral");
    img.src = src;
  });
  cache.set(src, result);
  return result;
}
