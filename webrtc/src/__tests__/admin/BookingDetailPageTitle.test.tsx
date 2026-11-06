// The tab title names the booking by its number only, never the client.
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import BookingDetailPage from "../../components/Admin/Calendar/BookingDetailPage";
import api from "../../components/Utils/apiClient";
import { useUnreadTitleCount } from "../../components/Chat/unreadTitle";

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

const booking = {
  id: 42,
  client_id: 7,
  start_time: "2026-11-05T02:00:00Z",
  end_time: "2026-11-05T03:00:00Z",
  status: "confirmed",
  reason: null,
  attorney_confirmed: true,
  payment_tier: null,
  lightning_payment_hash: null,
  payment_proof_key: null,
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/bookings/42"]}>
      <Routes>
        <Route path="/admin/bookings/:id" element={<BookingDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => useUnreadTitleCount.setState({ unread: 0, label: null }));

describe("BookingDetailPage tab title", () => {
  it("is just 'Booking' while the booking loads", () => {
    mockedGet.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(useUnreadTitleCount.getState().label).toBe("Booking");
  });

  it("carries the booking number once it has loaded", async () => {
    mockedGet.mockImplementation((url: string) =>
      Promise.resolve({ data: url.includes("lawyer_bookings") ? booking : { user: { id: 3 } } }),
    );
    renderPage();
    await waitFor(() => expect(useUnreadTitleCount.getState().label).toBe("Booking #42"));
  });

  it("falls back to 'Booking' when the booking can't be loaded", async () => {
    mockedGet.mockRejectedValue(new Error("not found"));
    renderPage();
    await screen.findByRole("alert");
    expect(useUnreadTitleCount.getState().label).toBe("Booking");
  });

  it("clears when the lawyer leaves the page", () => {
    mockedGet.mockReturnValue(new Promise(() => {}));
    const { unmount } = renderPage();
    unmount();
    expect(useUnreadTitleCount.getState().label).toBeNull();
  });
});
