import { completeBridgeLogin, forgetOtherAccounts, holdsAccount } from "../../components/Auth/milBridge";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { post: jest.fn(() => Promise.resolve({ data: { status: "ok", role: "lawyer" } })) },
}));
jest.mock("../../components/Auth/applyLoginSideEffects", () => ({
  applyLoginSideEffects: jest.fn(() => "lawyer"),
}));

const CLIENT = "c".repeat(64);
const LAWYER = "l".repeat(64);
const save = (role: string, pubkey: string) =>
  localStorage.setItem(`accountInfo.${role}`, JSON.stringify({ pubkey }));

describe("bridge accounts", () => {
  beforeEach(() => localStorage.clear());

  it("holds nothing in a fresh browser", () => {
    expect(holdsAccount(LAWYER)).toBe(false);
  });

  it("holds the key when any role saved it", () => {
    save("lawyer", LAWYER);
    expect(holdsAccount(LAWYER)).toBe(true);
  });

  it("does not hold a key only a different account was saved under", () => {
    save("client", CLIENT);
    expect(holdsAccount(LAWYER)).toBe(false);
  });

  it("forgets every role saved under another key, and keeps this one", () => {
    save("client", CLIENT);
    save("lawyer", LAWYER);
    forgetOtherAccounts(LAWYER);
    expect(localStorage.getItem("accountInfo.client")).toBeNull();
    expect(localStorage.getItem("accountInfo.lawyer")).not.toBeNull();
  });

  it("a bridge sign-in as the lawyer leaves no trace of the earlier client", async () => {
    save("client", CLIENT);
    await completeBridgeLogin({
      npub: "npub1x",
      signature: "sig",
      event: { kind: 42069, created_at: 0, tags: [], content: "", pubkey: LAWYER },
    });
    expect(localStorage.getItem("accountInfo.client")).toBeNull();
  });

  it("asks the server to create a client account only when the app says so", async () => {
    const post = (await import("../../components/Utils/apiClient")).default.post as jest.Mock;
    const payload = {
      npub: "npub1x",
      signature: "sig",
      event: { kind: 42069, created_at: 0, tags: [], content: "", pubkey: CLIENT },
    };
    post.mockClear();
    await completeBridgeLogin(payload);
    expect(post.mock.calls[0][1]).not.toHaveProperty("register_if_new");

    await completeBridgeLogin({ ...payload, registerIfNew: true });
    expect(post.mock.calls[1][1]).toMatchObject({ register_if_new: true });
  });
});
