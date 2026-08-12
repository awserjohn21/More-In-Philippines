import { setNamespacedAccountInfo } from "../../components/Utils/AuthContext";
import { performNostrLogin, signerFromNsec } from "../../components/Utils/nostrLogin";
import { silentLogin } from "../../components/Utils/silentReauth";

jest.mock("../../components/Utils/nostrLogin", () => ({
  ...jest.requireActual("../../components/Utils/nostrLogin"),
  signerFromNsec: jest.fn(),
  performNostrLogin: jest.fn(),
}));

const mockSignerFromNsec = signerFromNsec as jest.Mock;
const mockPerformNostrLogin = performNostrLogin as jest.Mock;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mockSignerFromNsec.mockReturnValue({
    npub: "npub1abc",
    pubkeyHex: "deadbeef",
    signerType: "nsec",
    nsec: "nsec1secret",
    sign: jest.fn(),
  });
});

describe("silentLogin", () => {
  it("returns null when no nsec is stored for the role", async () => {
    const result = await silentLogin("super_admin");
    expect(result).toBeNull();
    expect(mockPerformNostrLogin).not.toHaveBeenCalled();
  });

  it("re-signs with the stored nsec and returns the new session on success", async () => {
    setNamespacedAccountInfo("tech_admin", { nsec: "nsec1secret" });
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      token: "fresh-token",
      npub: "npub1abc",
      approval_status: "approved",
    });

    const result = await silentLogin("tech_admin");

    expect(result).toEqual({
      token: "fresh-token",
      npub: "npub1abc",
      approval_status: "approved",
    });
    expect(mockPerformNostrLogin).toHaveBeenCalledTimes(1);
    const call = mockPerformNostrLogin.mock.calls[0][0];
    expect(call.endpoint).toContain("/api/login/verify_tech_admin");
    // Must use a client that bypasses apiClient's 401 interceptor, or a failed re-auth would
    // recurse into another refresh attempt.
    expect(call.http).not.toBe(undefined);
  });

  it("returns null when the server responds without a token (pending/rejected)", async () => {
    setNamespacedAccountInfo("paralegal", { nsec: "nsec1secret" });
    mockPerformNostrLogin.mockResolvedValue({ status: "pending_approval", token: null });

    const result = await silentLogin("paralegal");
    expect(result).toBeNull();
  });

  it("returns null and swallows the error when the request throws", async () => {
    setNamespacedAccountInfo("super_admin", { nsec: "nsec1secret" });
    mockPerformNostrLogin.mockRejectedValue(new Error("network down"));

    const result = await silentLogin("super_admin");
    expect(result).toBeNull();
  });

  it("guards concurrent re-auth per role, not globally", async () => {
    setNamespacedAccountInfo("super_admin", { nsec: "nsec1secret" });
    setNamespacedAccountInfo("tech_admin", { nsec: "nsec1secret" });

    let resolveSuperAdmin: (v: unknown) => void;
    mockPerformNostrLogin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSuperAdmin = resolve;
        })
    );
    mockPerformNostrLogin.mockResolvedValueOnce({
      status: "ok",
      token: "tech-admin-token",
      npub: "npub1abc",
      approval_status: "approved",
    });

    const superAdminPromise = silentLogin("super_admin");
    // A concurrent re-auth for a *different* role must proceed rather than being blocked by
    // the in-flight super_admin call — the guard used to be one shared boolean by accident of
    // the three original files being separate modules.
    const techAdminResult = await silentLogin("tech_admin");
    expect(techAdminResult?.token).toBe("tech-admin-token");

    resolveSuperAdmin!({ status: "ok", token: "super-admin-token", npub: "npub1abc" });
    const superAdminResult = await superAdminPromise;
    expect(superAdminResult?.token).toBe("super-admin-token");
  });

  it("blocks a second concurrent re-auth for the SAME role", async () => {
    setNamespacedAccountInfo("super_admin", { nsec: "nsec1secret" });

    let resolveFirst: (v: unknown) => void;
    mockPerformNostrLogin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );

    const first = silentLogin("super_admin");
    const second = await silentLogin("super_admin");

    expect(second).toBeNull();
    expect(mockPerformNostrLogin).toHaveBeenCalledTimes(1);

    resolveFirst!({ status: "ok", token: "tok", npub: "npub1abc" });
    await first;
  });
});