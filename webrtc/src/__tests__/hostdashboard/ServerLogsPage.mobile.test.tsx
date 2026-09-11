import { fireEvent, render, screen, waitFor } from "@testing-library/react";

// The real DataGrid measures itself through ResizeObserver, which jsdom reports as 0x0 — with
// `rowCount={-1}` (server-side pagination, unknown total) it never settles and the suite hangs.
// Stubbed to a marker so the desktop branch is still assertable. No other suite in this repo
// mounts a real DataGrid, for the same reason.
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
    mockedApi.get.mockResolvedValue({ data: [logRow()] });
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
    mockedApi.get.mockResolvedValue({ data: [] });
    render(<ServerLogsPage />);

    expect(await screen.findByText(/No log entries for this filter/)).toBeInTheDocument();
  });

  it("offers a next page on a full page and refetches by offset", async () => {
    // A full page is the only available hint that more rows may exist: pagination is
    // server-side with `rowCount={-1}`, so there is no total to page against.
    setViewport(true);
    const full = Array.from({ length: 50 }, (_, i) => logRow({ id: i + 1 }));
    mockedApi.get.mockResolvedValue({ data: full });
    render(<ServerLogsPage />);
    await screen.findAllByText("Signature verification failed for npub1abc");

    fireEvent.click(screen.getByRole("button", { name: /page 2/i }));

    // Offset, not a page number: the endpoint takes limit/offset, so page 2 of 50 is offset 50.
    await waitFor(() =>
      expect(mockedApi.get).toHaveBeenLastCalledWith(expect.stringContaining("offset=50")),
    );
  });

  it("offers no next page on a short page, since that is the last one", async () => {
    setViewport(true);
    render(<ServerLogsPage />);
    await screen.findByText("Signature verification failed for npub1abc");

    // One row against a page size of 50 — paging forward would fetch nothing.
    expect(screen.queryByRole("button", { name: /page 2/i })).not.toBeInTheDocument();
  });
});
