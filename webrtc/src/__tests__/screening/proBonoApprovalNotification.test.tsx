import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import AppTopBar from "../../components/Client/AppTopBar";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

// AppTopBar's logout path reaches the MLS/chat caches and Nostr; none of it matters here.
jest.mock("../../components/Utils/chatCache", () => ({ __esModule: true, clearChatCache: jest.fn() }));
jest.mock("../../components/Utils/mlsStateCache", () => ({ __esModule: true, clearMlsStateCache: jest.fn() }));
jest.mock("../../components/Utils/mlsEngineShared", () => ({ __esModule: true, resetSharedMlsEngine: jest.fn() }));
jest.mock("../../hooks/useUnreadMessages", () => ({
  __esModule: true,
  useUnreadMessages: () => ({ unread: 0, clearUnread: jest.fn() }),
}));
// The row's lawyer name comes from a Nostr kind-0 lookup; irrelevant to the tap behaviour
// and it would otherwise open real relay connections in jsdom.
jest.mock("../../components/Client/useLawyerDisplayName", () => ({
  __esModule: true,
  useLawyerDisplayName: () => null,
}));

const copyTextToClipboard = jest.fn<Promise<boolean>, [string]>(() => Promise.resolve(true));
jest.mock("../../components/Utils/clipboard", () => ({
  __esModule: true,
  copyTextToClipboard: (text: string) => copyTextToClipboard(text),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const CODE = "a".repeat(64);

/** One unread `probono_approved` row, shaped as GET /api/notifications returns it. */
function approvedNotification(body: Record<string, unknown>) {
  return {
    id: 12,
    notif_type: "probono_approved",
    title: "Pro bono approved",
    body: JSON.stringify(body),
    reference_id: 5,
    created_at: "2026-09-08T06:00:00Z",
    read_at: null,
  };
}

function mockNotifications(rows: unknown[]) {
  mockedApi.get.mockImplementation((url: string) => {
    if (url === "/api/notifications") return Promise.resolve({ data: rows });
    if (url === "/api/notifications/unread_count") return Promise.resolve({ data: { count: rows.length } });
    return Promise.resolve({ data: { user: { npub: "npub1client" } } });
  });
}

async function openBellAndTapTheRow() {
  render(
    <MemoryRouter>
      <AppTopBar activeTab="home" />
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByLabelText("Notifications"));
  fireEvent.click(await screen.findByText("Pro bono approved"));
}

describe("client pro-bono approval notification", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    copyTextToClipboard.mockClear();
    mockedApi.get.mockReset();
    mockedApi.post.mockResolvedValue({ data: {} });
    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  });

  it("navigates to booking with the code in state, not the URL", async () => {
    mockNotifications([approvedNotification({ code: CODE, lawyer_npub: "npub1atty", lawyer_id: 3 })]);

    await openBellAndTapTheRow();

    // `location.state`, not a query param: a pro-bono code is single-use and must not end up
    // in a URL that gets copied, shared or logged.
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("/book/3", { state: { proBonoCode: CODE } }),
    );
    // Routing replaces the copy, rather than doing both — a clipboard write the client
    // never asked for is noise once they are already on the page that spends the code.
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  it("falls back to copying the code when the body names no lawyer to book with", async () => {
    // Rows written before `lawyer_id` was included in the body, and any body that fails to
    // parse — there is nothing to route to, so the code itself is what gets handed over.
    mockNotifications([approvedNotification({ code: CODE, lawyer_npub: "npub1atty" })]);

    await openBellAndTapTheRow();

    await waitFor(() => expect(copyTextToClipboard).toHaveBeenCalledWith(CODE));
    expect(mockNavigate).not.toHaveBeenCalledWith(expect.stringContaining("/book/"), expect.anything());
  });

  it("says what the tap will do, so the outcome is not a surprise", async () => {
    mockNotifications([approvedNotification({ code: CODE, lawyer_npub: "npub1atty", lawyer_id: 3 })]);

    render(
      <MemoryRouter>
        <AppTopBar activeTab="home" />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByLabelText("Notifications"));

    expect(await screen.findByText("Tap to book — code applied automatically")).toBeInTheDocument();
  });
});
