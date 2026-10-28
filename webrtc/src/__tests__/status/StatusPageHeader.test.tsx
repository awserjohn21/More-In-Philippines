/** The Status header carries the Host's top bar image, and renders without one. */

import { render, screen } from "@testing-library/react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import StatusPage from "../../components/Status/StatusPage";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

beforeEach(() => {
  global.fetch = jest.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch;
});
afterEach(() => useBrandingState.setState({ branding: EMPTY_BRANDING }));

const renderPage = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <StatusPage />
    </ThemeProvider>,
  );

describe("Status header", () => {
  it("uses the top bar image as its background", async () => {
    useBrandingState.setState({ branding: { ...EMPTY_BRANDING, banner_image_data_url: "data:image/png;base64,AAAA" } });
    renderPage();
    expect(await screen.findByTestId("status-header")).toHaveStyle({
      backgroundImage: expect.stringContaining("data:image/png;base64,AAAA"),
    });
  });

  it("stays plain and still renders when the backend is down", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Service status" })).toBeInTheDocument();
    expect(screen.getByTestId("status-header").getAttribute("style") ?? "").not.toContain("data:image");
    expect(await screen.findByText(/Could not load service status/)).toBeInTheDocument();
  });
});
