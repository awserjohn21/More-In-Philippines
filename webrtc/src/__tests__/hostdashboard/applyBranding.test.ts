import { lightTheme, darkTheme, applyBranding } from "../../theme";

/**
 * `applyBranding` is the last gate before a Host's colour reaches a stylesheet. The server and
 * the database both reject anything that is not `#rrggbb`, but this runs on whatever the
 * client was handed, so it re-checks rather than trusting the trip.
 */
describe("applyBranding", () => {
  it("returns the very same theme when there is nothing to apply", () => {
    // Identity, not a copy: a new object here re-renders the whole app below the provider.
    expect(applyBranding(lightTheme, null)).toBe(lightTheme);
    expect(applyBranding(lightTheme, {})).toBe(lightTheme);
    expect(
      applyBranding(lightTheme, { accent_color: null, sidebar_color: null, highlight_color: null }),
    ).toBe(lightTheme);
  });

  it("applies the accent to the primary colour", () => {
    const themed = applyBranding(lightTheme, { accent_color: "#1f6f78" });
    expect(themed.palette.primary.main).toBe("#1f6f78");
  });

  it("re-derives contrastText, light and dark from the new accent", () => {
    // createTheme deep-merges, so a bare `{ main }` leaves the other three describing the OLD
    // colour: a pale accent kept the built-in white contrastText (white on near-white) and a
    // hover that reverted to the unbranded brown. Asserting only `main` did not catch it.
    const pale = applyBranding(lightTheme, { accent_color: "#eeeeee" });
    expect(pale.palette.primary.main).toBe("#eeeeee");
    expect(pale.palette.primary.contrastText).not.toBe(lightTheme.palette.primary.contrastText);
    expect(pale.palette.primary.dark).not.toBe(lightTheme.palette.primary.dark);
    expect(pale.palette.primary.light).not.toBe(lightTheme.palette.primary.light);

    const dark = applyBranding(lightTheme, { accent_color: "#111111" });
    expect(dark.palette.primary.contrastText).toBe("#fff");
  });

  it("derives a readable ink for a light sidebar instead of inheriting ivory", () => {
    // `onDark` is ivory because the sidebar has always been dark; a Host may pick otherwise.
    const light = applyBranding(lightTheme, { sidebar_color: "#fafafa" });
    expect(light.palette.brand.onDark).not.toBe(lightTheme.palette.brand.onDark);

    const deep = applyBranding(lightTheme, { sidebar_color: "#0b2530" });
    expect(deep.palette.brand.onDark).toBe("#fff");
  });

  it("keeps the sidebar and table headers in the same family", () => {
    // They are one piece of dark chrome; letting them drift is how a themed dashboard ends up
    // with a header that clashes with its own tables.
    const themed = applyBranding(lightTheme, { sidebar_color: "#102d37" });
    expect(themed.palette.brand.sidebar).toBe("#102d37");
    expect(themed.palette.brand.thead).toBe("#102d37");
  });

  it("applies the highlight to both gold tokens", () => {
    const themed = applyBranding(lightTheme, { highlight_color: "#b8860b" });
    expect(themed.palette.brand.gold).toBe("#b8860b");
    expect(themed.palette.brand.goldBright).toBe("#b8860b");
  });

  it("leaves untouched tokens exactly as designed", () => {
    // The hand-tuned palette is the source for everything a Host does not control.
    const themed = applyBranding(lightTheme, { accent_color: "#1f6f78" });
    expect(themed.palette.background.default).toBe(lightTheme.palette.background.default);
    expect(themed.palette.text.primary).toBe(lightTheme.palette.text.primary);
    expect(themed.palette.brand.sidebar).toBe(lightTheme.palette.brand.sidebar);
  });

  it("ignores anything that is not #rrggbb rather than passing it through", () => {
    for (const bad of [
      "red;background:url(//evil)",
      "red",
      "#fff",
      "rgb(1,2,3)",
      "javascript:alert(1)",
      "#12345g",
      "",
    ]) {
      const themed = applyBranding(lightTheme, { accent_color: bad });
      expect(themed.palette.primary.main).toBe(lightTheme.palette.primary.main);
    }
  });

  it("brands dark mode from the dark palette, not the light one", () => {
    const themed = applyBranding(darkTheme, { accent_color: "#5fb8c2" });
    expect(themed.palette.primary.main).toBe("#5fb8c2");
    expect(themed.palette.mode).toBe("dark");
    expect(themed.palette.background.default).toBe(darkTheme.palette.background.default);
  });

  it("applies every token at once", () => {
    const themed = applyBranding(lightTheme, {
      accent_color: "#111111",
      sidebar_color: "#222222",
      highlight_color: "#333333",
    });
    expect(themed.palette.primary.main).toBe("#111111");
    expect(themed.palette.brand.sidebar).toBe("#222222");
    expect(themed.palette.brand.gold).toBe("#333333");
  });
});
