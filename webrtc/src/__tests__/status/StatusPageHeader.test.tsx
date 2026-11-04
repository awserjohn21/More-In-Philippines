/** The Status page wears the public chrome (Host's top bar image, back button) and renders without a backend. */

import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "../../theme";
import StatusPage from "../../components/Status/StatusPage";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

beforeEach(() => {
  global.fetch = jest.fn().mockRejectedValue(new Error("down")) as unknown as typeof fetch;
});
afterEach(() => useBrandingState.setState({ branding: EMPTY_BRANDING }));

const renderPage = (entries: string[] = ["/status"]) =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path="/status" element={<StatusPage />} />
          <Route path="/" element={<p>Landing</p>} />
          <Route path="/about" element={<p>About here</p>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("Status header", () => {
  it("uses the top bar image as its background", async () => {
    useBrandingState.setState({ branding: { ...EMPTY_BRANDING, banner_image_data_url: "data:image/png;base64,AAAA" } });
    renderPage();
    expect(await screen.findByTestId("public-nav")).toHaveStyle({
      backgroundImage: expect.stringContaining("data:image/png;base64,AAAA"),
    });
  });

  it("stays plain and still renders when the backend is down", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Service status" })).toBeInTheDocument();
    expect(screen.getByTestId("public-nav").getAttribute("style") ?? "").not.toContain("data:image");
    expect(await screen.findByText(/Could not load service status/)).toBeInTheDocument();
  });
});

describe("Status back button", () => {
  it("returns to the previous page", async () => {
    renderPage(["/about", "/status"]);
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByText("About here")).toBeInTheDocument();
  });

  it("goes home when the page was opened directly", async () => {
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Back" }));
    expect(await screen.findByText("Landing")).toBeInTheDocument();
  });
});

describe("Status banner aside", () => {
  const respond = (overall: string) => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ overall, generatedAt: "2026-01-01T00:00:00Z", components: [], incidents: [] }),
    }) as unknown as typeof fetch;
  };

  it("sustains all systems when everything is up", async () => {
    respond("operational");
    renderPage();
    expect(await screen.findByText(/All systems sustained\./)).toBeInTheDocument();
  });

  it("goes into recess during an outage, and stays quiet when only degraded", async () => {
    respond("major_outage");
    const { unmount } = renderPage();
    expect(await screen.findByText(/Court is in recess\. We're on it\./)).toBeInTheDocument();
    unmount();
    respond("degraded");
    renderPage();
    await screen.findByText(/Checked every minute/);
    expect(screen.queryByText(/Court is in recess/)).not.toBeInTheDocument();
  });
});
