// The booking page follows the booking live: a change by the client shows without a reload.
import { act, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import BookingDetailPage from "../../components/Admin/Calendar/BookingDetailPage";
import api from "../../components/Utils/apiClient";
import { useRealtimeStore, COALESCE_MS } from "../../components/States/RealtimeStore";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: (e: unknown) => String(e),
}));
jest.mock("../../hooks/useAppNavigate", () => ({ useAppNavigate: () => jest.fn(), useIsEmbedded: () => false }));
jest.mock("../../components/Utils/documentViewer", () => ({
  resolveDocumentUrl: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("../../components/Admin/Calendar/BookingActionButtons", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("../../components/Client/Calendar/RescheduleDialog", () => ({
  __esModule: true,
  default: () => null,
}));

const mockedGet = api.get as jest.Mock;

const booking = (reason: string) => ({
  id: 42,
  client_id: 7,
  start_time: "2026-11-05T02:00:00Z",
  end_time: "2026-11-05T03:00:00Z",
  status: "booked",
  reason,
  attorney_confirmed: true,
  payment_tier: null,
  lightning_payment_hash: null,
  payment_proof_key: null,
});

const bookingCalls = () => mockedGet.mock.calls.filter(([url]) => url === "/db_api/lawyer_bookings/42");

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/bookings/42"]}>
      <Routes>
        <Route path="/admin/bookings/:id" element={<BookingDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const changeBooking = (id: number) =>
  act(async () => {
    useRealtimeStore.getState().bookingChanged(id);
    await new Promise((r) => setTimeout(r, COALESCE_MS + 20));
  });

describe("BookingDetailPage live updates", () => {
  let reason = "First reason";
  beforeEach(() => {
    reason = "First reason";
    mockedGet.mockReset();
    mockedGet.mockImplementation((url: string) =>
      Promise.resolve({ data: url === "/db_api/user" ? { user: { id: 3 } } : booking(reason) }),
    );
  });
  afterEach(() => useRealtimeStore.getState().reset());

  it("reloads when its booking changes, without hiding the page behind a spinner", async () => {
    renderPage();
    expect(await screen.findByText(/First reason/)).toBeInTheDocument();

    reason = "Second reason";
    await changeBooking(42);

    expect(await screen.findByText(/Second reason/)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(bookingCalls()).toHaveLength(2);
  });

  it("does not reload for another booking", async () => {
    renderPage();
    await screen.findByText(/First reason/);

    await changeBooking(99);

    await waitFor(() => expect(bookingCalls()).toHaveLength(1));
  });
});
