/**
 * The landing page no longer shows the welcome line (it lives on About) or any fallback tagline.
 */

import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import App from "../../App";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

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
  default: () => null,
}));

const renderApp = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("landing page welcome line", () => {
  afterEach(() => {
    useBrandingState.setState({ branding: EMPTY_BRANDING });
  });

  it("does not show the host's welcome line", async () => {
    useBrandingState.setState({
      branding: { ...EMPTY_BRANDING, welcome_line: "Welcome to main-dev Law." },
    });
    renderApp();
    await waitFor(() => expect(screen.getAllByText("Log In").length).toBeGreaterThan(0));
    expect(screen.queryByText("Welcome to main-dev Law.")).toBeNull();
  });

  it("shows no tagline when none is set", async () => {
    renderApp();
    await waitFor(() => expect(screen.getAllByText("Log In").length).toBeGreaterThan(0));
    expect(screen.queryByText(/court-ready document drafting/i)).toBeNull();
  });

  it("has no For Organizations link", async () => {
    renderApp();
    await waitFor(() => expect(screen.getAllByText("Log In").length).toBeGreaterThan(0));
    expect(screen.queryByText(/for organizations/i)).toBeNull();
  });
});

describe("landing page footer", () => {
  it("links to the About & licences page", async () => {
    renderApp();
    const link = await screen.findByRole("link", { name: "About" });
    expect(link).toHaveAttribute("href", "/about");
  });
});
