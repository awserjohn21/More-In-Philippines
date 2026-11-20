// The booking page shows the refund a lawyer owes for a cancelled booking, paid by hand or through
// the old Lightning invoice, and a booking with no refund still opens without an error.
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import BookingDetailPage from "../../components/Admin/Calendar/BookingDetailPage";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: (e: unknown) => String(e),
  extractApiErrorCode: () => undefined,
}));
jest.mock("../../hooks/useAppNavigate", () => ({ useAppNavigate: () => jest.fn(), useIsEmbedded: () => true }));
jest.mock("../../components/Utils/documentViewer", () => ({
  resolveDocumentUrl: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("../../components/Utils/paywallClient", () => ({
  paywallFetch: jest.fn(() => Promise.resolve({ ok: true, json: async () => ({ bolt11: "lnbc500u1refund", qr_svg: "", verification_method: "preimage" }) })),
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
  status: "cancelled",
  reason: null,
  attorney_confirmed: true,
  payment_tier: null,
  lightning_payment_hash: null,
  payment_proof_key: null,
};

const refund = {
  id: 9,
  slot_id: 42,
  status: "pending",
  original_rail: "onchain",
  amount_sats: 50_000,
  refund_destination: "xbt1qdestination",
  settled_at: null,
  relayed: true,
};

function serve(refundAnswer: () => Promise<unknown>) {
  mockedGet.mockImplementation((url: string) => {
    if (url === "/db_api/lawyer_bookings/42") return Promise.resolve({ data: booking });
    if (url === "/db_api/refunds/for-booking/42") return refundAnswer();
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { id: 1 } } });
    return Promise.resolve({ data: [] });
  });
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/app/admin/bookings/42"]}>
      <Routes>
        <Route path="/app/admin/bookings/:id" element={<BookingDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("BookingDetailPage refund", () => {
  beforeEach(() => mockedGet.mockReset());

  it("shows a hand-paid refund with the button to mark it paid", async () => {
    serve(() => Promise.resolve({ data: refund }));
    renderPage();

    expect(await screen.findByRole("region", { name: "Refund" })).toBeInTheDocument();
    expect(screen.getByText("xbt1qdestination")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "I have paid this refund" })).toBeInTheDocument();
  });

  it("opens without a refund section or an error when the booking has none", async () => {
    serve(() => Promise.reject({ response: { status: 404 } }));
    renderPage();

    expect(await screen.findByRole("region", { name: "The booking" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Refund" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  // Refunds are reached from the notification that opens this page, no longer from Messages.
  it("shows the Lightning refund steps for the old Lightning refund", async () => {
    serve(() => Promise.resolve({ data: { ...refund, relayed: false, original_rail: "lightning", refund_destination: null } }));
    renderPage();

    expect(await screen.findByRole("region", { name: "Refund" })).toBeInTheDocument();
    expect(await screen.findByDisplayValue("lnbc500u1refund")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "I have paid this refund" })).not.toBeInTheDocument();
  });
});
