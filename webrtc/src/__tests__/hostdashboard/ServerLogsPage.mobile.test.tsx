import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

// The real DataGrid measures itself through ResizeObserver, which jsdom reports as 0x0, and the
// suite hangs waiting for it. Stubbed to a marker so the desktop branch is still assertable; the
// page footer sits outside the grid, so it renders for real. No other suite in this repo mounts a
// real DataGrid, for the same reason.
jest.mock("@mui/x-data-grid", () => ({
  __esModule: true,
  DataGrid: () => <div data-testid="data-grid" />,
}));

import ServerLogsPage from "../../components/SuperAdmin/ServerLogs/ServerLogsPage";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: jest.fn(() => "error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock };

function logRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    occurred_at: "2026-09-08T04:00:00Z",
    category: "auth",
    event_type: "auth.login_failed",
    severity: "warning",
    actor_user_id: null,
    actor_npub: null,
    actor_role: "lawyer",
    message: "Signature verification failed for npub1abc",
    details: null,
    ...overrides,
  };
}

/** One page of the endpoint's `{ items, total }` answer. */
function pageOf(items: ReturnType<typeof logRow>[], total = items.length) {
  return { data: { items, total } };
}

const FULL_PAGE = Array.from({ length: 50 }, (_, i) => logRow({ id: i + 1 }));

/** jsdom reports 0px, so every breakpoint has to be answered explicitly. */
function setViewport(isPhone: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

describe("ServerLogsPage — phone layout", () => {
  beforeEach(() => {
    mockedApi.get.mockResolvedValue(pageOf([logRow()]));
  });

  it("renders cards instead of the grid, so nothing needs sideways scrolling", async () => {
    setViewport(true);
    render(<ServerLogsPage />);

    // `message` is the column that says what happened, and it is last of six in the grid — on a
    // phone it has to be readable without scrolling past the other five to reach it.
    expect(
      await screen.findByText("Signature verification failed for npub1abc"),
    ).toBeInTheDocument();
    expect(screen.getByText(/auth · auth\.login_failed/)).toBeInTheDocument();
    expect(screen.getByText("warning")).toBeInTheDocument();
    expect(screen.getByText("lawyer")).toBeInTheDocument();

    expect(screen.queryByTestId("data-grid")).not.toBeInTheDocument();
  });

  it("keeps the grid on a wider viewport", async () => {
    setViewport(false);
    render(<ServerLogsPage />);

    expect(await screen.findByTestId("data-grid")).toBeInTheDocument();
    expect(screen.queryByText("Signature verification failed for npub1abc")).not.toBeInTheDocument();
  });

  it("says so when a filter matches nothing, rather than leaving an empty box", async () => {
    setViewport(true);
    mockedApi.get.mockResolvedValue(pageOf([]));
    render(<ServerLogsPage />);

    expect(await screen.findByText(/No log entries for this filter/)).toBeInTheDocument();
  });

  it("pages with Previous / Next and says which page of how many", async () => {
    setViewport(true);
    mockedApi.get.mockResolvedValue(pageOf(FULL_PAGE, 743));
    render(<ServerLogsPage />);

    expect(await screen.findByText("Page 1 of 15")).toBeInTheDocument();
    expect(screen.getByText("1–50 of 743")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    // Offset, not a page number: the endpoint takes limit/offset, so page 2 of 50 is offset 50.
    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("offset=50")),
    );
    expect(await screen.findByText("Page 2 of 15")).toBeInTheDocument();
    expect(screen.getByText("51–100 of 743")).toBeInTheDocument();
  });

  it("shows no pager when everything fits on one page", async () => {
    setViewport(true);
    render(<ServerLogsPage />);
    await screen.findByText("Signature verification failed for npub1abc");

    expect(screen.getByText("1–1 of 1")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument();
  });

  it("goes back to the first page when the filter changes", async () => {
    setViewport(true);
    // One row is enough: the page count comes from `total`, and 50 cards per step made this
    // test slow enough to time out on a busy machine.
    mockedApi.get.mockResolvedValue(pageOf([logRow()], 743));
    render(<ServerLogsPage />);
    await screen.findByText("Page 1 of 15");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByText("Page 2 of 15");

    fireEvent.mouseDown(screen.getAllByRole("combobox")[0]);
    fireEvent.click(within(screen.getByRole("listbox")).getByText("badge"));

    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("category=badge")),
    );
    expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("offset=0"));
    expect(await screen.findByText("Page 1 of 15")).toBeInTheDocument();
  });
});

describe("ServerLogsPage — desktop pager", () => {
  beforeEach(() => {
    setViewport(false);
    mockedApi.get.mockResolvedValue(pageOf(FULL_PAGE, 743));
  });

  it("shows the range and a gapped pager, the same footer as Lawyer onboarding", async () => {
    render(<ServerLogsPage />);

    expect(await screen.findByText("1–50 of 743")).toBeInTheDocument();
    for (const n of [1, 2, 3, 15]) {
      expect(screen.getByRole("button", { name: `Page ${n}` })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Page 4" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page 1" })).toHaveAttribute("aria-current", "page");
  });

  it("asks for the page that was clicked", async () => {
    render(<ServerLogsPage />);
    await screen.findByText("1–50 of 743");

    fireEvent.click(screen.getByRole("button", { name: "Page 15" }));

    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("offset=700")),
    );
    expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("limit=50"));
  });
});
