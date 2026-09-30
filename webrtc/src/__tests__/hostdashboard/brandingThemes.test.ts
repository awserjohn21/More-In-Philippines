import {
  BRAND_PALETTES,
  matchPalette,
  isDefaultSelection,
  shouldExposeCustom,
} from "../../components/SuperAdmin/Branding/brandingThemes";

const teal = BRAND_PALETTES[0];
const sel = (accent = "", sidebar = "", highlight = "") => ({ accent, sidebar, highlight });

describe("branding colour schemes", () => {
  describe("the palettes themselves", () => {
    it("stores every colour lower-case, so a palette compares equal to what the server keeps", () => {
      // validate_color canonicalises to lower case before storing. An upper-case literal here
      // would mean a saved palette never matched itself on reload.
      for (const p of BRAND_PALETTES) {
        for (const c of [p.accent, p.sidebar, p.highlight]) {
          expect(c).toBe(c.toLowerCase());
          expect(c).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    });

    it("gives every palette a distinct id", () => {
      const ids = BRAND_PALETTES.map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe("recognising the current selection", () => {
    it("identifies a palette from its three colours", () => {
      expect(matchPalette(sel(teal.accent, teal.sidebar, teal.highlight))?.id).toBe(teal.id);
    });

    it("matches regardless of case, since the OS picker returns its own casing", () => {
      expect(
        matchPalette(sel(teal.accent.toUpperCase(), teal.sidebar, teal.highlight))?.id,
      ).toBe(teal.id);
    });

    it("does not match when only some of the three line up", () => {
      // The whole point of a scheme is the combination; two-thirds of one is a custom set.
      expect(matchPalette(sel(teal.accent, teal.sidebar, "#123456"))).toBeNull();
    });

    it("treats the empty selection as no palette rather than the first one", () => {
      expect(matchPalette(sel())).toBeNull();
    });
  });

  describe("the built-in default", () => {
    it("is all three empty", () => {
      expect(isDefaultSelection(sel())).toBe(true);
    });

    it("is not the default once any one colour is set", () => {
      expect(isDefaultSelection(sel(teal.accent))).toBe(false);
    });

    it("counts whitespace as empty, so a stray space is not a colour", () => {
      expect(isDefaultSelection(sel("  ", "", " "))).toBe(true);
    });
  });

  describe("whether to open the individual colour controls", () => {
    // They are the confusing half of the pane. Showing them to someone who picked a scheme,
    // or who has touched nothing at all, is what the schemes exist to avoid.
    it("stays closed on the built-in default", () => {
      expect(shouldExposeCustom(sel())).toBe(false);
    });

    it("stays closed when the colours are exactly a scheme", () => {
      expect(shouldExposeCustom(sel(teal.accent, teal.sidebar, teal.highlight))).toBe(false);
    });

    it("opens for colours no scheme accounts for, so they are not hidden from their owner", () => {
      expect(shouldExposeCustom(sel("#123456", "#654321", "#abcdef"))).toBe(true);
    });

    it("opens for a partial selection, which no scheme can explain", () => {
      expect(shouldExposeCustom(sel(teal.accent))).toBe(true);
    });
  });
});
