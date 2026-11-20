import { paymentLabel } from "../../components/Admin/Calendar/bookingDetailStyle";

describe("paymentLabel", () => {
  it("calls a pro bono booking pro bono", () => {
    expect(paymentLabel("pro_bono", false)).toBe("Pro bono");
  });

  // The pasted preimage is checked against the invoice by the server, so it is a real payment.
  it("calls a payment proven by a pasted preimage paid", () => {
    expect(paymentLabel("lud16_manual_confirm", false)).toBe("Paid with payment proof");
  });

  it("calls an older booking paid by screenshot a screenshot payment", () => {
    expect(paymentLabel(null, true)).toBe("Screenshot payment");
  });

  it("calls every other payment paid", () => {
    expect(paymentLabel("nwc_verify", false)).toBe("Paid");
    expect(paymentLabel("lud21_direct", false)).toBe("Paid");
  });
});
