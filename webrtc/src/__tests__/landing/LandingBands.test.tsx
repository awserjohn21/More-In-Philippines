/** Landing page bands: dark hero, lawyer band, dark footer; all driven by branding tokens. */

import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";
import { applyBranding, lightTheme } from "../../theme";
import { ANDROID_APP_FILE_ID, ANDROID_APP_URL, ANDROID_DRIVE_API_KEY, androidAppUrl } from "../../config/androidApp";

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

  it("footer badge starts the Android app download straight from Google Drive", async () => {
    renderApp();
    const footer = await screen.findByRole("contentinfo");
    const hero = await screen.findByTestId("landing-hero");
    expect(within(hero).queryByRole("link", { name: "Get the Android app" })).not.toBeInTheDocument();
    const link = within(footer).getByRole("link", { name: "Get the Android app" });
    expect(link).toHaveAttribute("href", ANDROID_APP_URL);
    expect(link).not.toHaveAttribute("target");
    expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(within(link).getByTestId("AndroidIcon")).toBeInTheDocument();
    // Chrome asks before saving any APK, whatever the site does; its button reads "Download anyway".
    expect(link).toHaveAccessibleDescription('Your browser may ask you to confirm. Tap "Download anyway".');
    // The Drive API serves the file to visitors signed in to Google too, without Drive's own page.
    expect(ANDROID_APP_URL).toContain("https://www.googleapis.com/drive/v3/files/");
    expect(ANDROID_APP_FILE_ID).toMatch(/^[\w-]{20,}$/);
    expect(ANDROID_APP_URL).toBe(androidAppUrl(ANDROID_APP_FILE_ID, ANDROID_DRIVE_API_KEY));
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
