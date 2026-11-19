// After a Lightning payment the client's booking is final once the payment is seen. An older
// saved record that still carries a payment screenshot gets no "waiting for the lawyer" screen:
// it is checked like any other payment and never sends the screenshot.

import { render, screen, waitFor } from "@testing-library/react";
import PaymentReturnView from "../../components/Client/Calendar/PaymentReturnView";
import type { PendingPayment } from "../../components/Client/Calendar/pendingPayment";
import { paywallFetch } from "../../components/Utils/paywallClient";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/paywallClient", () => ({ paywallFetch: jest.fn() }));
jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
}));

const mockedPaywall = paywallFetch as jest.Mock;
const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const record = {
  lawyerId: "3",
  method: "lightning",
  invoiceId: 5,
  isHire: false,
  lawyerNpub: null,
  selectedDateISO: null,
  timeSlotDisplay: "",
  slotStartISO: "2030-01-10T02:00:00Z",
  slotEndISO: "2030-01-10T03:00:00Z",
  createdAtISO: new Date().toISOString(),
  paymentProofKey: "proof/old.png",
} as PendingPayment;

describe("PaymentReturnView", () => {
  beforeEach(() => {
    mockedPaywall.mockReset();
    mockedApi.post.mockReset();
    mockedApi.post.mockResolvedValue({ data: {} });
    mockedPaywall.mockResolvedValue({ ok: true, json: async () => ({ paid: true }) });
  });

  it("checks the payment and books without a screenshot or a wait for the lawyer", async () => {
    render(<PaymentReturnView pending={record} onDone={jest.fn()} />);

    expect(await screen.findByText("Payment confirmed and your slot is booked.")).toBeInTheDocument();
    expect(mockedPaywall).toHaveBeenCalledWith("/check-payment?invoice_id=5");
    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledTimes(1));
    expect(mockedApi.post.mock.calls[0][1]).not.toHaveProperty("payment_proof_key");
    expect(screen.queryByText(/Awaiting lawyer confirmation/)).not.toBeInTheDocument();
  });
});
