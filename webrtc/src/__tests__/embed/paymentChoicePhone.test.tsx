import { fireEvent, render, screen } from "@testing-library/react";

import PaymentModal from "../../components/Client/Calendar/PaymentModal";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(() => Promise.resolve({ data: {} })), post: jest.fn(() => Promise.resolve({ data: {} })) },
  extractApiError: jest.fn(() => "error"),
  extractApiErrorCode: jest.fn(() => undefined),
}));
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(),
}));

// Payments are off in this suite: the phone choice must still list the paid route, disabled.
jest.mock("../../components/Client/Calendar/paymentsGate", () => ({
  __esModule: true,
  PAYMENTS_ENABLED: false,
  PAYMENTS_DISABLED_TITLE: "Payment is being worked on",
  PAYMENTS_DISABLED_BODY: "ask your lawyer for one.",
  NO_BOOKING_ROUTE_BODY: "not currently issuing pro bono codes",
}));

const props = {
  isOpen: true,
  embedded: true,
  onClose: jest.fn(),
  lawyerId: "7",
  lawyerBadged: true,
  selectedDate: new Date("2026-10-01T09:00:00Z"),
  timeSlotDisplay: "9:00 AM",
  slotStartTime: new Date("2026-10-01T09:00:00Z"),
  slotEndTime: new Date("2026-10-01T09:50:00Z"),
};

describe("PaymentModal phone choice", () => {
  beforeEach(() => jest.clearAllMocks());

  it("shows the three radio cards with the paid one disabled and explained", () => {
    render(<PaymentModal {...props} phoneChoice />);
    expect(screen.getByRole("radio", { name: /I have a pro bono code/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Request pro bono/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Pay for this consult/ })).toBeDisabled();
    expect(screen.getByText("Payments are off on this server.")).toBeInTheDocument();
  });

  it("keeps the choice up even with payments off (desktop would skip straight to code entry)", () => {
    render(<PaymentModal {...props} phoneChoice />);
    expect(screen.getByRole("button", { name: "Choose how to book" })).toBeDisabled();
  });

  it("Request pro bono hands off to the supplied action", () => {
    const onRequestProBono = jest.fn();
    render(<PaymentModal {...props} phoneChoice onRequestProBono={onRequestProBono} />);
    fireEvent.click(screen.getByRole("radio", { name: /Request pro bono/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onRequestProBono).toHaveBeenCalled();
  });

  it("Change backs out to the schedule", () => {
    render(<PaymentModal {...props} phoneChoice />);
    fireEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(props.onClose).toHaveBeenCalled();
  });

  it("without phoneChoice the desktop flow is unchanged", () => {
    render(<PaymentModal {...props} />);
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  });
});
