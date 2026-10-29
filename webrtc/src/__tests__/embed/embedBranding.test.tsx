import { MemoryRouter, Route, Routes } from "react-router-dom";
import { render, screen } from "@testing-library/react";
import { useTheme } from "@mui/material/styles";
import AuthenticatedThemeProvider from "../../components/Routes/AuthenticatedThemeProvider";
import ModeAwareTheme from "../../components/Routes/ModeAwareTheme";
import RootThemeProvider from "../../components/Routes/RootThemeProvider";

const branding = { accent_color: "#7A2E3A", sidebar_color: null, highlight_color: null };
jest.mock("../../components/States/BrandingState", () => ({
  useBrandingState: (sel: (s: { branding: typeof branding; load: () => Promise<void> }) => unknown) =>
    sel({ branding, load: () => Promise.resolve() }),
  useProductName: () => "MoreInLaw",
}));
jest.mock("../../components/Chat/unreadTitle", () => ({
  pageTitle: (s: string) => s,
  useUnreadTitleCount: () => undefined,
}));

function Primary() {
  return <div data-testid="primary">{useTheme().palette.primary.main}</div>;
}

function renderAuthenticated(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<AuthenticatedThemeProvider />}>
          <Route path="*" element={<Primary />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

// MIL - Offline owns the look of the embed: parchment for actions, whatever accent the Host
// picked for their own site.
describe("host branding inside the embed", () => {
  afterEach(() => window.history.pushState({}, "", "/"));

  it("keeps the parchment primary under /app", () => {
    renderAuthenticated("/app/lawyers");
    expect(screen.getByTestId("primary")).toHaveTextContent("#F1E9D2");
  });

  it("still applies the host accent outside /app", () => {
    renderAuthenticated("/admin/dashboard");
    expect(screen.getByTestId("primary")).toHaveTextContent("#7A2E3A");
  });

  it.each([
    ["root provider", RootThemeProvider],
    ["above-router overlays", ModeAwareTheme],
  ])("the %s keeps parchment under /app", (_, Provider) => {
    window.history.pushState({}, "", "/app/lawyers");
    render(
      <Provider>
        <Primary />
      </Provider>,
    );
    expect(screen.getByTestId("primary")).toHaveTextContent("#F1E9D2");
  });
});
