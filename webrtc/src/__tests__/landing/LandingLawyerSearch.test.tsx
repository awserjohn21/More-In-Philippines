/** The landing lawyer carousel filters by name/area text and by an exact practice area. */

import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";
import App from "../../App";
import { lightTheme } from "../../theme";
import { resetPracticeAreasCache } from "../../components/Utils/practiceAreas";

const mockLawyers = [
  { id: 1, npub: "npub1a", verified_name: "Maria Reyes", specialization: ["Family Law"], has_badge: false },
  { id: 2, npub: "npub1b", verified_name: "Jose Cruz", specialization: ["Criminal Law"], has_badge: false },
  { id: 3, npub: "npub1c", verified_name: "Ana Santos", specialization: ["Family Law", "Labor Law"], has_badge: false },
];

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: {
    get: jest.fn((url: string) => {
      if (url === "/db_api/lawyers") return Promise.resolve({ data: mockLawyers });
      if (url === "/db_api/practice_areas") return Promise.resolve({ data: ["Criminal Law", "Family Law", "Labor Law"] });
      return Promise.reject(new Error("no session"));
    }),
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

beforeEach(() => resetPracticeAreasCache());

const renderApp = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ThemeProvider>,
  );

const names = (list: HTMLElement) =>
  within(list).getAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("landing lawyer search", () => {
  it("filters by text and by practice area", async () => {
    const user = userEvent.setup();
    renderApp();
    const list = await screen.findByRole("list", { name: "Verified lawyers" });
    await within(list).findByText("Maria Reyes");
    expect(names(list)).toHaveLength(3);

    await user.type(screen.getByRole("searchbox", { name: "Search lawyers" }), "cruz");
    expect(names(list)).toEqual(["Jose Cruz"]);

    await user.clear(screen.getByRole("searchbox", { name: "Search lawyers" }));
    const filter = screen.getByRole("button", { name: "Filter" });
    expect(filter).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Family Law" })).not.toBeInTheDocument();
    await user.click(filter);
    expect(filter).toHaveAttribute("aria-expanded", "true");
    await user.click(await screen.findByRole("button", { name: "Family Law" }));
    expect(names(list)).toEqual(["Maria Reyes", "Ana Santos"]);

    // Collapsed, the button names the active area and can clear it.
    await user.click(filter);
    expect(screen.getByRole("button", { name: /Filter: Family Law/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear practice area filter" }));
    expect(names(list)).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  });

  it("says so when nothing matches", async () => {
    const user = userEvent.setup();
    renderApp();
    const list = await screen.findByRole("list", { name: "Verified lawyers" });
    await within(list).findByText("Maria Reyes");
    await user.type(screen.getByRole("searchbox", { name: "Search lawyers" }), "zzz");
    expect(await screen.findByText("No lawyers match your search.")).toBeInTheDocument();
  });
});
