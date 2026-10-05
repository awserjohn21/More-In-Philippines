import { applyLoginSideEffects } from "../../components/Auth/applyLoginSideEffects";
import { UnifiedLoginResponse } from "../../components/Auth/loginPolicy";
import { useAffidavitState, useTokenState } from "../../components/States/AuthStates";
import { useTabPermissionState } from "../../components/States/TabPermissionStates";
import { getAccountInfoKey, getActiveAuthContext } from "../../components/Utils/AuthContext";
import { LoginSigner } from "../../components/Utils/nostrLogin";

function response(overrides: Partial<UnifiedLoginResponse>): UnifiedLoginResponse {
  return {
    status: "ok",
    role: "client",
    message: "Login successful",
    npub: "npub1abc",
    token: "tok",
    approval_status: "approved",
    rejection_feedback: null,
    ...overrides,
  };
}

function nsecSigner(overrides: Partial<LoginSigner> = {}): LoginSigner {
  return {
    npub: "npub1abc",
    pubkeyHex: "deadbeef",
    signerType: "nsec",
    nsec: "nsec1secret",
    sign: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  useTokenState.getState().clearAccessToken();
  useTokenState.setState({ authContext: null });
});


describe("applyLoginSideEffects", () => {
  it("sets the access token, npub, and auth context, and returns the role", () => {
    const role = applyLoginSideEffects(
      response({ role: "client", token: "the-token", npub: "npub1client" }),
      nsecSigner({ npub: "npub1client" })
    );

    expect(role).toBe("client");
    expect(useTokenState.getState().accessToken).toBe("the-token");
    expect(useTokenState.getState().npub).toBe("npub1client");
    expect(getActiveAuthContext()).toBe("client");
  });

  // The server is renaming the Host's role "super_admin" -> "host" in stages. The browser keeps its own
  // context keys (accountInfo.super_admin is already in every Host's storage), so a "host" response must
  // land in the same place a "super_admin" one does, and tell the caller it is the same role.
  it("treats a 'host' response exactly like 'super_admin'", () => {
    const fromHost = applyLoginSideEffects(
      response({ role: "host" as never, npub: "npub1host" }),
      nsecSigner({ npub: "npub1host" })
    );

    expect(fromHost).toBe("super_admin");
    expect(getActiveAuthContext()).toBe("super_admin");
    expect(localStorage.getItem(getAccountInfoKey("super_admin"))).not.toBeNull();
    expect(localStorage.getItem("accountInfo.host")).toBeNull();
  });

  it("invalidates the cached tab matrix for a 'host' login, as for 'super_admin'", () => {
    // Asserted on the store's state, not with a spy: Zustand copies functions into each new state
    // object, so restoring a spy would leave a dead mock behind for every later test.
    useTabPermissionState.setState({ status: "ready" });
    applyLoginSideEffects(response({ role: "host" as never }), nsecSigner());
    expect(useTabPermissionState.getState().status).toBe("idle");
  });

  it("sets npub even for client — a gap the old CLogin.tsx had", () => {
    applyLoginSideEffects(response({ role: "client", npub: "npub1client" }), nsecSigner());
    expect(useTokenState.getState().npub).toBe("npub1client");
  });

  it("does not overwrite the access token for a staff pending_approval (no token issued)", () => {
    useTokenState.getState().setAccessToken("stale-token");
    applyLoginSideEffects(
      response({ role: "paralegal", status: "pending_approval", token: null }),
      nsecSigner()
    );
    expect(useTokenState.getState().accessToken).toBe("stale-token");
  });

  it("seeds the affidavit npub for lawyer, and only lawyer", () => {
    applyLoginSideEffects(response({ role: "lawyer", npub: "npub1lawyer" }), nsecSigner());
    expect(useAffidavitState.getState().formData.npub).toBe("npub1lawyer");
  });

  it("does not seed the affidavit npub for client", () => {
    useAffidavitState.getState().setFormData("npub", "");
    applyLoginSideEffects(response({ role: "client", npub: "npub1client" }), nsecSigner());
    expect(useAffidavitState.getState().formData.npub).toBe("");
  });

  it("persists the nsec for an nsec signer", () => {
    applyLoginSideEffects(
      response({ role: "client" }),
      nsecSigner({ pubkeyHex: "abc123", nsec: "nsec1thesecret" })
    );
    const stored = JSON.parse(localStorage.getItem(getAccountInfoKey("client")) ?? "{}");
    expect(stored.nsec).toBe("nsec1thesecret");
    expect(stored.pubkey).toBe("abc123");
    expect(stored.signerType).toBe("nsec");
  });

  it("stores NO nsec key for a nip-07 signer — guards the silent-reauth contract", () => {
    applyLoginSideEffects(
      response({ role: "super_admin" }),
      nsecSigner({ signerType: "nip-07", nsec: undefined })
    );
    const stored = JSON.parse(localStorage.getItem(getAccountInfoKey("super_admin")) ?? "{}");
    expect(stored.signerType).toBe("nip-07");
    expect("nsec" in stored).toBe(false);
  });

  // `useTokenState` already carries a global subscription (TabPermissionStates.tsx) that
  // invalidates the tab store whenever `authContext` *changes* — which would mask the
  // explicit invalidate() inside `applyLoginSideEffects` if it fired for every test here.
  // Seeding `authContext` to the target role *before* logging in (a "re-login as the same
  // role" scenario — permissions may have changed server-side even though the role didn't)
  // keeps the subscription's diff check silent, so only the explicit call is left able to
  // flip `status`. Asserting on `status` rather than spying on `invalidate` directly, since
  // zustand's `set()` copies the store's methods forward into each new state object — a
  // `jest.spyOn` mutation on one snapshot silently propagates into later ones and survives
  // `jest.restoreAllMocks()`, corrupting call counts across tests in this file.
  it("invalidates the tab store for a Host role even on a same-role re-login", () => {
    useTokenState.getState().setAuthContext("super_admin");
    useTabPermissionState.setState({ status: "ready" });
    applyLoginSideEffects(response({ role: "super_admin" }), nsecSigner());
    expect(useTabPermissionState.getState().status).toBe("idle");
  });

  it("leaves the tab store alone for client or lawyer on a same-role re-login", () => {
    useTokenState.getState().setAuthContext("client");
    useTabPermissionState.setState({ status: "ready" });
    applyLoginSideEffects(response({ role: "client" }), nsecSigner());
    expect(useTabPermissionState.getState().status).toBe("ready");
  });
});