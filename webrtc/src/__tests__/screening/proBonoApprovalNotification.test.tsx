import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";

import AppTopBar from "../../components/Client/AppTopBar";
import api from "../../components/Utils/apiClient";
import { lightTheme } from "../../theme";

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

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const CODE = "ABCD-EFGH-JKMN-PQRS";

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
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <AppTopBar activeTab="home" />
      </MemoryRouter>
    </ThemeProvider>,
  );

  fireEvent.click(await screen.findByLabelText("Notifications"));
  fireEvent.click(await screen.findByText("Pro bono approved"));
}

describe("client pro-bono approval notification", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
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

  it("navigates to booking flagged as an approval, with no code in state or URL", async () => {
    mockNotifications([approvedNotification({ lawyer_npub: "npub1atty", lawyer_id: 3 })]);

    await openBellAndTapTheRow();

    // The code is fetched on the booking page after login; nothing about it rides in
    // the URL or the router state.
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("/book/3", { state: { proBonoApproved: true } }),
    );
  });

  it("does not navigate when the body names no lawyer to book with", async () => {
    mockNotifications([approvedNotification({ lawyer_npub: "npub1atty" })]);

    await openBellAndTapTheRow();

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalled());
    expect(mockNavigate).not.toHaveBeenCalledWith(expect.stringContaining("/book/"), expect.anything());
  });

  it("says what the tap will do and never shows a code", async () => {
    mockNotifications([approvedNotification({ lawyer_npub: "npub1atty", lawyer_id: 3 })]);

    render(
      <ThemeProvider theme={lightTheme}>
        <MemoryRouter>
          <AppTopBar activeTab="home" />
        </MemoryRouter>
      </ThemeProvider>,
    );
    fireEvent.click(await screen.findByLabelText("Notifications"));

    expect(await screen.findByText("Book now")).toBeInTheDocument();
    expect(screen.queryByText(/Tap to book/)).not.toBeInTheDocument();
    expect(screen.queryByText(CODE)).not.toBeInTheDocument();
  });
});
