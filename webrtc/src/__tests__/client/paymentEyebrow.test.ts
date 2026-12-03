import { paymentEyebrow } from "../../components/Client/paymentEyebrow";

describe("paymentEyebrow", () => {
  it("names a Lightning offer payment as such while it is open", () => {
    expect(paymentEyebrow("onchain-wait", "bolt12")).toBe("Pay in Bitcoin · Lightning offer");
  });

  it("keeps On-chain for the on-chain ways to pay", () => {
    expect(paymentEyebrow("onchain-wait", "xbtpay")).toBe("Pay in Bitcoin · On-chain");
    expect(paymentEyebrow("onchain-wait", null)).toBe("Pay in Bitcoin · On-chain");
  });

  it("is unchanged for the other steps", () => {
    expect(paymentEyebrow("terms", "bolt12")).toBe("Pay in Bitcoin · Review terms");
    expect(paymentEyebrow("error", null)).toBe("Something went wrong");
  });
});
