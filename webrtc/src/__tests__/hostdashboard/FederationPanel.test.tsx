import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import FederationPanel from "../../components/SuperAdmin/Accounts/FederationPanel";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));
jest.mock("../../components/Utils/AlertContext", () => ({ showAlert: jest.fn() }));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

const org = (over: Record<string, unknown> = {}) => ({
  id: 1, coord: "c1", slug: "alpha", name: "Alpha Law", url: "https://alpha.example", source: "relay",
  proof_status: "proved", proof_error: null, peer_status: "none", verified_by_us: false, note: null,
  verified_by_count: 2, is_self: false, ...over,
});

const state = (over = {}) => ({
  last_published_set_id: null, last_published_coords: ["a", "b"], last_sync_at: null, last_sync_error: null, ...over,
});

const serve = (orgs: unknown[], st = state()) =>
  mockedApi.get.mockResolvedValue({ data: { orgs, state: st } });

const rowOf = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;

beforeEach(() => {
  jest.clearAllMocks();
  window.matchMedia = jest.fn().mockImplementation((q: string) => ({
    matches: false, media: q, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  }));
});

describe("FederationPanel", () => {
  it("shows the status line and the organizations with proof, peer and count", async () => {
    serve(
      [org(), org({ id: 2, name: "Beta Law", proof_status: "failed", proof_error: "no answer", peer_status: "pending", verified_by_count: 0 })],
      state({ last_sync_error: "relays: down" }),
    );
    render(<FederationPanel />);
    expect(await screen.findByText("Alpha Law")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/Last error: relays: down/);
    expect(screen.getByRole("status")).toHaveTextContent(/2 organization/);
    expect(within(rowOf("Alpha Law")).getByText("Address proved")).toBeInTheDocument();
    expect(within(rowOf("Beta Law")).getByText("Not proved").closest("span[title]")).toHaveAttribute("title", "no answer");
    expect(within(rowOf("Beta Law")).getByText("Peer requested")).toBeInTheDocument();
  });

  it("filters the list", async () => {
    serve([
      org(),
      org({ id: 2, name: "Beta Law", verified_by_us: true }),
      org({ id: 3, name: "Gamma Law", peer_status: "blocked" }),
      org({ id: 4, name: "Delta Law", proof_status: "failed" }),
    ]);
    render(<FederationPanel />);
    await screen.findByText("Alpha Law");
    fireEvent.click(screen.getByRole("button", { name: "Verified by us" }));
    expect(screen.queryByText("Alpha Law")).not.toBeInTheDocument();
    expect(screen.getByText("Beta Law")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hidden" }));
    expect(screen.getByText("Gamma Law")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Failed proof" }));
    expect(screen.getByText("Delta Law")).toBeInTheDocument();
    expect(screen.queryByText("Gamma Law")).not.toBeInTheDocument();
  });

  it("verifies with an optional private note", async () => {
    serve([org()]);
    mockedApi.post.mockResolvedValue({ data: {} });
    render(<FederationPanel />);
    await screen.findByText("Alpha Law");
    fireEvent.click(within(rowOf("Alpha Law")).getByRole("button", { name: "Verify" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/Private note/), { target: { value: "met them" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Verify" }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/federation/orgs/1/verify", { note: "met them" }),
    );
  });

  it("unverifies, accepts a peer and hides", async () => {
    serve([org({ verified_by_us: true })]);
    mockedApi.post.mockResolvedValue({ data: {} });
    mockedApi.delete.mockResolvedValue({ data: {} });
    render(<FederationPanel />);
    await screen.findByText("Alpha Law");
    const row = rowOf("Alpha Law");
    fireEvent.click(within(row).getByRole("button", { name: "Unverify" }));
    await waitFor(() => expect(mockedApi.delete).toHaveBeenCalledWith("/api/host/federation/orgs/1/verify"));
    await waitFor(() => expect(within(rowOf("Alpha Law")).getByRole("button", { name: "Accept peer" })).toBeEnabled());
    fireEvent.click(within(rowOf("Alpha Law")).getByRole("button", { name: "Accept peer" }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/federation/orgs/1/peer", { status: "active" }),
    );
    await waitFor(() => expect(within(rowOf("Alpha Law")).getByRole("button", { name: "Hide" })).toBeEnabled());
    fireEvent.click(within(rowOf("Alpha Law")).getByRole("button", { name: "Hide" }));
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/federation/orgs/1/peer", { status: "blocked" }),
    );
  });

  it("disables actions with a reason for the own site and unproved organizations", async () => {
    serve([org({ is_self: true, name: "Self Law" }), org({ id: 2, name: "Beta Law", proof_status: "unchecked" })]);
    render(<FederationPanel />);
    await screen.findByText("Self Law");
    const verifySelf = within(rowOf("Self Law")).getByRole("button", { name: "Verify" });
    expect(verifySelf).toBeDisabled();
    expect(verifySelf.closest("span")).toHaveAttribute("title", "This is your own organization.");
    const verifyBeta = within(rowOf("Beta Law")).getByRole("button", { name: "Verify" });
    expect(verifyBeta).toBeDisabled();
    expect(verifyBeta.closest("span")).toHaveAttribute("title", "Its address is not proved yet.");
  });

  it("adds an organization by URL and checks now", async () => {
    serve([org()]);
    mockedApi.post
      .mockResolvedValueOnce({ data: org({ id: 9, name: "New Org", proof_status: "unchecked", proof_error: "No signed registration found for this key" }) })
      .mockResolvedValueOnce({ data: { skipped: null, registrations_seen: 3, peers_polled: 1, proofs_run: 2, published: false, errors: [] } });
    render(<FederationPanel />);
    await screen.findByText("Alpha Law");
    const add = screen.getByRole("button", { name: "Add organization" });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Organization address"), { target: { value: " https://new.example " } });
    fireEvent.click(add);
    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/federation/orgs", { url: "https://new.example" }),
    );
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/not proved yet/), "success"));
    fireEvent.click(screen.getByRole("button", { name: "Check now" }));
    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith("/api/host/federation/sync"));
  });

  it("surfaces a load error", async () => {
    mockedApi.get.mockRejectedValue(new Error("boom"));
    render(<FederationPanel />);
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("mocked error", "danger"));
  });
});
