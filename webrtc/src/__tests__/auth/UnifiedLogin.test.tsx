import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import UnifiedLogin from "../../components/Auth/UnifiedLogin";
import { applyLoginSideEffects } from "../../components/Auth/applyLoginSideEffects";
import {
  NoExtensionError,
  performNostrLogin,
  signerFromExtension,
  signerFromNsec,
} from "../../components/Utils/nostrLogin";
import { EMPTY_BRANDING, useBrandingState } from "../../components/States/BrandingState";

const mockNavigate = jest.fn();

jest.mock("../../components/Utils/AlertContext", () => ({ showAlert: jest.fn() }));

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("../../components/Utils/nostrLogin", () => ({
  ...jest.requireActual("../../components/Utils/nostrLogin"),
  signerFromNsec: jest.fn(),
  signerFromExtension: jest.fn(),
  performNostrLogin: jest.fn(),
}));

jest.mock("../../components/Auth/applyLoginSideEffects", () => ({
  applyLoginSideEffects: jest.fn(),
}));

const mockSignerFromNsec = signerFromNsec as jest.Mock;
const mockSignerFromExtension = signerFromExtension as jest.Mock;
const mockPerformNostrLogin = performNostrLogin as jest.Mock;
const mockApplyLoginSideEffects = applyLoginSideEffects as jest.Mock;

const NSEC_STUB = {
  npub: "npub1abc",
  pubkeyHex: "deadbeef",
  signerType: "nsec",
  nsec: "nsec1secret",
  sign: jest.fn(),
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <UnifiedLogin />
    </MemoryRouter>
  );
}

beforeEach(() => {
  mockSignerFromNsec.mockReturnValue(NSEC_STUB);
  mockApplyLoginSideEffects.mockImplementation((resp) => resp.role);
});

describe("UnifiedLogin", () => {
  it("logs a client in and navigates to /home when there is no redirect", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      role: "client",
      message: "Login successful",
      npub: "npub1abc",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    });

    renderAt("/login");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/home"));
    expect(mockApplyLoginSideEffects).toHaveBeenCalledWith(
      expect.objectContaining({ role: "client" }),
      NSEC_STUB
    );
  });

  it("logs a client in and honors a sanitized ?redirect= over /home", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      role: "client",
      message: null,
      npub: "npub1abc",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    });

    renderAt("/login?redirect=/session/abc123");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/session/abc123"));
  });

  it("ignores a protocol-relative ?redirect= (open redirect) and falls back to /home", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      role: "client",
      message: null,
      npub: "npub1abc",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    });

    renderAt("/login?redirect=//evil.com");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/home"));
  });

  it("logs a lawyer in and navigates to /admin/dashboard", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      role: "lawyer",
      message: "Login successful",
      npub: "npub1lawyer",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    });

    renderAt("/login");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/admin/dashboard"));
  });

  it("refuses any session for a key reported lost and shows the server's message", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 403,
        data: { error: "This key was reported lost. Verify again with a new key.", code: "KEY_COMPROMISED" },
      },
    });

    renderAt("/login");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    expect(await screen.findByText(/This key was reported lost/)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("a pending paralegal sees an in-page panel instead of navigating", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockResolvedValue({
      status: "pending_approval",
      role: "paralegal",
      message: "Your account is pending approval.",
      npub: "npub1abc",
      token: null,
      approval_status: "pending",
      rejection_feedback: null,
    });

    renderAt("/login");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    expect(await screen.findByText(/your account is pending approval/i)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    // The form is gone; only the reset action remains.
    expect(screen.queryByLabelText(/secret key/i, { selector: "input" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /use a different key/i })).toBeInTheDocument();
  });

  it("shows a signup hand-off, not an auto-navigation, on USER_NOT_FOUND", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockRejectedValue({
      isAxiosError: true,
      response: { status: 404, data: { error: "This key isn't registered", code: "USER_NOT_FOUND" } },
      message: "Request failed",
    });

    renderAt("/login");

    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    expect(await screen.findByText(/this key isn't registered/i)).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /create an account/i })).toBeInTheDocument();
    // Still on the login form — this is a fork in the road, not a terminal panel.
    expect(screen.getByLabelText(/secret key/i, { selector: "input" })).toBeInTheDocument();
  });

  it("navigates to /signup only after the user clicks through, not automatically", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockRejectedValue({
      isAxiosError: true,
      response: { status: 404, data: { error: "not registered", code: "USER_NOT_FOUND" } },
    });

    renderAt("/login");
    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));
    await screen.findByRole("button", { name: /create an account/i });

    expect(mockNavigate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /create an account/i }));
    expect(mockNavigate).toHaveBeenCalledWith("/signup");
  });

  describe("registering a key that has no account", () => {
    const notFound = {
      isAxiosError: true,
      response: { status: 404, data: { error: "This key isn't registered", code: "USER_NOT_FOUND" } },
    };
    const clientLogin = {
      status: "ok",
      role: "client",
      message: "Login successful",
      npub: "npub1abc",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    };

    async function pasteUnregisteredKey() {
      const user = userEvent.setup();
      mockPerformNostrLogin.mockReset();
      mockPerformNostrLogin.mockRejectedValueOnce(notFound);
      renderAt("/login");
      await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
      await user.click(screen.getByRole("button", { name: /log in/i }));
      await screen.findByRole("button", { name: /register this key as a client/i });
      return user;
    }

    it("never asks the server to register on the first attempt", async () => {
      await pasteUnregisteredKey();
      expect(mockPerformNostrLogin).toHaveBeenCalledTimes(1);
      expect(mockPerformNostrLogin.mock.calls[0][0].registerIfNew).toBeFalsy();
    });

    it("names the key it read, so a mistyped one can be spotted before anything is created", async () => {
      await pasteUnregisteredKey();
      expect(screen.getByText(/npub1abc/)).toBeInTheDocument();
    });

    it("signs in again with registerIfNew and lands the new client on /home", async () => {
      const user = await pasteUnregisteredKey();
      mockPerformNostrLogin.mockResolvedValueOnce(clientLogin);

      await user.click(screen.getByRole("button", { name: /register this key as a client/i }));

      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/home"));
      expect(mockPerformNostrLogin).toHaveBeenCalledTimes(2);
      expect(mockPerformNostrLogin.mock.calls[1][0]).toMatchObject({
        signer: NSEC_STUB,
        endpoint: "/api/login/verify_unified",
        registerIfNew: true,
      });
    });

    it("clears the pasted key once the account is registered", async () => {
      const user = await pasteUnregisteredKey();
      mockPerformNostrLogin.mockResolvedValueOnce(clientLogin);
      await user.click(screen.getByRole("button", { name: /register this key as a client/i }));
      await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
      expect(screen.getByLabelText(/secret key/i, { selector: "input" })).toHaveValue("");
    });
  });

  it("shows an error for a generic (non-404) failure without a signup link", async () => {
    const user = userEvent.setup();
    mockPerformNostrLogin.mockRejectedValue({
      isAxiosError: true,
      response: { status: 401, data: { error: "Invalid signature", code: "INVALID_SIGNATURE" } },
    });

    renderAt("/login");
    await user.type(screen.getByLabelText(/secret key/i, { selector: "input" }), "nsec1secret");
    await user.click(screen.getByRole("button", { name: /log in/i }));

    expect(await screen.findByText(/invalid signature/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create an account/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /register this key/i })).not.toBeInTheDocument();
  });

  it("warns and does not call the endpoint when no NIP-07 extension is present", async () => {
    const user = userEvent.setup();
    mockSignerFromExtension.mockRejectedValue(new NoExtensionError());

    renderAt("/login");
    await user.click(screen.getByRole("button", { name: /use a nostr browser extension/i }));

    expect(await screen.findByText(/no nostr extension found/i)).toBeInTheDocument();
    expect(mockPerformNostrLogin).not.toHaveBeenCalled();
  });

  it("logs in via a NIP-07 extension using the signer it returns", async () => {
    const user = userEvent.setup();
    const extensionSigner = { ...NSEC_STUB, signerType: "nip-07", nsec: undefined };
    mockSignerFromExtension.mockResolvedValue(extensionSigner);
    mockPerformNostrLogin.mockResolvedValue({
      status: "ok",
      role: "client",
      message: null,
      npub: "npub1abc",
      token: "tok",
      approval_status: "approved",
      rejection_feedback: null,
    });

    renderAt("/login");
    await user.click(screen.getByRole("button", { name: /use a nostr browser extension/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/home"));
    expect(mockApplyLoginSideEffects).toHaveBeenCalledWith(
      expect.objectContaining({ role: "client" }),
      extensionSigner
    );
  });
});

describe("UnifiedLogin header", () => {
  afterEach(() => useBrandingState.setState({ branding: EMPTY_BRANDING, loaded: false }));

  it("names the product MoreInLaw, in the portal bars' capitals", () => {
    renderAt("/login");
    expect(screen.getByText("MOREINLAW")).toBeInTheDocument();
    expect(screen.queryByText(/auto ?drafter/i)).not.toBeInTheDocument();
  });

  it("shows a Host's own name instead", () => {
    useBrandingState.getState().set({ ...EMPTY_BRANDING, product_name: "Cruz Law" });
    renderAt("/login");
    expect(screen.getByText("CRUZ LAW")).toBeInTheDocument();
  });
});