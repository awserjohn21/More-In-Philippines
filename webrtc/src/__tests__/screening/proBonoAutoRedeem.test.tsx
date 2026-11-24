import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import PaymentModal from "../../components/Client/Calendar/PaymentModal";

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));

const mockPaywallFetch = jest.fn();
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (...args: unknown[]) => mockPaywallFetch(...args),
}));

const mockApiPost = jest.fn();
jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: {
    // The modal resolves its own user id from this before it can redeem anything — without it
    // `validateMonthlyProBonoCode` bails at its logged-in guard and never reaches the paywall.
    get: jest.fn(() => Promise.resolve({ data: { user: { id: 42 } } })),
    post: (...a: unknown[]) => mockApiPost(...a),
  },
  extractApiError: jest.fn(() => "error"),
}));

jest.mock("../../components/States/AuthStates", () => ({
  __esModule: true,
  useTokenState: (selector: (s: { accessToken: string | null; userId: number | null }) => unknown) =>
    selector({ accessToken: "token", userId: 42 }),
}));

const CODE = "b".repeat(64);
const START = new Date("2026-10-01T09:00:00Z");
const END = new Date("2026-10-01T10:00:00Z");

/** `validate` answers 200 with `valid:false` for every rejection, so the body is the signal. */
const jsonOnce = (body: unknown) =>
  Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });

/** What the paywall sends when `use-monthly-probono-code` finds the code already spent. */
const codeUsedResponse = () =>
  Promise.resolve({
    ok: false,
    status: 409,
    json: () =>
      Promise.resolve({
        error: "This pro bono code has already been used.",
        code: "PROBONO_CODE_USED",
        details: {},
      }),
  });

/** Validate passes, then the redemption itself is refused: the two-tab race. */
const refuseAtRedemption = () =>
  mockPaywallFetch.mockImplementation((path: string) =>
    path.includes("validate-monthly-probono-code")
      ? jsonOnce({ valid: true, message: "ok", code_id: 7 })
      : codeUsedResponse(),
  );

function renderModal(overrides: Record<string, unknown> = {}) {
  return render(
    <MemoryRouter>
      <PaymentModal
        embedded
        isOpen
        onClose={() => {}}
        lawyerId="3"
        // The Pro Bono Code method is hidden entirely for an unbadged lawyer (it fails
        // closed), and this suite is about what happens once that method is available.
        lawyerBadged
        selectedDate={START}
        timeSlotDisplay="9:00 AM – 10:00 AM"
        slotStartTime={START}
        slotEndTime={END}
        autoProBonoCode={CODE}
        {...overrides}
      />
    </MemoryRouter>,
  );
}

describe("PaymentModal — automatic pro-bono redemption", () => {
  beforeEach(() => {
    mockPaywallFetch.mockReset();
    mockApiPost.mockReset();
    mockApiPost.mockResolvedValue({ data: { id: 99 } });
  });

  it("redeems the handed-over code without ever showing the code input", async () => {
    mockPaywallFetch.mockImplementation((path: string) =>
      path.includes("validate-monthly-probono-code")
        ? jsonOnce({ valid: true, message: "ok", code_id: 7 })
        : jsonOnce({ success: true }),
    );
    const onPaymentSuccess = jest.fn(() => Promise.resolve());

    renderModal({ onPaymentSuccess });

    // The client never chooses a method and never sees a code field.
    expect(screen.queryByLabelText(/Pro Bono Code/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/No payment required/i)).not.toBeInTheDocument();

    await waitFor(() => expect(onPaymentSuccess).toHaveBeenCalled());

    // Same paywall sequence a typed code takes: validate, book the slot, then burn the code.
    const paths = mockPaywallFetch.mock.calls.map((c) => c[0] as string);
    expect(paths[0]).toContain("validate-monthly-probono-code");
    const useIndex = paths.findIndex((p) => p.includes("use-monthly-probono-code"));
    expect(useIndex).toBeGreaterThan(-1);
    // Redeemed by the code itself: a bare id is sequential and guessable.
    const useBody = JSON.parse((mockPaywallFetch.mock.calls[useIndex][1] as { body: string }).body);
    expect(useBody.code).toBe(CODE);
    expect(useBody.code_id).toBeUndefined();
    // The server refuses a booking with neither a payment nor a code it can check itself.
    expect(mockApiPost).toHaveBeenCalledWith(
      expect.stringContaining("add_booked_slot"),
      expect.objectContaining({ probono_code: CODE }),
    );
    // The lawyer learns of the booking from the server (booking_created), not a chat message.
    await waitFor(() => expect(mockApiPost).toHaveBeenCalled());
    expect(mockApiPost).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("sends the code it was handed, not one typed in", async () => {
    mockPaywallFetch.mockImplementation(() => jsonOnce({ valid: true, message: "ok", code_id: 7 }));

    renderModal();

    await waitFor(() => expect(mockPaywallFetch).toHaveBeenCalled());
    const body = JSON.parse((mockPaywallFetch.mock.calls[0][1] as { body: string }).body);
    expect(body.code).toBe(CODE);
    expect(body.lawyer_id).toBe(3);
  });

  it("falls back to the code input, pre-filled, when the code is refused", async () => {
    // Covers a stale notification: already spent, wrong month, wrong lawyer.
    mockPaywallFetch.mockImplementation(() =>
      jsonOnce({ valid: false, message: "This code has already been used" }),
    );

    renderModal();

    // The reason has to be visible rather than leaving the client on a spinner, and the code
    // stays filled so they can retry or pay another way.
    expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
    expect(await screen.findByDisplayValue(CODE)).toBeInTheDocument();
  });

  it("does not tell the client they are limited to one pro bono booking a month", async () => {
    mockPaywallFetch.mockImplementation(() => jsonOnce({ valid: false, message: "Invalid code" }));

    renderModal();

    expect(await screen.findByDisplayValue(CODE)).toBeInTheDocument();
    expect(screen.queryByText(/one booking per month/i)).toBeNull();
  });

  it("does not redeem when there is no slot to book against", async () => {
    // Redeeming without a slot would burn the client's one monthly entitlement for nothing.
    renderModal({ slotStartTime: null, slotEndTime: null });

    await waitFor(() => expect(mockPaywallFetch).not.toHaveBeenCalled());
  });

  it("redeems only once even if the effect re-runs", async () => {
    mockPaywallFetch.mockImplementation(() => jsonOnce({ valid: true, message: "ok", code_id: 7 }));

    const { rerender } = renderModal();
    await waitFor(() => expect(mockPaywallFetch).toHaveBeenCalled());

    rerender(
      <MemoryRouter>
        <PaymentModal
          embedded
          isOpen
          onClose={() => {}}
          lawyerId="3"
          selectedDate={START}
          timeSlotDisplay="9:00 AM – 10:00 AM"
          slotStartTime={START}
          slotEndTime={END}
          autoProBonoCode={CODE}
        />
      </MemoryRouter>,
    );

    const validateCalls = mockPaywallFetch.mock.calls.filter((c) =>
      (c[0] as string).includes("validate-monthly-probono-code"),
    );
    expect(validateCalls).toHaveLength(1);
  });

  describe("when the code is refused at redemption", () => {
    it("shows the reason on the normal screen, never a confirmation", async () => {
      refuseAtRedemption();
      const onPaymentSuccess = jest.fn(() => Promise.resolve());
      const onProBonoCodeRefused = jest.fn();

      renderModal({ onPaymentSuccess, onProBonoCodeRefused });

      expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
      expect(screen.queryByText(/Pro bono booking confirmed/i)).not.toBeInTheDocument();
      expect(onPaymentSuccess).not.toHaveBeenCalled();
      expect(onProBonoCodeRefused).toHaveBeenCalledTimes(1);
      // Back on the screen the modal normally starts on, so the client can type another code.
      expect(await screen.findByLabelText(/Pro Bono Code/i)).toBeInTheDocument();
    });

    it("also refuses a typed code at redemption", async () => {
      refuseAtRedemption();
      const onPaymentSuccess = jest.fn(() => Promise.resolve());

      renderModal({ autoProBonoCode: null, onPaymentSuccess });

      fireEvent.change(await screen.findByLabelText(/Pro Bono Code/i), { target: { value: CODE } });
      fireEvent.click(await screen.findByText(/Redeem & book/i));

      expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
      expect(screen.queryByText(/Pro bono booking confirmed/i)).not.toBeInTheDocument();
      expect(onPaymentSuccess).not.toHaveBeenCalled();
    });

    it("shows the reason above the method choice on the phone layout", async () => {
      refuseAtRedemption();
      const onPaymentSuccess = jest.fn(() => Promise.resolve());

      renderModal({ phoneChoice: true, onPaymentSuccess });

      expect(await screen.findByText(/already been used/i)).toBeInTheDocument();
      expect(screen.queryByText(/Pro bono booking confirmed/i)).not.toBeInTheDocument();
      expect(onPaymentSuccess).not.toHaveBeenCalled();
    });

    it("does not treat a non-JSON refusal as a confirmation", async () => {
      mockPaywallFetch.mockImplementation((path: string) =>
        path.includes("validate-monthly-probono-code")
          ? jsonOnce({ valid: true, message: "ok", code_id: 7 })
          : Promise.resolve({ ok: false, status: 502, json: () => Promise.reject(new Error("not json")) }),
      );
      const onPaymentSuccess = jest.fn(() => Promise.resolve());

      renderModal({ onPaymentSuccess });

      expect(await screen.findByText(/could not be used/i)).toBeInTheDocument();
      expect(onPaymentSuccess).not.toHaveBeenCalled();
    });
  });

  it("leaves the normal flow alone when no code was handed over", async () => {
    renderModal({ autoProBonoCode: null });

    // PAYMENT_GATE: with paid booking withheld, "the normal flow" for a badged lawyer is the
    // code-entry screen directly — the method choice is skipped because there is nothing to
    // choose between. This asserted "No payment required", the pro bono card on that choice
    // screen. What the test is actually for is unchanged and still below: no auto-redeem
    // happens without a handed-over code.
    expect(await screen.findByText(/Redeem & book/i)).toBeInTheDocument();
    expect(mockPaywallFetch).not.toHaveBeenCalled();
  });
});
