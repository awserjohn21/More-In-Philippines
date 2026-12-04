/**
 * The Lightning offer pay screen: the client pays the lni1 invoice from their own wallet, then
 * pastes the receipt (preimage) the wallet shows. The paywall checks it; only a match books.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";

import Bolt12PaymentView from "../../components/Client/Calendar/Bolt12PaymentView";
import type { Bolt12Invoice } from "../../components/Client/Calendar/pendingPayment";
import { lightTheme } from "../../theme";

const mockPaywallFetch = jest.fn();
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (...a: unknown[]) => mockPaywallFetch(...a),
}));

const HASH = "aa".repeat(32);
const RECEIPT = "bb".repeat(32);
const MISMATCH = "This receipt doesn't match the invoice. Copy it again from your wallet's Proof of payment.";

const INVOICE: Bolt12Invoice = {
  invoice: "lni1qqgyexampleinvoice",
  qrSvg: '<svg data-testid="bolt12-qr"><rect/><path/></svg>',
  amountSats: 50000,
  paymentHash: HASH,
  expiresAt: "2026-10-02T09:00:00Z",
};

const reply = (body: unknown, ok = true) =>
  mockPaywallFetch.mockResolvedValue({ ok, json: () => Promise.resolve(body) });

function renderView(over: Partial<{ compact: boolean; onPaid: jest.Mock }> = {}) {
  const onPaid = over.onPaid ?? jest.fn();
  render(
    <ThemeProvider theme={lightTheme}>
      <Bolt12PaymentView invoice={INVOICE} paymentId={5} compact={over.compact} onPaid={onPaid} />
    </ThemeProvider>,
  );
  return onPaid;
}

const pasteAndCheck = (value: string) => {
  fireEvent.change(screen.getByLabelText("Payment receipt"), { target: { value } });
  fireEvent.click(screen.getByRole("button", { name: "Check receipt" }));
};

beforeEach(() => mockPaywallFetch.mockReset());

describe("Bolt12PaymentView", () => {
  it("renders the amount, the copy field and the receipt box", () => {
    renderView();

    expect(screen.getByText("50,000 sats")).toBeInTheDocument();
    expect(screen.getByText("The full consultation fee, straight to the lawyer")).toBeInTheDocument();
    expect(screen.getByLabelText("Lightning invoice (BOLT12)")).toHaveValue("lni1qqgyexampleinvoice");
    expect(screen.getByRole("button", { name: "Copy Lightning invoice" })).toBeInTheDocument();
    expect(screen.getByText(/Lightning Fork wallet that takes lni1 invoices/)).toBeInTheDocument();
    expect(screen.getByText("Paste your receipt")).toBeInTheDocument();
    expect(screen.getByLabelText("Payment receipt")).toBeInTheDocument();
    expect(screen.getByText(/This invoice expires at/)).toBeInTheDocument();
    expect(screen.queryByText("Open in wallet")).not.toBeInTheDocument();
  });

  it("a wrong receipt shows the server's mismatch text and doesn't call onPaid", async () => {
    reply({ error: MISMATCH, code: "BOLT12_RECEIPT_MISMATCH", details: null }, false);
    const onPaid = renderView();

    pasteAndCheck(RECEIPT);

    expect(await screen.findByText(MISMATCH)).toBeInTheDocument();
    expect(onPaid).not.toHaveBeenCalled();
    const [path, init] = mockPaywallFetch.mock.calls[0];
    expect(path).toBe("/submit-bolt12-receipt");
    expect(JSON.parse(init.body)).toEqual({ payment_id: 5, preimage: RECEIPT });
  });

  it("a right receipt calls onPaid with the payment hash and amount", async () => {
    reply({ paid: true, payment_hash: HASH, amount_sats: 50000 });
    const onPaid = renderView();

    pasteAndCheck(`  ${RECEIPT}\n`);

    await waitFor(() => expect(onPaid).toHaveBeenCalledWith({ paymentHash: HASH, amountSats: 50000 }));
  });

  it("writes Check receipt in sentence case, like the app's other buttons", () => {
    renderView();
    expect(screen.getByRole("button", { name: "Check receipt" })).toHaveStyle({ textTransform: "none" });
  });

  it("compact puts Check receipt in the pinned footer", () => {
    renderView({ compact: true });

    expect(screen.getByRole("button", { name: "Check receipt" }).parentElement).toHaveStyle({ position: "sticky" });
  });
});
