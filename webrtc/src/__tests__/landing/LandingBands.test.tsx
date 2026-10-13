/** Landing page bands: dark hero, lawyer band, dark footer; all driven by branding tokens. */

import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";
import { applyBranding, lightTheme } from "../../theme";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn().mockRejectedValue(new Error("no session")) },
}));
jest.mock("../../components/Client/Lawyers/LawyerShowcase", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("../../components/Status/StatusLink", () => ({
  __esModule: true,
  default: () => <button>Status</button>,
}));

const renderApp = (theme = lightTheme) =>
  render(
    <ThemeProvider theme={theme}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ThemeProvider>,
  );

afterEach(() => useBrandingState.setState({ branding: EMPTY_BRANDING }));

describe("landing bands", () => {
  it("footer has copyright, About, Privacy and Status", async () => {
    renderApp();
    const footer = await screen.findByRole("contentinfo");
    expect(within(footer).getByText(/© All rights reserved/)).toBeInTheDocument();
    expect(within(footer).getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
    expect(within(footer).getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");
    expect(within(footer).getByRole("button", { name: "Status" })).toBeInTheDocument();
  });

  it("hero shows product name and welcome line", async () => {
    useBrandingState.setState({
      branding: { ...EMPTY_BRANDING, product_name: "main-dev Law", welcome_line: "Welcome to main-dev Law." },
    });
    renderApp();
    const hero = await screen.findByTestId("landing-hero");
    expect(within(hero).getByRole("heading", { name: "main-dev Law" })).toBeInTheDocument();
    expect(within(hero).getByText("Welcome to main-dev Law.")).toBeInTheDocument();
    expect(within(hero).getByRole("button", { name: "Log In" })).toBeInTheDocument();
    expect(within(hero).getByRole("button", { name: "Sign Up" })).toBeInTheDocument();
  });

  it("renders with a custom light sidebar colour", async () => {
    const themed = applyBranding(lightTheme, {
      accent_color: "#7A1F3D",
      sidebar_color: "#F2EEE6",
      highlight_color: "#C9A24A",
    });
    renderApp(themed);
    expect(await screen.findByTestId("landing-hero")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });
});
