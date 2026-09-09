import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { renderHook, waitFor as waitForHook } from "@testing-library/react";

import AppTopBar from "../../components/Client/AppTopBar";
import { useClientNotifications } from "../../components/Admin/useLawyerNotifications";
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

const mockedApi = api as unknown as { get: jest.Mock };

const APPROVED_WITH_CODE = {
  id: 12,
  lawyer_id: 3,
  status: "approved",
  created_at: "2026-09-08T04:00:00Z",
  updated_at: "2026-09-08T06:00:00Z",
  pro_bono_code: "a".repeat(64),
};

describe("useClientNotifications", () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
  });

  it("surfaces an approved request that has a code, carrying the code and the lawyer", async () => {
    mockedApi.get.mockResolvedValue({ data: [APPROVED_WITH_CODE] });

    const { result } = renderHook(() => useClientNotifications());

    await waitForHook(() => expect(result.current.total).toBe(1));
    const item = result.current.items[0];
    expect(item.kind).toBe("pro_bono");
    expect(item.href).toBe("/book/3");
    // The code rides on the item so the booking page never has to ask for it.
    expect(item.proBonoCode).toBe("a".repeat(64));
  });

  it("ignores an approval with no code reserved", async () => {
    // Approved but codeless is not actionable — there is nothing to spend, so a notification
    // would navigate to a booking the client cannot complete.
    mockedApi.get.mockResolvedValue({
      data: [{ ...APPROVED_WITH_CODE, pro_bono_code: null }],
    });

    const { result } = renderHook(() => useClientNotifications());

    await waitForHook(() => expect(result.current.loading).toBe(false));
    expect(result.current.total).toBe(0);
  });

  it("ignores a pending or rejected request", async () => {
    mockedApi.get.mockResolvedValue({
      data: [
        { ...APPROVED_WITH_CODE, id: 1, status: "pending" },
        { ...APPROVED_WITH_CODE, id: 2, status: "rejected" },
      ],
    });

    const { result } = renderHook(() => useClientNotifications());

    await waitForHook(() => expect(result.current.loading).toBe(false));
    expect(result.current.total).toBe(0);
  });

  it("keeps the previous items when a poll fails rather than blanking the bell", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [APPROVED_WITH_CODE] });
    const { result } = renderHook(() => useClientNotifications());
    await waitForHook(() => expect(result.current.total).toBe(1));

    mockedApi.get.mockRejectedValueOnce(new Error("network"));
    await result.current.refresh();

    expect(result.current.total).toBe(1);
  });
});

describe("client bell", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedApi.get.mockImplementation((url: string) =>
      url.includes("/screening/submissions")
        ? Promise.resolve({ data: [APPROVED_WITH_CODE] })
        : Promise.resolve({ data: { user: { npub: "npub1client" } } }),
    );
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
    render(
      <MemoryRouter>
        <AppTopBar activeTab="home" />
      </MemoryRouter>,
    );

    const bell = await screen.findByTestId("client-notification-bell");
    fireEvent.click(bell);

    fireEvent.click(await screen.findByText("Pro bono approved"));

    // `location.state`, not a query param: a pro-bono code is single-use and must not end up
    // in a URL that gets copied, shared or logged.
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("/book/3", {
        state: { proBonoCode: "a".repeat(64) },
      }),
    );
  });
});
