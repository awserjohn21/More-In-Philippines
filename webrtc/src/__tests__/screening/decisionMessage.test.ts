import { decisionMessageText, sendDecisionMessage } from "../../components/Screening/decisionMessage";
import { requestAppDecisionMessage } from "../../components/Auth/milBridge";
import { getNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { MlsChatSocket } from "../../components/Utils/mlsChatSocket";

jest.mock("../../components/Auth/milBridge", () => ({
  __esModule: true,
  requestAppDecisionMessage: jest.fn(),
}));
jest.mock("../../components/Utils/AuthContext", () => ({
  __esModule: true,
  getNamespacedAccountInfo: jest.fn(),
}));
jest.mock("../../components/Utils/mlsChatSocket", () => ({
  __esModule: true,
  MlsChatSocket: jest.fn(),
}));

const APPROVED = { clientNpub: "npub1client", status: "approved" as const, lawyerId: 3, notes: null };

describe("decisionMessageText", () => {
  // Wire contract with MoreInLaw - Offline, which turns exactly this last line into a button.
  it("ends an approval with the booking link on its own line", () => {
    expect(decisionMessageText(APPROVED, "https://morein.ph")).toBe(
      "Your pro bono request was approved. Book your free consultation:\nhttps://morein.ph/app/book/3?probono=1",
    );
  });

  it("gives a rejection's reason only when there is one, and never a link", () => {
    const rejected = { ...APPROVED, status: "rejected" as const };
    expect(decisionMessageText({ ...rejected, notes: " Income above the limit. " }, "https://morein.ph")).toBe(
      "Your pro bono request was not approved.\nReason: Income above the limit.",
    );
    expect(decisionMessageText({ ...rejected, notes: "  " }, "https://morein.ph")).toBe(
      "Your pro bono request was not approved.",
    );
  });
});

describe("sendDecisionMessage", () => {
  it("asks the app to send it when the lawyer signed in from the app, which leaves no key here", async () => {
    (getNamespacedAccountInfo as jest.Mock).mockReturnValue({ signerType: "vd-bridge" });
    (requestAppDecisionMessage as jest.Mock).mockReturnValue(Promise.resolve(true));

    await expect(sendDecisionMessage(APPROVED, 1000)).resolves.toBe(true);
    expect(requestAppDecisionMessage).toHaveBeenCalledWith(APPROVED, 1000);
    expect(MlsChatSocket).not.toHaveBeenCalled();
  });
});
