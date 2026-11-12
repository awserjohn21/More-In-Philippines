import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import BookingDetailPage from "../../components/Admin/Calendar/BookingDetailPage";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn() },
  extractApiError: (e: unknown) => String(e),
}));
jest.mock("../../hooks/useAppNavigate", () => ({ useAppNavigate: () => jest.fn(), useIsEmbedded: () => true }));
jest.mock("../../components/Utils/documentViewer", () => ({ resolveDocumentUrl: jest.fn(() => Promise.resolve(null)) }));
jest.mock("../../components/Admin/Calendar/BookingActionButtons", () => ({ __esModule: true, default: () => null }));
jest.mock("../../components/Client/Calendar/RescheduleDialog", () => ({ __esModule: true, default: () => null }));

const booking = {
  id: 128, client_id: 7, start_time: "2030-11-07T06:00:00Z", end_time: "2030-11-07T07:00:00Z",
  status: "booked", reason: "Unpaid wages", attorney_confirmed: false,
  payment_tier: "lud16_manual_confirm", lightning_payment_hash: "5b1f0c9e", payment_proof_key: null,
};

describe("booking request inside the app's sheet", () => {
  it("shows the booking as a plain card and warns in a panel with no stripe or emoji", async () => {
    (api.get as jest.Mock).mockImplementation((url: string) =>
      Promise.resolve({ data: url.includes("lawyer_bookings") ? booking : { user: { id: 1 } } }));
    const { container } = render(
      <MemoryRouter initialEntries={["/app/admin/bookings/128"]}>
        <Routes><Route path="/app/admin/bookings/:id" element={<BookingDetailPage />} /></Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Self-reported payment — verify before confirming")).toBeInTheDocument();
    expect(screen.getByText("Consultation")).toBeInTheDocument();
    expect(screen.getByText(/Unpaid wages/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Back to Dashboard/ })).not.toBeInTheDocument();
    expect(container.querySelector(".accent-edge")).toBeNull();
  });
});
