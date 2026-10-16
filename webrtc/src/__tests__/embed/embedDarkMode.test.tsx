import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { useTheme } from "@mui/material/styles";
import AuthenticatedThemeProvider from "../../components/Routes/AuthenticatedThemeProvider";
import ModeAwareTheme from "../../components/Routes/ModeAwareTheme";
import RootThemeProvider from "../../components/Routes/RootThemeProvider";
import { useThemeState } from "../../components/States/ThemeState";
import { useTokenState } from "../../components/States/AuthStates";

jest.mock("../../components/States/BrandingState", () => ({
  useBrandingState: (sel: (s: { branding: null; load: () => Promise<void> }) => unknown) =>
    sel({ branding: null, load: () => Promise.resolve() }),
  useProductName: () => "MoreInLaw",
}));
jest.mock("../../components/Chat/unreadTitle", () => ({
  pageTitle: (s: string) => s,
  useUnreadTitleCount: () => undefined,
}));

function Mode() {
  return <div data-testid="mode">{useTheme().palette.mode}</div>;
}

function renderAuthenticated(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AuthenticatedThemeProvider />}>
          <Route path="*" element={<Mode />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

// VD has only a dark theme and the embed has no toggle, so the stored per-account choice
// (which only the top bars could change) must not decide the mode there.
describe("dark mode inside the embed", () => {
  afterEach(() => {
    useThemeState.setState({ mode: "light" });
    useTokenState.setState({ accessToken: null });
    window.history.pushState({}, "", "/");
  });

  it("authenticated routes are dark under /app even when the stored choice is light", () => {
    useThemeState.setState({ mode: "light" });
    renderAuthenticated("/app/admin/dashboard");
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
  });

  it("authenticated routes still follow the stored choice outside /app", () => {
    useThemeState.setState({ mode: "light" });
    renderAuthenticated("/admin/dashboard");
    expect(screen.getByTestId("mode")).toHaveTextContent("light");
  });

  it("the root provider (public /app/lawyers) is dark under /app", () => {
    window.history.pushState({}, "", "/app/lawyers");
    render(
      <RootThemeProvider>
        <Mode />
      </RootThemeProvider>,
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
  });

  it("the root provider stays light elsewhere", () => {
    window.history.pushState({}, "", "/lawyers");
    render(
      <RootThemeProvider>
        <Mode />
      </RootThemeProvider>,
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("light");
  });

  it("above-router overlays are dark under /app even signed out", () => {
    window.history.pushState({}, "", "/app/home");
    render(
      <ModeAwareTheme>
        <Mode />
      </ModeAwareTheme>,
    );
    expect(screen.getByTestId("mode")).toHaveTextContent("dark");
  });
});
