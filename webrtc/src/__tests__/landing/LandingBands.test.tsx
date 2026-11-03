/** Landing page bands: top bar, lawyer band, dark footer; all driven by branding tokens. */

import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";
import { applyBranding, lightTheme } from "../../theme";
import {
  ANDROID_APP_FILE_ID,
  ANDROID_APP_URL,
  ANDROID_DRIVE_API_KEY,
  ANDROID_FOOTER_NOTICE,
  androidAppUrl,
} from "../../config/androidApp";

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

  it("has no hero banner, headline or welcome line", async () => {
    useBrandingState.setState({
      branding: {
        ...EMPTY_BRANDING,
        product_name: "main-dev Law",
        welcome_line: "Welcome to main-dev Law.",
        banner_headline: "Justice, simplified",
      },
    });
    renderApp();
    await screen.findByRole("contentinfo");
    expect(screen.queryByTestId("landing-hero")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText("Welcome to main-dev Law.")).not.toBeInTheDocument();
    expect(screen.queryByText("Justice, simplified")).not.toBeInTheDocument();
  });

  it("uses the banner image as the top bar background", async () => {
    useBrandingState.setState({
      branding: { ...EMPTY_BRANDING, banner_image_data_url: "data:image/png;base64,AAAA" },
    });
    renderApp();
    const bar = await screen.findByTestId("public-nav");
    expect(bar).toHaveStyle({ backgroundImage: expect.stringContaining("data:image/png;base64,AAAA") });
  });

  it("keeps the plain top bar when no image is set", async () => {
    renderApp();
    const bar = await screen.findByTestId("public-nav");
    expect(bar.getAttribute("style") ?? "").not.toContain("data:image");
  });

  it("top bar badge starts the Android app download straight from Google Drive", async () => {
    renderApp();
    const bar = await screen.findByTestId("public-nav");
    const link = within(bar).getByRole("link", { name: "Get the Android app" });
    expect(link).toHaveAttribute("href", ANDROID_APP_URL);
    expect(link).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(within(link).getByTestId("AndroidIcon")).toBeInTheDocument();
    expect(link).not.toHaveAttribute("target");
    // The Drive API serves the file to visitors signed in to Google too, without Drive's own page.
    expect(ANDROID_APP_URL).toContain("https://www.googleapis.com/drive/v3/files/");
    expect(ANDROID_APP_FILE_ID).toMatch(/^[\w-]{20,}$/);
    expect(ANDROID_APP_URL).toBe(androidAppUrl(ANDROID_APP_FILE_ID, ANDROID_DRIVE_API_KEY));
  });

  it("top bar names the trademark on first use, without the symbol in the spoken name", async () => {
    renderApp();
    const bar = await screen.findByTestId("public-nav");
    const link = within(bar).getByRole("link", { name: "Get the Android app" });
    expect(link).toHaveTextContent("Android™ app");
  });

  it("footer credits Google for the Android name and robot", async () => {
    renderApp();
    const footer = await screen.findByRole("contentinfo");
    expect(within(footer).getByText(ANDROID_FOOTER_NOTICE)).toBeInTheDocument();
  });

  it("the lawyer section does not chain a bounce to the page behind it", async () => {
    renderApp();
    await screen.findByTestId("public-nav");
    const section = document.querySelector('section[aria-labelledby="landing-lawyers"]');
    expect(section).toHaveStyle({ overscrollBehaviorY: "contain" });
  });

  it("paints the body in the desk colour while mounted, so a bounce shows no strip", async () => {
    const before = document.body.style.backgroundColor;
    const { unmount } = renderApp();
    await screen.findByTestId("public-nav");
    expect(document.body.style.backgroundColor).not.toBe(before);
    expect(document.body).toHaveStyle({ backgroundColor: lightTheme.palette.brand.desk });
    unmount();
    expect(document.body.style.backgroundColor).toBe(before);
  });

  it("footer has no Android download", async () => {
    renderApp();
    const footer = await screen.findByRole("contentinfo");
    expect(within(footer).queryByRole("link", { name: /android/i })).not.toBeInTheDocument();
  });

  it("renders with a custom light sidebar colour", async () => {
    const themed = applyBranding(lightTheme, {
      accent_color: "#7A1F3D",
      sidebar_color: "#F2EEE6",
      highlight_color: "#C9A24A",
    });
    renderApp(themed);
    expect(await screen.findByTestId("public-nav")).toBeInTheDocument();
    expect(screen.getByRole("contentinfo")).toBeInTheDocument();
  });
});
