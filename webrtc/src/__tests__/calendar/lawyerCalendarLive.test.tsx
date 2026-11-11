// The lawyer's calendar follows bookings live: our server's rows reload when a booking changes,
// while the Nostr notes (relay data we are not told about) keep their own 30-second check.
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";

import LawyerCalendar from "../../components/Admin/Calendar/LawyerCalendar";
import { fetchNostrCalendarEvents } from "../../components/Admin/Calendar/NostrCalendar";
import api from "../../components/Utils/apiClient";
import { useRealtimeStore, COALESCE_MS } from "../../components/States/RealtimeStore";
import { buildTheme } from "../../theme";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));
jest.mock("../../components/Utils/AuthContext", () => ({
  ...jest.requireActual("../../components/Utils/AuthContext"),
  getNamespacedAccountInfo: jest.fn(() => ({ pubkey: "ab".repeat(32) })),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadata: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("../../components/Admin/Calendar/NostrCalendar", () => ({
  __esModule: true,
  fetchNostrCalendarEvents: jest.fn(() => Promise.resolve([])),
  publishCalendarEvent: jest.fn(() => Promise.resolve()),
}));
const mockHolidayHook = { holidays: [], onVisibleRangeChange: jest.fn() };
jest.mock("../../components/Calendar/useHolidays", () => ({
  __esModule: true,
  useHolidays: () => mockHolidayHook,
}));

const mockedGet = (api as unknown as { get: jest.Mock }).get;
const mockedNostr = fetchNostrCalendarEvents as jest.Mock;
const slotCalls = () => mockedGet.mock.calls.filter(([u]) => u === "/db_api/lawyer_unavailable_slots").length;

const renderPage = () =>
  render(
    <ThemeProvider theme={buildTheme("dark")}>
      <MemoryRouter>
        <LawyerCalendar />
      </MemoryRouter>
    </ThemeProvider>,
  );

describe("Schedule tab: live booking updates", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockedGet.mockResolvedValue({ data: [] });
  });
  afterEach(() => {
    useRealtimeStore.getState().reset();
    jest.useRealTimers();
  });

  it("reloads our server's rows when a booking changes", async () => {
    renderPage();
    await waitFor(() => expect(slotCalls()).toBe(1));

    await act(async () => {
      useRealtimeStore.getState().bookingChanged(4);
      jest.advanceTimersByTime(COALESCE_MS);
    });

    await waitFor(() => expect(slotCalls()).toBe(2));
  });

  it("does not re-ask our server without a change, but keeps checking Nostr every 30 seconds", async () => {
    renderPage();
    await waitFor(() => expect(slotCalls()).toBe(1));
    const nostrBefore = mockedNostr.mock.calls.length;

    await act(async () => { jest.advanceTimersByTime(60_000); });

    expect(slotCalls()).toBe(1);
    expect(mockedNostr.mock.calls.length).toBe(nostrBefore + 2);
  });
});
