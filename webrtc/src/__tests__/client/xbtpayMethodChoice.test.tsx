/**
 * The "Choose how to pay" step: an XBTPay card and a "Your own Bitcoin wallet" card, each
 * shown only when /onchain-options says that route works for this lawyer, and the card
 * selected when Continue is pressed is the `method` the paywall is asked for.
 */
import { screen, waitFor, fireEvent } from "@testing-library/react";

import { json, renderModal, XBTPAY_INVOICE } from "../../test/xbtpayTestKit";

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

function answerWith(options: { xbtpay: boolean; static: boolean }) {
  mockPaywallFetch.mockImplementation((url: string) => {
    if (url.startsWith("/onchain-options/")) return json(options);
    if (url.startsWith("/generate-onchain-payment")) return json(XBTPAY_INVOICE);
    return json({});
  });
}

async function openMethodChoice() {
  renderModal();
  fireEvent.click(await screen.findByText(/Payment Mode in Bitcoin/i));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

const generateBody = () => {
  const call = mockPaywallFetch.mock.calls.find(([u]) => String(u).startsWith("/generate-onchain-payment"));
  return call ? JSON.parse((call[1] as { body: string }).body) : null;
};

const WALLET = "Your own Bitcoin wallet";
const radio = (name: RegExp) => screen.findByRole("radio", { name });

async function continueToPayment() {
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
  fireEvent.click(await screen.findByRole("checkbox"));
  fireEvent.click(await screen.findByRole("button", { name: /Proceed to payment/i }));
  await waitFor(() => expect(generateBody()).not.toBeNull());
}

describe("Pay in Bitcoin · choose how to pay", () => {
  beforeEach(() => {
    mockPaywallFetch.mockReset();
    mockApiPost.mockReset();
    mockApiPost.mockResolvedValue({ data: { id: 99 } });
  });

  it("asks the paywall which options this lawyer has", async () => {
    answerWith({ xbtpay: true, static: true });
    await openMethodChoice();
    await screen.findByText("XBTPay");
    expect(mockPaywallFetch).toHaveBeenCalledWith("/onchain-options/7");
  });

  it("shows only the XBTPay card when only xbtpay is available", async () => {
    answerWith({ xbtpay: true, static: false });
    await openMethodChoice();
    expect(await screen.findByText("XBTPay")).toBeInTheDocument();
    expect(screen.queryByText(WALLET)).not.toBeInTheDocument();
  });

  it("shows only the own-wallet card when only static is available", async () => {
    answerWith({ xbtpay: false, static: true });
    await openMethodChoice();
    expect(await screen.findByText(WALLET)).toBeInTheDocument();
    expect(screen.queryByText("XBTPay")).not.toBeInTheDocument();
  });

  it("shows both cards when both are available, and no LNURL card", async () => {
    answerWith({ xbtpay: true, static: true });
    await openMethodChoice();
    expect(await screen.findByText("XBTPay")).toBeInTheDocument();
    expect(screen.getByText(WALLET)).toBeInTheDocument();
    expect(screen.queryByText("LNURL")).not.toBeInTheDocument();
    expect(screen.getByText("An option only appears if the lawyer has set it up.")).toBeInTheDocument();
  });

  it("says no Bitcoin route is set up when neither is available", async () => {
    answerWith({ xbtpay: false, static: false });
    await openMethodChoice();
    expect(await screen.findByText(/hasn't set up a way to receive Bitcoin payments/i)).toBeInTheDocument();
    expect(screen.queryByText("XBTPay")).not.toBeInTheDocument();
    expect(screen.queryByText(WALLET)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Continue" })).not.toBeInTheDocument();
  });

  it("offers a retry when the options can't be loaded", async () => {
    mockPaywallFetch.mockImplementation(() => Promise.reject(new Error("offline")));
    await openMethodChoice();
    expect(await screen.findByRole("button", { name: /Try again/i })).toBeInTheDocument();
  });

  it("preselects XBTPay when both are available", async () => {
    answerWith({ xbtpay: true, static: true });
    await openMethodChoice();
    expect(await radio(/XBTPay/)).toBeChecked();
    expect(await radio(/Your own Bitcoin wallet/)).not.toBeChecked();
  });

  it("preselects the own-wallet card when it is the only one", async () => {
    answerWith({ xbtpay: false, static: true });
    await openMethodChoice();
    expect(await radio(/Your own Bitcoin wallet/)).toBeChecked();
  });

  it('sends method "xbtpay" when Continue is pressed on the preselected XBTPay card', async () => {
    answerWith({ xbtpay: true, static: true });
    await openMethodChoice();
    await continueToPayment();
    expect(generateBody()).toMatchObject({ lawyer_id: 7, method: "xbtpay" });
  });

  it('sends method "static" when the own-wallet card was selected', async () => {
    answerWith({ xbtpay: true, static: true });
    await openMethodChoice();
    fireEvent.click(await radio(/Your own Bitcoin wallet/));
    await continueToPayment();
    expect(generateBody()).toMatchObject({ lawyer_id: 7, method: "static" });
  });

  it("names the dialog as the design does", async () => {
    answerWith({ xbtpay: true, static: true });
    renderModal({ embedded: false });
    fireEvent.click(await screen.findByText(/Payment Mode in Bitcoin/i));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Choose how to pay")).toBeInTheDocument();
  });
});

async function openPhoneMethodChoice(over: Record<string, unknown> = {}) {
  renderModal({ phoneChoice: true, ...over });
  fireEvent.click(await screen.findByRole("radio", { name: /Pay for this consult/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Continue" }));
}

describe("Pay in Bitcoin · choose how to pay, on a phone", () => {
  beforeEach(() => {
    mockPaywallFetch.mockReset();
    mockApiPost.mockReset();
    mockApiPost.mockResolvedValue({ data: { id: 99 } });
    answerWith({ xbtpay: true, static: true });
  });

  it("describes each option in one line, with no bullet points", async () => {
    await openPhoneMethodChoice();
    expect(await screen.findByText(/Lightning in seconds, or on-chain from any wallet\./)).toBeInTheDocument();
    expect(screen.getByText(/You have 24 hours to pay\./)).toBeInTheDocument();
    expect(screen.queryByText("Lightning, confirmed in seconds")).not.toBeInTheDocument();
    expect(screen.queryByText("24 hours to pay")).not.toBeInTheDocument();
  });

  it("offers Change on this step, as on the first one", async () => {
    await openPhoneMethodChoice();
    await screen.findByText("XBTPay");
    expect(screen.getByRole("button", { name: "Change" })).toBeInTheDocument();
  });

  it("still shows the bullet points on desktop", async () => {
    await openMethodChoice();
    expect(await screen.findByText("Lightning, confirmed in seconds")).toBeInTheDocument();
  });
});
