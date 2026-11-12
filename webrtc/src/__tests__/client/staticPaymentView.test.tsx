/**
 * The own-wallet payment screen: the lawyer's static address in the same layout as XBTPay,
 * with no Lightning | On-chain tabs and the amount a few sats under the fee.
 */
import { render, screen, fireEvent, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";

import StaticPaymentView from "../../components/Client/Calendar/StaticPaymentView";
import { lightTheme } from "../../theme";

import { json, renderModal, STATIC_INVOICE } from "../../test/xbtpayTestKit";

const mockPaywallFetch = jest.fn();
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (...a: unknown[]) => mockPaywallFetch(...a),
}));

const mockApiPost = jest.fn();
jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: {
    get: jest.fn(() => Promise.resolve({ data: { user: { id: 42 } } })),
    post: (...a: unknown[]) => mockApiPost(...a),
  },
  extractApiError: jest.fn(() => "error"),
  extractApiErrorCode: jest.fn(() => undefined),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(),
}));

jest.mock("../../components/Client/Calendar/paymentsGate", () => ({
  __esModule: true,
  PAYMENTS_ENABLED: true,
  PAYMENTS_DISABLED_TITLE: "Payment is being worked on",
  PAYMENTS_DISABLED_BODY: "ask your lawyer for one.",
  NO_BOOKING_ROUTE_BODY: "not currently issuing pro bono codes",
}));

async function startStaticPayment() {
  mockPaywallFetch.mockImplementation((url: string) => {
    if (url.startsWith("/onchain-options/")) return json({ xbtpay: false, static: true });
    if (url.startsWith("/generate-onchain-payment")) return json(STATIC_INVOICE);
    if (url.startsWith("/check-onchain-payment")) return json({ payment_id: 12, status: "waiting", paid: false, expired: false, txid: null });
    return json({});
  });
  renderModal();
  fireEvent.click(await screen.findByText(/Payment Mode in Bitcoin/i));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(await screen.findByRole("button", { name: /Proceed to payment/i }));
  await screen.findByText("Waiting for payment");
}

describe("Own-wallet payment screen", () => {
  beforeEach(() => {
    mockPaywallFetch.mockReset();
    mockApiPost.mockReset();
    mockApiPost.mockResolvedValue({ data: { id: 99 } });
  });

  it("shows the lawyer's address and the amount to send, with no tabs", async () => {
    await startStaticPayment();
    expect(screen.getByTestId("static-qr")).toBeInTheDocument();
    expect(screen.getByText("Send exactly")).toBeInTheDocument();
    expect(screen.getByText("49,993 sats")).toBeInTheDocument();
    expect(screen.getByLabelText("Lawyer's Bitcoin address")).toHaveValue("xbt1qstaticaddress");
    expect(screen.queryByRole("button", { name: "Lightning" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "On-chain" })).not.toBeInTheDocument();
  });

  it("explains why the amount is a few sats under the fee", async () => {
    await startStaticPayment();
    expect(screen.getByText(/Send exactly 49,993 sats, in one payment\. It is a few sats under the 50,000-sat fee so we can match it to your booking/)).toBeInTheDocument();
    expect(screen.getByText(/a payment split in two, can't be matched/)).toBeInTheDocument();
  });

  it("tracks three steps without promising a block count", async () => {
    await startStaticPayment();
    expect(within(screen.getByRole("list", { name: "Payment progress" })).getAllByRole("listitem")).toHaveLength(3);
    expect(screen.getByText("Once the network confirms it.")).toBeInTheDocument();
    expect(screen.queryByText(/1 block/)).not.toBeInTheDocument();
  });

  it("opens the wallet with the payment link", async () => {
    await startStaticPayment();
    expect(screen.getByRole("link", { name: "Open in wallet" })).toHaveAttribute("href", STATIC_INVOICE.bip21);
  });
});

describe("Own-wallet payment screen on a phone", () => {
  it("tracks the payment as Waiting, Detected, Confirmed with short notes", () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <StaticPaymentView
          compact
          info={{
            address: "xbt1qstaticaddress", amountSats: 49993, feeSats: 50000, amountBtc: "0.00049993",
            bip21: "bitcoin:xbt1qstaticaddress?amount=0.00049993", qrSvg: '<svg><rect/><path/></svg>',
            expiresAt: "2026-10-02T09:00:00Z",
          }}
        />
      </ThemeProvider>,
    );
    const items = within(screen.getByRole("list", { name: "Payment progress" })).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/^WaitingPay by\n.+\d/),
      "DetectedBooking secured",
      "ConfirmedOnce confirmed",
    ]);
  });
});
