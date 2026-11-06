import { alpha } from "@mui/material/styles";
import { darkTheme, embedTheme } from "../../theme";

type StyleFn = (a: { theme: typeof embedTheme; ownerState: Record<string, unknown> }) => Record<string, unknown>;
type Name = "MuiPaper" | "MuiButton" | "MuiChip" | "MuiCard" | "MuiAlert";
const override = (theme: typeof embedTheme, name: Name, ownerState = {}) => {
  const root = theme.components?.[name]?.styleOverrides?.root as unknown;
  return typeof root === "function" ? (root as StyleFn)({ theme, ownerState }) : (root as Record<string, unknown>);
};

// The phone app's Patterns sheet: no section cards, no outlines on boxes, one outline button.
describe("app pages follow the phone app's patterns", () => {
  it("no paper or card draws a border, and a card has the phone's 18px corners", () => {
    expect(override(embedTheme, "MuiPaper").border).toBe(0);
    expect(override(embedTheme, "MuiCard").border).toBe(0);
    expect(override(embedTheme, "MuiCard").borderRadius).toBe(18);
  });

  it("an outlined button is the phone's outline button: clear, with a half-strength parchment line", () => {
    const button = override(embedTheme, "MuiButton", { variant: "outlined", color: "primary" });
    expect(button.backgroundColor).toBe("transparent");
    expect(button.borderColor).toBe(alpha(embedTheme.palette.primary.main, 0.5));
    const danger = override(embedTheme, "MuiButton", { variant: "outlined", color: "error" });
    expect(danger.borderColor).toBe(alpha(embedTheme.palette.error.main, 0.5));
  });

  it("a chip is the phone's pill: a hairline, no fill, its colour in the text", () => {
    const chip = override(embedTheme, "MuiChip", { variant: "filled", color: "warning" });
    expect(chip.backgroundColor).toBe("transparent");
    expect(chip.border).toBe(`1px solid ${embedTheme.palette.divider}`);
    expect(chip.color).toBe(embedTheme.palette.warning.main);
    expect(chip.borderRadius).toBe(999);
  });

  it("an alert is the only panel: tinted, borderless, 18px corners", () => {
    const panel = override(embedTheme, "MuiAlert");
    expect(panel.borderRadius).toBe(18);
    expect(panel.border).toBe(0);
  });

  it("leaves the dark theme of the full web app as it was", () => {
    expect(override(darkTheme, "MuiPaper").border).toBe(`1px solid ${darkTheme.palette.divider}`);
    expect(override(darkTheme, "MuiButton", { variant: "outlined", color: "primary" }).borderColor)
      .toBe(alpha(darkTheme.palette.primary.main, 0.3));
    expect(override(darkTheme, "MuiChip", { variant: "filled" }).backgroundColor).toBeUndefined();
  });
});
