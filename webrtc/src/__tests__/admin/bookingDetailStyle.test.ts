import { paymentLabel } from "../../components/Admin/Calendar/bookingDetailStyle";

describe("paymentLabel", () => {
  it("calls a pro bono booking pro bono", () => {
    expect(paymentLabel("pro_bono", false)).toBe("Pro bono");
  });

  it("calls anything the client reported themselves self-reported", () => {
    expect(paymentLabel("lud16_manual_confirm", false)).toBe("Self-reported payment");
    expect(paymentLabel(null, true)).toBe("Self-reported payment");
  });

  it("calls every other payment paid", () => {
    expect(paymentLabel("nwc_verify", false)).toBe("Paid");
    expect(paymentLabel("lud21_direct", false)).toBe("Paid");
  });
});
