/** The landing lawyer band expands in place to list every lawyer, and never navigates away. */

import { render, screen, within } from "@testing-library/react";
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

describe("landing lawyer list expansion", () => {
  it("expands to every lawyer, collapses back, and stays on the landing page", async () => {
    const user = userEvent.setup();
    renderApp();
    const toggle = await screen.findByRole("button", { name: "Show all lawyers" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const list = await screen.findByRole("list", { name: "Verified lawyers" });
    expect(await within(list).findAllByRole("listitem")).toHaveLength(12);

    await user.click(toggle);
    const less = screen.getByRole("button", { name: "Show fewer" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    expect(less).toHaveAttribute("aria-controls", list.parentElement?.id);
    expect(within(list).getAllByRole("listitem")).toHaveLength(15);
    expect(less).toHaveFocus();

    await user.click(less);
    expect(within(list).getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByTestId("path")).toBeNull();
  });
});
