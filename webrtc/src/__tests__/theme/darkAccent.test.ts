import { getContrastRatio } from "@mui/material/styles";
import { lightTheme, darkTheme, roomTheme, applyBranding } from "../../theme";

describe("dark theme accent", () => {
  it("uses parchment with dark ink, matching MIL - Offline", () => {
    const { primary } = darkTheme.palette;
    expect(primary.main).toBe("#F1E9D2");
    expect(primary.dark).toBe("#E4DABC");
    expect(primary.contrastText).toBe("#1A1210");
  });

  it("keeps the text on the accent readable", () => {
    const { main, contrastText } = darkTheme.palette.primary;
    expect(getContrastRatio(main, contrastText)).toBeGreaterThanOrEqual(4.5);
  });

  it("leaves light mode alone", () => {
    expect(lightTheme.palette.primary.main).toBe("#8C5C46");
    expect(lightTheme.palette.primary.contrastText).toBe("#FFFFFF");
  });

  it("follows the dark theme into the video room", () => {
    expect(roomTheme.palette.primary.main).toBe("#F1E9D2");
  });

  it("fills a selected toggle with the accent and its ink", () => {
    const root = darkTheme.components?.MuiToggleButton?.styleOverrides?.root as (a: { theme: typeof darkTheme }) => Record<string, Record<string, unknown>>;
    const selected = root({ theme: darkTheme })["&.Mui-selected"];
    expect(selected.backgroundColor).toBe("#F1E9D2");
    expect(selected.color).toBe("#1A1210");
  });

  it("lets a Host accent flow through to a selected toggle", () => {
    const themed = applyBranding(darkTheme, { accent_color: "#1f6f78" });
    const root = themed.components?.MuiToggleButton?.styleOverrides?.root as (a: { theme: typeof themed }) => Record<string, Record<string, unknown>>;
    expect(root({ theme: themed })["&.Mui-selected"].backgroundColor).toBe("#1f6f78");
  });

  it("does not restyle toggles in light mode", () => {
    expect(lightTheme.components?.MuiToggleButton).toBeUndefined();
  });
});

describe("native controls in dark mode", () => {
  it("tints checkboxes and radios with the accent, not the browser's blue", () => {
    const base = darkTheme.components?.MuiCssBaseline?.styleOverrides as (t: typeof darkTheme) => Record<string, Record<string, unknown>>;
    expect(base(darkTheme).html.accentColor).toBe("#F1E9D2");
  });
});
