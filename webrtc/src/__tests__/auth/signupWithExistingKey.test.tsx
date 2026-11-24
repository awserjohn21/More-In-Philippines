import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import CSignup from "../../components/Client/Auth/CSignup";
import CGenerateKey from "../../components/Client/Auth/CGenerateKey";
import { usePendingKeyState, useRegisterState } from "../../components/States/AuthStates";
import { publishMetadata } from "../../components/Utils/NostrUtilsMan";
import { publishMetadataExtension } from "../../components/Utils/NostrUtilsExt";
import { generateSecretKey } from "nostr-tools";

const mockNavigate = jest.fn();

jest.mock("react-router-dom", () => {
  const actual = jest.requireActual("react-router-dom");
  return { ...actual, useNavigate: () => mockNavigate };
});

jest.mock("../../config/api", () => ({ API_URL: "http://localhost:6969" }), { virtual: true });

jest.mock("nostr-tools", () => ({
  generateSecretKey: jest.fn(() => new Uint8Array(32)),
  getPublicKey: jest.fn(() => "generated-pubkey-hex"),
  nip19: {
    nsecEncode: jest.fn(() => "nsec1generated"),
    npubEncode: jest.fn(() => "npub1generated"),
  },
}));

jest.mock("../../components/Utils/NostrUtilsMan", () => ({
  publishMetadata: jest.fn(),
}));

jest.mock("../../components/Utils/NostrUtilsExt", () => ({
  publishMetadataExtension: jest.fn(),
}));

// The real signer needs nostr-tools and a challenge from the server; what matters here is that
// the signup post carries the proof for whichever key is being registered.
const FAKE_PROOF = { npub: "npub1proof", signature: "sig", event: { content: "challenge" } };
const mockSignChallenge = jest.fn();
const mockSignerForKey = jest.fn();
jest.mock("../../components/Utils/nostrLogin", () => ({
  signChallenge: (...args: unknown[]) => mockSignChallenge(...args),
  signerForKey: (...args: unknown[]) => mockSignerForKey(...args),
}));

const mockedAxiosPost = jest.fn().mockResolvedValue({ data: {} });
// `create` is stubbed because the shell this page renders under now reaches `apiClient`
// (AuthPageShell -> BrandGlyph -> BrandingState), which calls `axios.create` at module scope.
// A mock without it fails the whole suite at import time, before any test runs.
jest.mock("axios", () => {
  const instance = {
    post: (...args: unknown[]) => mockedAxiosPost(...args),
    get: jest.fn().mockResolvedValue({ data: {} }),
    put: jest.fn().mockResolvedValue({ data: {} }),
    interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  };
  return {
    __esModule: true,
    default: {
      post: (...args: unknown[]) => mockedAxiosPost(...args),
      create: () => instance,
    },
  };
});

const mockPublishMetadata = publishMetadata as jest.Mock;
const mockPublishMetadataExtension = publishMetadataExtension as jest.Mock;

function renderAt(Component: React.ComponentType, path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Component />
    </MemoryRouter>
  );
}

beforeEach(() => {
  usePendingKeyState.getState().clearPendingKey();
  useRegisterState.getState().clearFormData();
  mockedAxiosPost.mockClear();
  mockSignerForKey.mockReset().mockResolvedValue({ npub: "npub1proof" });
  mockSignChallenge.mockReset().mockResolvedValue(FAKE_PROOF);
});

describe("CSignup — role chooser", () => {
  it("shows the role chooser, not the name form, when there is no pending key", () => {
    renderAt(CSignup, "/signup");
    expect(screen.getByText(/create an account/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /looking for a lawyer/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /i am a lawyer/i })).toBeInTheDocument();
    expect(screen.queryByText(/full name/i)).not.toBeInTheDocument();
  });

  it("names the product MoreInLaw in the header", () => {
    renderAt(CSignup, "/signup");
    expect(screen.getByText("MOREINLAW")).toBeInTheDocument();
    expect(screen.queryByText(/auto ?drafter/i)).not.toBeInTheDocument();
  });

  it("shows the chooser when a pending key is present too, not the name form", () => {
    usePendingKeyState.getState().setPendingKey({ npub: "npub1abc", nsec: "nsec1abc", signerType: "nsec" });
    renderAt(CSignup, "/signup");

    expect(screen.getByRole("button", { name: /looking for a lawyer/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /i am a lawyer/i })).toBeInTheDocument();
    expect(screen.queryByText(/full name/i)).not.toBeInTheDocument();
  });

  it("dismisses the chooser into the name form on 'Looking for a lawyer', keeping the pending key", async () => {
    const user = userEvent.setup();
    usePendingKeyState.getState().setPendingKey({ npub: "npub1abc", nsec: "nsec1abc", signerType: "nsec" });
    renderAt(CSignup, "/signup");

    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
    expect(usePendingKeyState.getState().npub).toBe("npub1abc");
  });

  it("navigates to /admin/signup on 'I am a lawyer' without touching the pending key", async () => {
    const user = userEvent.setup();
    usePendingKeyState.getState().setPendingKey({ npub: "npub1abc", nsec: "nsec1abc", signerType: "nsec" });
    renderAt(CSignup, "/signup");

    await user.click(screen.getByRole("button", { name: /i am a lawyer/i }));

    expect(mockNavigate).toHaveBeenCalledWith("/admin/signup");
    expect(usePendingKeyState.getState().npub).toBe("npub1abc");
  });

  it("also dismisses the chooser into the name form when there is no pending key", async () => {
    const user = userEvent.setup();
    renderAt(CSignup, "/signup");

    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    expect(screen.getByLabelText(/full name/i)).toBeInTheDocument();
  });
});

describe("CSignup — country", () => {
  it("picks the country from the shared list rather than free text", async () => {
    const user = userEvent.setup();
    renderAt(CSignup, "/signup");
    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    await user.type(screen.getByRole("combobox", { name: /country/i }), "Phil");
    await user.click(await screen.findByRole("option", { name: /philippines/i }));

    expect(useRegisterState.getState().formData.country).toBe("Philippines");
  });
});

// The key screen creates the account on arrival, and only for a visitor who filled in the
// form, so each test starts with a name in the store instead of clicking a button.
describe("CGenerateKey — publishes the country chosen at signup", () => {
  beforeEach(() => {
    useRegisterState.getState().setFormData("name", "Test Client");
  });

  it("includes the country in the profile signed with the nsec", async () => {
    useRegisterState.getState().setFormData("country", "Philippines");
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(mockPublishMetadata).toHaveBeenCalledWith(
      "nsec1generated",
      expect.objectContaining({ country: "Philippines" })
    );
  });

  it("includes the country in the profile signed through the extension", async () => {
    useRegisterState.getState().setFormData("country", "Philippines");
    usePendingKeyState.getState().setPendingKey({ npub: "npub1ext", signerType: "nip-07" });
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(mockPublishMetadataExtension).toHaveBeenCalledWith(
      expect.objectContaining({ country: "Philippines" })
    );
  });

  it("leaves the country out, not blank, when none was picked", async () => {
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(mockPublishMetadata).toHaveBeenCalledTimes(1);
    expect(mockPublishMetadata.mock.calls[0][1].country).toBeUndefined();
  });
});

describe("CGenerateKey — registers a supplied key instead of generating one", () => {
  beforeEach(() => {
    useRegisterState.getState().setFormData("name", "Test Client");
  });

  it("generates a fresh keypair when there is no pending key", async () => {
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(generateSecretKey).toHaveBeenCalled();
    expect(mockedAxiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/api/signup"),
      expect.objectContaining({ npub: "npub1generated", is_lawyer: false, login: FAKE_PROOF })
    );
    expect(mockSignerForKey).toHaveBeenCalledWith("nsec1generated");
    expect(mockPublishMetadata).toHaveBeenCalledWith("nsec1generated", expect.anything());
    expect(await screen.findByDisplayValue("npub1generated")).toBeInTheDocument();
  });

  it("registers the pending key (nsec) instead of generating a new one", async () => {
    usePendingKeyState.getState().setPendingKey({
      npub: "npub1pending",
      nsec: "nsec1pending",
      signerType: "nsec",
    });
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(generateSecretKey).not.toHaveBeenCalled();
    expect(mockedAxiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/api/signup"),
      expect.objectContaining({ npub: "npub1pending", is_lawyer: false, login: FAKE_PROOF })
    );
    expect(mockSignerForKey).toHaveBeenCalledWith("nsec1pending");
    expect(mockPublishMetadata).toHaveBeenCalledWith("nsec1pending", expect.anything());
    expect(mockPublishMetadataExtension).not.toHaveBeenCalled();
    expect(await screen.findByDisplayValue("npub1pending")).toBeInTheDocument();
    // Consumed — a second signup attempt in this session must not reuse it.
    expect(usePendingKeyState.getState().npub).toBeNull();
  });

  it("registers a pending nip-07 key (no nsec) by signing metadata through the extension", async () => {
    usePendingKeyState.getState().setPendingKey({ npub: "npub1ext", signerType: "nip-07" });
    renderAt(CGenerateKey, "/generatekey");

    await screen.findByText(/your account is ready/i);

    expect(mockedAxiosPost).toHaveBeenCalledWith(
      expect.stringContaining("/api/signup"),
      expect.objectContaining({ npub: "npub1ext", is_lawyer: false, login: FAKE_PROOF })
    );
    expect(mockSignerForKey).toHaveBeenCalledWith("");
    expect(mockPublishMetadataExtension).toHaveBeenCalledTimes(1);
    expect(mockPublishMetadata).not.toHaveBeenCalled();
    // No nsec to show, and no password field claiming to hold one.
    expect(screen.queryByDisplayValue(/^nsec1/)).not.toBeInTheDocument();
    expect(await screen.findByText(/stays in your nostr extension/i)).toBeInTheDocument();
  });
});