import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { useTheme } from "@mui/material/styles";
import AuthenticatedThemeProvider from "../../components/Routes/AuthenticatedThemeProvider";
import { useEmbedModeState } from "../../components/States/EmbedModeState";
import { captureOrgHeaderChoice } from "../../components/Routes/embedChrome";
import { answerAppThemeMessage } from "../../components/Auth/milBridge";

const colours = (accent: string, bar: string, highlight: string) => ({ accent, bar, highlight });
const branding = {
  accent_color: "#7a5540",
  sidebar_color: null,
  highlight_color: null,
  palettes: {
    light: colours("#7a5540", "#0e1f57", "#8a6414"),
    dark: colours("#e0b04a", "#0a181d", "#c9a24a"),
  },
};
jest.mock("../../components/States/BrandingState", () => ({
  useBrandingState: (sel: (s: { branding: typeof branding; load: () => Promise<void> }) => unknown) =>
    sel({ branding, load: () => Promise.resolve() }),
  useProductName: () => "MoreInLaw",
}));

function Probe() {
  const theme = useTheme();
  return (
    <>
      <div data-testid="mode">{theme.palette.mode}</div>
      <div data-testid="primary">{theme.palette.primary.main}</div>
      <div data-testid="sidebar">{theme.palette.brand.sidebar}</div>
    </>
  );
}

function renderEmbedded() {
  return render(
    <MemoryRouter initialEntries={["/app/lawyers"]}>
      <Routes>
        <Route element={<AuthenticatedThemeProvider />}>
          <Route path="*" element={<Probe />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const fromApp = (data: unknown, origin = "tauri://localhost", source: unknown = window.parent) =>
  ({ data, origin, source }) as unknown as MessageEvent;

describe("the embed follows the app's mode", () => {
  afterEach(() => {
    useEmbedModeState.setState({ mode: null });
    window.history.pushState({}, "", "/");
  });

  it("is light, in the organization's light colours, when the app is light", () => {
    useEmbedModeState.setState({ mode: "light" });
    renderEmbedded();
    expect(screen.getByTestId("mode")).toHaveTextContent("light");
    expect(screen.getByTestId("primary")).toHaveTextContent("#7a5540");
    expect(screen.getByTestId("sidebar")).toHaveTextContent("#0e1f57");
  });

  it("is dark, in the organization's dark colours, when the app is dark", () => {
    useEmbedModeState.setState({ mode: "dark" });
    renderEmbedded();
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
    expect(screen.getByTestId("primary")).toHaveTextContent("#e0b04a");
  });

  it("stays dark and unbranded when the app sent no mode, as an older app does", () => {
    renderEmbedded();
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
    expect(screen.getByTestId("primary")).toHaveTextContent("#F1E9D2");
  });

  it("reads the mode from the address the app opened", () => {
    captureOrgHeaderChoice("?org_header=app&theme=light");
    expect(useEmbedModeState.getState().mode).toBe("light");
    captureOrgHeaderChoice("?org_header=app");
    expect(useEmbedModeState.getState().mode).toBeNull();
    captureOrgHeaderChoice("?theme=sepia");
    expect(useEmbedModeState.getState().mode).toBeNull();
  });
});

describe("a mode change sent by the app", () => {
  afterEach(() => useEmbedModeState.setState({ mode: null }));

  it("is applied when it comes from the app that framed this page", () => {
    expect(answerAppThemeMessage(fromApp({ type: "vd-theme", mode: "light" }))).toBe(true);
    expect(useEmbedModeState.getState().mode).toBe("light");
  });

  it("is ignored from another origin", () => {
    expect(answerAppThemeMessage(fromApp({ type: "vd-theme", mode: "light" }, "https://evil.example"))).toBe(false);
    expect(useEmbedModeState.getState().mode).toBeNull();
  });

  it("is ignored when the sender is not the parent window", () => {
    expect(answerAppThemeMessage(fromApp({ type: "vd-theme", mode: "light" }, "tauri://localhost", {}))).toBe(false);
    expect(useEmbedModeState.getState().mode).toBeNull();
  });

  it("is ignored when the mode is not light or dark", () => {
    expect(answerAppThemeMessage(fromApp({ type: "vd-theme", mode: "sepia" }))).toBe(false);
    expect(useEmbedModeState.getState().mode).toBeNull();
  });
});
