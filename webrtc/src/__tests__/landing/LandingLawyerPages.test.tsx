/** The landing lawyer list pages through every lawyer in place, and never navigates away. */

import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { lightTheme } from "../../theme";

const mockLawyers = Array.from({ length: 15 }, (_, i) => ({
  id: i + 1,
  npub: `npub1notarealkeynumber${i}`,
  specialization: [],
  has_badge: false,
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: {
    get: jest.fn((url: string) =>
      url === "/db_api/lawyers"
        ? Promise.resolve({ data: mockLawyers })
        : Promise.reject(new Error("no session")),
    ),
  },
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  reachableProfileRelays: jest.fn().mockResolvedValue([]),
  resolveDisplayName: jest.fn(() => ""),
  sanitizeBio: jest.fn((s: string) => s),
}));
jest.mock("../../components/Status/StatusLink", () => ({
  __esModule: true,
  default: () => null,
}));

function Where() {
  return <div data-testid="path">{useLocation().pathname}</div>;
}

const renderApp = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("landing lawyer list pages", () => {
  // jsdom matches no media query, so this is the phone layout: a gallery of six tiles a page.
  it("pages through every lawyer and stays on the landing page", async () => {
    const user = userEvent.setup();
    renderApp();
    const list = await screen.findByRole("list", { name: "Verified lawyers" });
    expect(await within(list).findAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByText("1–6 of 15 lawyers")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Show all lawyers" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("7–12 of 15 lawyers")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("13–15 of 15 lawyers")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();

    expect(screen.queryByTestId("path")).not.toBeInTheDocument();
  });

  it("turns the page on a sideways swipe, but not on a mostly vertical one", async () => {
    renderApp();
    const list = await screen.findByRole("list", { name: "Verified lawyers" });
    await screen.findByText("1–6 of 15 lawyers");
    const swipe = (dx: number, dy: number) => {
      fireEvent.touchStart(list, { touches: [{ clientX: 200, clientY: 300 }] });
      fireEvent.touchEnd(list, { changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }] });
    };

    swipe(-120, 10);
    expect(screen.getByText("7–12 of 15 lawyers")).toBeInTheDocument();
    swipe(-70, 140); // scrolling down, not a swipe
    expect(screen.getByText("7–12 of 15 lawyers")).toBeInTheDocument();
    swipe(120, -5);
    expect(screen.getByText("1–6 of 15 lawyers")).toBeInTheDocument();
    swipe(120, 0); // already on the first page
    expect(screen.getByText("1–6 of 15 lawyers")).toBeInTheDocument();
  });

  it("starts again from the first page after a new search", async () => {
    const user = userEvent.setup();
    renderApp();
    await screen.findByText("1–6 of 15 lawyers");
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("7–12 of 15 lawyers")).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search lawyers" }), "x");
    expect(await screen.findByText("No lawyers match your search.")).toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Search lawyers" }));
    expect(await screen.findByText("1–6 of 15 lawyers")).toBeInTheDocument();
  });
});
