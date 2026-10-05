/**
 * Coordinated palettes for the branding pane.
 *
 * Three independent colour pickers ask a Host to be a designer: pick an accent, a sidebar and
 * a highlight that work together, from a space where most combinations look wrong. Nearly
 * every Host wants "our firm's colour, tastefully applied", so a named palette is one click
 * and the three pickers become the escape hatch rather than the entry point.
 *
 * Values are lower-case so a palette compares equal to what the server stores
 * (`validate_color` canonicalises to lower case).
 */
export interface BrandPalette {
  /** Stable key — used for React keys and tests, never shown. */
  id: string;
  /** Shown under the swatch. */
  name: string;
  accent: string;
  sidebar: string;
  highlight: string;
}

export const BRAND_PALETTES: readonly BrandPalette[] = [
  { id: "teal", name: "Teal & Brass", accent: "#1f6f78", sidebar: "#102d37", highlight: "#b8860b" },
  { id: "navy", name: "Navy & Steel", accent: "#1f3a5f", sidebar: "#16243a", highlight: "#5f8fa8" },
  { id: "oxblood", name: "Oxblood & Gold", accent: "#7b2d3b", sidebar: "#2f2a26", highlight: "#c98a00" },
  { id: "forest", name: "Forest & Sage", accent: "#2c6a50", sidebar: "#1c2b25", highlight: "#7a9a7e" },
  { id: "walnut", name: "Walnut & Copper", accent: "#8c5c46", sidebar: "#262b2e", highlight: "#a0522d" },
  { id: "slate", name: "Slate & Stone", accent: "#44546a", sidebar: "#14181c", highlight: "#8d6e63" },
] as const;

export interface PaletteSelection {
  accent: string;
  sidebar: string;
  highlight: string;
}

/**
 * Which palette these three colours are, or `null` for the built-in default (all empty) or a
 * hand-picked combination.
 *
 * Case-insensitive: a Host who typed `#1F6F78` into the OS picker has chosen the Teal palette
 * as surely as one who clicked it.
 */
export function matchPalette(sel: PaletteSelection): BrandPalette | null {
  const eq = (a: string, b: string) => a.trim().toLowerCase() === b;
  return (
    BRAND_PALETTES.find(
      (p) => eq(sel.accent, p.accent) && eq(sel.sidebar, p.sidebar) && eq(sel.highlight, p.highlight),
    ) ?? null
  );
}

/** True when nothing is set, i.e. the instance renders under its built-in branding. */
export function isDefaultSelection(sel: PaletteSelection): boolean {
  return !sel.accent.trim() && !sel.sidebar.trim() && !sel.highlight.trim();
}

/**
 * Whether the custom-colour controls should start open: only when the Host has colours that no
 * palette accounts for. Opening it for a palette (or for the default) would put the confusing
 * half of the UI in front of the people who never needed it.
 */
export function shouldExposeCustom(sel: PaletteSelection): boolean {
  return !isDefaultSelection(sel) && matchPalette(sel) === null;
}
