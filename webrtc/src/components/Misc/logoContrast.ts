// Decides whether a firm's uploaded logo is mostly white or very light, so it can be shown on a
// dark plate instead of vanishing on a light page. If this misjudges, a white logo is invisible or
// a dark logo sits on a needless dark box. This runs whenever the app shows the firm's logo.

/** Mostly light opaque pixels (white or near-white text and marks), measured on the logo itself. */
export function needsDarkPlate(rgba: Uint8ClampedArray): boolean {
  let opaque = 0;
  let light = 0;
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if (rgba[i + 3] < 32) continue;
    opaque += 1;
    const luminance = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255;
    if (luminance > 0.85) light += 1;
  }
  return opaque > 0 && light / opaque > 0.7;
}

const cache = new Map<string, Promise<boolean>>();

/** Draws the logo small and measures it once per source; false whenever it cannot be read. */
export function measureLogo(src: string): Promise<boolean> {
  const hit = cache.get(src);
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
        resolve(needsDarkPlate(ctx.getImageData(0, 0, 48, 48).data));
      } catch {
        resolve(false);
      }
    };
    img.onerror = () => resolve(false);
    img.src = src;
  });
  cache.set(src, result);
  return result;
}
