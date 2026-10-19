import { getContrastRatio } from "@mui/material/styles";
import type { Theme } from "@mui/material/styles";
import { lightTheme, darkTheme, roomTheme, applyBranding } from "../../theme";

describe("dark theme accent", () => {
  it("uses parchment with dark ink, matching MIL - Offline", () => {
    const { primary } = darkTheme.palette;
    expect(primary.main).toBe("#F1E9D2");
    expect(primary.dark).toBe("#E4DABC");
    expect(primary.contrastText).toBe("#102D37");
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
    expect(selected.color).toBe("#102D37");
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

// MUI override shapes are deeply dynamic; the assertions below pin the values that matter.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Styles = Record<string, any>;
const resolve = (t: Theme, comp: string, slot: string, ownerState: Styles = {}): Styles => {
  const o = (t.components as Styles)?.[comp]?.styleOverrides?.[slot];
  return typeof o === "function" ? o({ theme: t, ownerState }) : (o ?? {});
};

describe("dark mode matches MIL - Offline's components", () => {
  it("uses gold as the secondary colour, in dark only", () => {
    expect(darkTheme.palette.secondary.main).toBe("#C9A24A");
    expect(lightTheme.palette.secondary.main).not.toBe("#C9A24A");
  });

  it("draws inputs as a dark well with a faint outline and a parchment focus ring", () => {
    const root = resolve(darkTheme, "MuiOutlinedInput", "root");
    expect(root.backgroundColor).toBe("rgba(0, 0, 0, 0.18)");
    expect(root["& .MuiOutlinedInput-notchedOutline"].borderColor).toBe(darkTheme.palette.divider);
    expect(root["&.Mui-focused .MuiOutlinedInput-notchedOutline"]).toMatchObject({
      borderColor: "#F1E9D2",
      borderWidth: 1.5,
    });
    expect(root["@media (hover: hover)"]["&:hover .MuiOutlinedInput-notchedOutline"].borderColor).toBe(
      "rgba(241, 233, 210, 0.5)",
    );
  });

  it("lets a Host accent reach the input focus ring", () => {
    const themed = applyBranding(darkTheme, { accent_color: "#1f6f78" });
    const root = resolve(themed, "MuiOutlinedInput", "root");
    expect(root["&.Mui-focused .MuiOutlinedInput-notchedOutline"].borderColor).toBe("#1f6f78");
  });

  it("frames panels with a hairline border", () => {
    expect(resolve(darkTheme, "MuiPaper", "root").border).toBe(`1px solid ${darkTheme.palette.divider}`);
  });

  it("rounds dialogs to 8 and frames them", () => {
    const paper = resolve(darkTheme, "MuiDialog", "paper");
    expect(paper.borderRadius).toBe(8);
    expect(paper.border).toBe(`1px solid ${darkTheme.palette.divider}`);
    expect(resolve(darkTheme, "MuiDialogActions", "root").padding).toBe("4px 24px 20px");
  });

  it("outlines a primary outlined button in parchment", () => {
    const root = resolve(darkTheme, "MuiButton", "root", { variant: "outlined", color: "primary" });
    expect(root.borderColor).toBe("rgba(241, 233, 210, 0.3)");
    expect(root["@media (hover: hover)"]["&:hover"]).toMatchObject({
      borderColor: "rgba(241, 233, 210, 0.55)",
      backgroundColor: "rgba(241, 233, 210, 0.06)",
    });
    expect(resolve(darkTheme, "MuiButton", "root", { variant: "contained", color: "primary" }).borderColor).toBeUndefined();
  });

  it("mutes an unselected toggle", () => {
    const root = resolve(darkTheme, "MuiToggleButton", "root");
    expect(root.color).toBe(darkTheme.palette.text.secondary);
    expect(root.borderColor).toBe(darkTheme.palette.divider);
  });

  it("leaves light mode's components alone", () => {
    expect(resolve(lightTheme, "MuiPaper", "root").border).toBeUndefined();
    expect(resolve(lightTheme, "MuiOutlinedInput", "root").backgroundColor).toBeUndefined();
    expect(lightTheme.components?.MuiDialogActions).toBeUndefined();
    expect(resolve(lightTheme, "MuiDialog", "paper").border).toBeUndefined();
    expect(resolve(lightTheme, "MuiButton", "root", { variant: "outlined", color: "primary" }).borderColor).toBeUndefined();
  });
});
