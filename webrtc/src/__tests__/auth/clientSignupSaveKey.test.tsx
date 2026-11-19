import { StrictMode } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import CSignup from "../../components/Client/Auth/CSignup";
import CGenerateKey from "../../components/Client/Auth/CGenerateKey";
import { usePendingKeyState, useProfileState, useRegisterState } from "../../components/States/AuthStates";
import { publishMetadata } from "../../components/Utils/NostrUtilsMan";
import { downloadBlob } from "../../components/Utils/downloadFile";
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

jest.mock("../../components/Utils/downloadFile", () => ({
  downloadBlob: jest.fn(),
}));

// The real signer needs nostr-tools and a challenge from the server; what matters here is that
// the signup post carries whatever proof it returns, and that a failure to sign stops the signup.
const FAKE_PROOF = { npub: "npub1generated", signature: "sig", event: { content: "challenge" } };
const mockSignChallenge = jest.fn();
const mockSignerForKey = jest.fn();
jest.mock("../../components/Utils/nostrLogin", () => ({
  signChallenge: (...args: unknown[]) => mockSignChallenge(...args),
  signerForKey: (...args: unknown[]) => mockSignerForKey(...args),
}));

const mockedAxiosPost = jest.fn().mockResolvedValue({ data: {} });
// `isAxiosError` because the failure path narrows the error with `extractApiError`.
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
      isAxiosError: () => false,
    },
  };
});

const mockPublishMetadata = publishMetadata as jest.Mock;
const mockDownloadBlob = downloadBlob as jest.Mock;

function renderForm(path = "/signup") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CSignup />
    </MemoryRouter>
  );
}

function renderKeyScreen(path = "/generatekey", { strict = false } = {}) {
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/generatekey" element={<CGenerateKey />} />
        <Route path="/signup" element={<p>Signup page</p>} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  mockSignerForKey.mockReset().mockResolvedValue({ npub: "npub1generated" });
  mockSignChallenge.mockReset().mockResolvedValue(FAKE_PROOF);
  usePendingKeyState.getState().clearPendingKey();
  useRegisterState.getState().clearFormData();
  useProfileState.getState().clearFormData();
});

describe("Client signup form", () => {
  it("shows step 1 of 2 and a single Create my account button", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    expect(screen.getByText(/step 1 of 2/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create my account/i })).toBeInTheDocument();
    expect(screen.queryByText(/generate keys/i)).not.toBeInTheDocument();
  });

  it("goes to the key screen once a name is entered", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    await user.type(screen.getByLabelText(/full name/i), "Test Client");
    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(mockNavigate).toHaveBeenCalledWith("/generatekey");
  });

  it("keeps the redirect on the way to the key screen", async () => {
    const user = userEvent.setup();
    renderForm("/signup?role=client&redirect=%2Fsession%2Froom1");
    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    await user.type(screen.getByLabelText(/full name/i), "Test Client");
    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(mockNavigate).toHaveBeenCalledWith("/generatekey?redirect=%2Fsession%2Froom1");
  });

  it("does not continue without a name", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.click(screen.getByRole("button", { name: /looking for a lawyer/i }));

    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe("Client key screen", () => {
  beforeEach(() => {
    useRegisterState.getState().setFormData("name", "Test Client");
  });

  it("creates the account once on arrival, even under StrictMode", async () => {
    renderKeyScreen("/generatekey", { strict: true });

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(generateSecretKey).toHaveBeenCalledTimes(1);
    expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
  });

  it("sends a visitor with no name back to signup and creates nothing", async () => {
    useRegisterState.getState().clearFormData();
    renderKeyScreen();

    expect(await screen.findByText("Signup page")).toBeInTheDocument();
    expect(generateSecretKey).not.toHaveBeenCalled();
    expect(mockedAxiosPost).not.toHaveBeenCalled();
  });

  it("shows the real steps while the account is being created, not the key", async () => {
    mockedAxiosPost.mockReturnValueOnce(new Promise(() => {}));
    renderKeyScreen();

    expect(await screen.findByText("Secret key made")).toBeInTheDocument();
    expect(screen.getByText(/saving your account/i)).toBeInTheDocument();
    expect(screen.getByText("Publishing your profile")).toBeInTheDocument();
    expect(screen.queryByLabelText(/keep private/i)).not.toBeInTheDocument();
  });

  it("unlocks Continue only after the save box is ticked", async () => {
    const user = userEvent.setup();
    renderKeyScreen();
    await screen.findByText(/your account is ready/i);

    const continueButton = screen.getByRole("button", { name: /continue to log in/i });
    expect(continueButton).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /saved my secret key/i }));
    expect(continueButton).toBeEnabled();

    await user.click(continueButton);
    expect(mockNavigate).toHaveBeenCalledWith("/login");
  });

  it("keeps the redirect when continuing to log in", async () => {
    const user = userEvent.setup();
    renderKeyScreen("/generatekey?redirect=%2Fsession%2Froom1");
    await screen.findByText(/your account is ready/i);

    await user.click(screen.getByRole("checkbox", { name: /saved my secret key/i }));
    await user.click(screen.getByRole("button", { name: /continue to log in/i }));

    expect(mockNavigate).toHaveBeenCalledWith("/login?redirect=%2Fsession%2Froom1");
  });

  it("offers no Back button or log-in link once the account exists", async () => {
    renderKeyScreen();
    await screen.findByText(/your account is ready/i);

    expect(screen.queryByRole("button", { name: /^back$/i })).not.toBeInTheDocument();
    expect(screen.queryByText(/already have keys/i)).not.toBeInTheDocument();
  });

  it("downloads the secret key as a text file", async () => {
    const user = userEvent.setup();
    renderKeyScreen();
    await screen.findByText(/your account is ready/i);

    await user.click(screen.getByRole("button", { name: /download/i }));

    expect(mockDownloadBlob).toHaveBeenCalledTimes(1);
    const [blob, filename] = mockDownloadBlob.mock.calls[0];
    expect(filename).toBe("moreinlaw-secret-key.txt");
    const text = await readBlob(blob);
    expect(text).toContain("nsec1generated");
    expect(text).toContain("npub1generated");
  });

  it("marks the step that failed when saving fails, and retries with the same key", async () => {
    const user = userEvent.setup();
    mockedAxiosPost.mockRejectedValueOnce(new Error("Network Error"));
    renderKeyScreen();

    expect(await screen.findByText(/couldn't save your account/i)).toBeInTheDocument();
    // Nothing was created, so there is no key worth saving and nothing to continue to yet.
    expect(screen.queryByLabelText(/keep private/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /continue to log in/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(generateSecretKey).toHaveBeenCalledTimes(1);
    expect(mockedAxiosPost).toHaveBeenCalledTimes(2);
    for (const [, body] of mockedAxiosPost.mock.calls) {
      expect(body).toEqual(expect.objectContaining({ npub: "npub1generated" }));
    }
  });

  it("proves the new key with a signed challenge, so the server accepts the account", async () => {
    renderKeyScreen();

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(mockSignerForKey).toHaveBeenCalledWith("nsec1generated");
    expect(mockedAxiosPost).toHaveBeenCalledWith(
      "http://localhost:6969/api/signup",
      expect.objectContaining({ npub: "npub1generated", login: FAKE_PROOF }),
    );
  });

  it("creates nothing when the challenge cannot be signed, and signs again on retry", async () => {
    const user = userEvent.setup();
    mockSignChallenge.mockRejectedValueOnce(new Error("Signing was cancelled"));
    renderKeyScreen();

    expect(await screen.findByText(/couldn't save your account/i)).toBeInTheDocument();
    expect(mockedAxiosPost).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(mockSignChallenge).toHaveBeenCalledTimes(2);
    expect(mockedAxiosPost).toHaveBeenCalledTimes(1);
  });

  it("keeps the key on screen when only the profile publish failed, then retries", async () => {
    const user = userEvent.setup();
    mockPublishMetadata.mockRejectedValueOnce(new Error("relays down"));
    renderKeyScreen();

    expect(await screen.findByText(/couldn't publish your profile/i)).toBeInTheDocument();
    expect(screen.getByText("Account saved")).toBeInTheDocument();
    // The account already exists at this point, so its key must stay savable while retrying.
    expect(screen.getByLabelText(/keep private/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(mockPublishMetadata).toHaveBeenCalledTimes(2);
  });

  it("lets an extension key continue straight away, with nothing to save", async () => {
    usePendingKeyState.getState().setPendingKey({ npub: "npub1ext", signerType: "nip-07" });
    renderKeyScreen();

    expect(await screen.findByText(/your account is ready/i)).toBeInTheDocument();
    expect(screen.getByText(/stays in your nostr extension/i)).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /continue to log in/i })).toBeEnabled();
  });
});
