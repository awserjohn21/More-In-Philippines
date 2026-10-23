import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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

type Params = { category?: string; severity?: string; q?: string; from?: string; limit: number; offset: number };

function logRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    occurred_at: "2026-10-22T06:02:11Z",
    category: "auth",
    event_type: "auth.login_failed",
    severity: "warning",
    actor_user_id: null,
    actor_npub: "npub1x8f0000000000000000000000000000000000000000000000003kq",
    actor_role: "lawyer",
    message: "Signature verification failed",
    details: { reason: "bad_signature" },
    ...overrides,
  };
}

type Counts = { category: Record<string, number>; severity: Record<string, number> };

const COUNTS: Counts = {
  category: { auth: 606, account_admin: 118, session: 16, badge: 3 },
  severity: { info: 131, warning: 600, critical: 12 },
};

function serve(items = [logRow()], total = items.length, counts: Counts = COUNTS) {
  mockedApi.get.mockImplementation(() => Promise.resolve({ data: { items, total, counts } }));
}

const lastParams = (): Params => {
  const calls = mockedApi.get.mock.calls;
  return calls[calls.length - 1][1].params;
};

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

beforeEach(() => {
  mockedApi.get.mockReset();
  setViewport(false);
});

describe("ServerLogsPage", () => {
  it("opens on the last 7 days, 50 to a page", async () => {
    serve();
    render(<ServerLogsPage />);
    await screen.findByText("Failed sign-in");

    const p = lastParams();
    expect(p).toEqual(expect.objectContaining({ limit: 50, offset: 0 }));
    expect(p.category).toBeUndefined();
    const days = (Date.now() - Date.parse(p.from as string)) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThan(7.1);
  });

  it("says what happened in plain words", async () => {
    serve();
    render(<ServerLogsPage />);

    expect(await screen.findByText("Failed sign-in")).toBeInTheDocument();
    expect(screen.queryByText("auth.login_failed")).not.toBeInTheDocument();
    expect(screen.getAllByText("Sign-in").length).toBeGreaterThan(0);
  });

  it("shows each category's count, and a category asks from the first page", async () => {
    serve([logRow()], 743);
    render(<ServerLogsPage />);
    await screen.findByText("Failed sign-in");

    expect(screen.getByRole("button", { name: /^All\s*\(743\)/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
    await waitFor(() => expect(lastParams().offset).toBe(50));

    fireEvent.click(screen.getByRole("button", { name: /^Sign-in\s*\(606\)/ }));
    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ category: "auth", offset: 0 })));
  });

  it("picks a severity from its own menu, with counts", async () => {
    serve();
    render(<ServerLogsPage />);
    await screen.findByText("Failed sign-in");

    fireEvent.click(screen.getByRole("button", { name: /Severity/ }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("600")).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Warning/ }));

    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ severity: "warning", offset: 0 })));
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
  });

  it("opens a row to show its details", async () => {
    serve();
    render(<ServerLogsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Failed sign-in/ }));

    expect(screen.getByText("auth.login_failed")).toBeInTheDocument();
    expect(screen.getByText("Signature verification failed")).toBeInTheDocument();
    expect(screen.getByText(/"reason": "bad_signature"/)).toBeInTheDocument();
  });

  it("searches once typing pauses, from the first page", async () => {
    serve();
    render(<ServerLogsPage />);
    await screen.findByText("Failed sign-in");

    await userEvent.type(screen.getByRole("searchbox", { name: "Search the log" }), "npub1x8f");

    await waitFor(() => expect(lastParams()).toEqual(expect.objectContaining({ q: "npub1x8f", offset: 0 })));
  });

  // Same trap as Lawyer onboarding: the search delay must not reset a page picked before it ran.
  it("keeps a page picked before the search delay runs out", async () => {
    jest.useFakeTimers();
    try {
      serve([logRow()], 743);
      render(<ServerLogsPage />);
      await act(async () => {});
      fireEvent.click(screen.getByRole("button", { name: "Page 2" }));
      await act(async () => {});
      await act(async () => { jest.advanceTimersByTime(400); });

      expect(lastParams().offset).toBe(50);
    } finally {
      jest.useRealTimers();
    }
  });

  it("drops the date filter for All time", async () => {
    serve();
    render(<ServerLogsPage />);
    await screen.findByText("Failed sign-in");

    fireEvent.click(screen.getByRole("button", { name: "All time" }));

    await waitFor(() => expect(lastParams().from).toBeUndefined());
  });

  it("puts the range and a gapped pager under the table", async () => {
    serve([logRow()], 743);
    render(<ServerLogsPage />);

    expect(await screen.findByText("1–1 of 743")).toBeInTheDocument();
    for (const n of [1, 2, 3, 15]) {
      expect(screen.getByRole("button", { name: `Page ${n}` })).toBeInTheDocument();
    }
  });

  it("says so when nothing matches", async () => {
    serve([], 0, { category: {}, severity: {} });
    render(<ServerLogsPage />);

    expect(await screen.findByText(/No entries match/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument();
  });
});

describe("ServerLogsPage on a phone", () => {
  beforeEach(() => setViewport(true));

  it("shows cards that open a details sheet, and pages with Previous / Next", async () => {
    serve([logRow()], 743);
    render(<ServerLogsPage />);

    fireEvent.click(await screen.findByRole("button", { name: /Failed sign-in/ }));
    const sheet = await screen.findByRole("dialog");
    expect(within(sheet).getByText("auth.login_failed")).toBeInTheDocument();

    expect(screen.getByText("Page 1 of 15")).toBeInTheDocument();
  });
});
