/** The landing mascot reacts to an empty search and to paging to the last page. */

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { lightTheme } from "../../theme";
import { resetPracticeAreasCache } from "../../components/Utils/practiceAreas";
import { LAST_PAGE_LINE, NO_RESULTS_LINE } from "../../components/Landing/landingTips";

// Nine lawyers: two pages of eight on a wide screen.
const mockLawyers = Array.from({ length: 9 }, (_, i) => ({
  id: i + 1, npub: `npub1x${i}`, verified_name: `Lawyer Number${i}`, specialization: ["Family Law"], has_badge: false,
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: {
    get: jest.fn((url: string) => {
      if (url === "/db_api/lawyers") return Promise.resolve({ data: mockLawyers });
      if (url === "/db_api/practice_areas") return Promise.resolve({ data: ["Family Law"] });
      return Promise.reject(new Error("no session"));
    }),
  },
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  reachableProfileRelays: jest.fn().mockResolvedValue([]),
  resolveDisplayName: jest.fn(() => ""),
  sanitizeBio: jest.fn((s: string) => s),
}));
jest.mock("../../components/Status/StatusLink", () => ({ __esModule: true, default: () => null }));

const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  resetPracticeAreasCache();
  // Every breakpoint matches, so the side column (and the mascot) render.
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: true, media: query, onchange: null,
    addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  }));
});
afterEach(() => { window.matchMedia = originalMatchMedia; });

const renderApp = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ThemeProvider>,
  );
const bubble = () => screen.getByTestId("landing-mascot-tip").textContent;

describe("landing mascot reactions", () => {
  it("says so when a search matches nobody", async () => {
    const user = userEvent.setup();
    renderApp();
    await within(await screen.findByRole("list", { name: "Verified lawyers" })).findByText("Lawyer Number0");
    expect(bubble()).not.toBe(NO_RESULTS_LINE);
    await user.type(screen.getByRole("searchbox", { name: "Search lawyers" }), "zzz");
    expect(await screen.findByText("No lawyers match your search.")).toBeInTheDocument();
    expect(bubble()).toBe(NO_RESULTS_LINE);
  });

  it("congratulates the visitor on the last page, not on first load or an earlier page turn", async () => {
    const user = userEvent.setup();
    renderApp();
    await within(await screen.findByRole("list", { name: "Verified lawyers" })).findByText("Lawyer Number0");
    expect(bubble()).not.toBe(LAST_PAGE_LINE);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(bubble()).toBe(LAST_PAGE_LINE);
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(bubble()).toBe(LAST_PAGE_LINE); // still showing until it times out; no new line said
  });
});
