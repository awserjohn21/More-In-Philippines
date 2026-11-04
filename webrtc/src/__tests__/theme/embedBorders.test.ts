import { darkTheme, embedTheme } from "../../theme";

type StyleFn = (a: { theme: typeof embedTheme; ownerState: Record<string, unknown> }) => Record<string, unknown>;
const override = (theme: typeof embedTheme, name: "MuiPaper" | "MuiButton" | "MuiChip", ownerState = {}) =>
  (theme.components?.[name]?.styleOverrides?.root as unknown as StyleFn)({ theme, ownerState });

const NESTED = "& .MuiPaper-root:not(.accent-edge)";

describe("one border per box inside the app", () => {
  it("a paper inside another paper drops its border, except an accent stripe", () => {
    expect(override(embedTheme, "MuiPaper")[NESTED]).toEqual({ border: 0 });
  });

  it("outlined buttons and chips are tonal, with no visible outline", () => {
    const button = override(embedTheme, "MuiButton", { variant: "outlined", color: "primary" });
    expect(button.borderColor).toBe("transparent");
    expect(button.backgroundColor).toBeDefined();
    const chip = override(embedTheme, "MuiChip", { variant: "outlined" });
    expect(chip.borderColor).toBe("transparent");
  });

  it("leaves the dark theme of the full web app as it was", () => {
    expect(override(darkTheme, "MuiPaper")[NESTED]).toBeUndefined();
    expect(override(darkTheme, "MuiButton", { variant: "outlined", color: "primary" }).borderColor)
      .not.toBe("transparent");
  });
});
