/**
 * The lawyer's Wallet tab, XBTPay section: a store ID and an API key only (the server is the
 * operator's), the three permissions the key may have, and the store check's answer shown
 * as returned.
 */
import { render, screen, fireEvent } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { MemoryRouter } from "react-router-dom";

import WalletSettings from "../../components/ProfileSettings/components/Wallet";
import { lightTheme } from "../../theme";

const mockPaywallFetch = jest.fn();
jest.mock("../../components/Utils/paywallClient", () => ({
  __esModule: true,
  paywallFetch: (...a: unknown[]) => mockPaywallFetch(...a),
}));

const mockShowAlert = jest.fn();
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: (...a: unknown[]) => mockShowAlert(...a),
  showConfirm: jest.fn(),
}));

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { patch: jest.fn(() => Promise.resolve({ data: {} })) },
  extractApiError: jest.fn(() => "error"),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  fetchMetadata: jest.fn(() => Promise.resolve({})),
  convertToHex: jest.fn(() => "ab".repeat(32)),
}));

jest.mock("../../components/Utils/NostrUtilsMan", () => ({
  __esModule: true,
  publishMetadata: jest.fn(() => Promise.resolve()),
  publishMetadataExtension: jest.fn(() => Promise.resolve()),
}));

const json = (body: unknown) => Promise.resolve({ ok: true, json: () => Promise.resolve(body) });

const renderWallet = (path = "/profile") =>
  render(
    <MemoryRouter initialEntries={[path]}>
    <ThemeProvider theme={lightTheme}>
      <WalletSettings
        npub="npub1test"
        lnUrl=""
        setLnUrl={() => {}}
        isLawyer
        consultationFee={50000}
        setConsultationFee={() => {}}
        btcpayUrl=""
        setBtcpayUrl={() => {}}
        btcpayStoreId="STORE1"
        setBtcpayStoreId={() => {}}
        btcpayConfigured={false}
        nwcConfigured={false}
      />
    </ThemeProvider>
    </MemoryRouter>,
  );

describe("Wallet tab · XBTPay", () => {
  beforeEach(() => {
    mockPaywallFetch.mockReset();
    mockShowAlert.mockReset();
    localStorage.setItem("accountInfo", JSON.stringify({ signerType: "nsec", nsec: "x" }));
  });

  it("names the three permissions and has no server URL field", () => {
    renderWallet();
    expect(screen.getByText("XBTPay")).toBeInTheDocument();
    expect(screen.getByText("Create invoice")).toBeInTheDocument();
    expect(screen.getByText("View invoices")).toBeInTheDocument();
    expect(screen.getByText("View store settings")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Server URL/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText("Store ID")).toBeInTheDocument();
    expect(screen.getByLabelText("API key")).toBeInTheDocument();
  });

  it("lists the permissions one under another inside the app, side by side on the site", () => {
    const { unmount } = renderWallet("/app/profile");
    expect(getComputedStyle(screen.getByText("Create invoice").closest("ul")!).flexDirection).toBe("column");
    unmount();
    renderWallet("/profile");
    expect(getComputedStyle(screen.getByText("Create invoice").closest("ul")!).flexDirection).toBe("row");
  });

  it("has no Lightning set-up under XBTPay", () => {
    renderWallet();
    expect(screen.queryByText(/connect your own Lightning Fork node to your store in XBTPay/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "How to connect your node" })).not.toBeInTheDocument();
  });

  it("shows the store check's reason as returned when the key is refused", async () => {
    mockPaywallFetch.mockImplementation(() =>
      json({ reachable: false, code: "XBTPAY_KEY_TOO_POWERFUL", reason: "This key can do more than it should: canmodifystoresettings." }),
    );
    renderWallet();
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "key-123" } });
    fireEvent.click(screen.getByRole("button", { name: /Save payment settings/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This key can do more than it should: canmodifystoresettings.",
    );
    const probeBody = JSON.parse(
      (mockPaywallFetch.mock.calls.find(([path]) => path === "/probe-btcpay")![1] as { body: string }).body,
    );
    expect(probeBody.btcpay_url).toBeUndefined();
  });

  it("says what the store takes when the key is accepted", async () => {
    mockPaywallFetch.mockImplementation(() => json({ reachable: true, onchain: true, lightning: true }));
    renderWallet();
    fireEvent.change(screen.getByLabelText("API key"), { target: { value: "key-123" } });
    fireEvent.click(screen.getByRole("button", { name: /Save payment settings/i }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("On-chain");
    expect(status).not.toHaveTextContent("Lightning");
  });
});
