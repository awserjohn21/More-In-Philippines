import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import HostOrganizationsPanel from "../../components/SuperAdmin/Accounts/HostOrganizationsPanel";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  showAlert: jest.fn(),
}));

const mockedApi = api as jest.Mocked<typeof api>;

const notFound = () => Object.assign(new Error("not found"), { isAxiosError: true, response: { status: 404 } });

const org = (over: Record<string, unknown> = {}) => ({
  id: 1,
  slug: "main-org",
  name: "main-org",
  portal_url: "https://main-org.example",
  api_url: "https://main-org.example/backend",
  operator_npub: "npub1abc",
  relays: ["wss://nos.lol"],
  geohash: null,
  status: "pending",
  url_verified: true,
  url_verified_at: "2026-10-15T00:00:00Z",
  directory_published_at: null,
  created_at: "2026-10-15T00:00:00Z",
  updated_at: "2026-10-15T00:00:00Z",
  ...over,
});

const rowOf = (name: string) => screen.getByText(name).closest("tr") as HTMLElement;

describe("HostOrganizationsPanel", () => {
  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it("hides the registry but keeps the apply button when this instance is not the maintainer's", async () => {
    mockedApi.get.mockRejectedValueOnce(notFound());

    render(<HostOrganizationsPanel />);

    expect(await screen.findByRole("button", { name: /publish registration/i })).toBeInTheDocument();
    expect(screen.queryByText("Organizations")).not.toBeInTheDocument();
    expect(showAlert).not.toHaveBeenCalled();
  });

  it("lists organizations with their status and whether the address was proved", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: [
        org(),
        org({ id: 2, slug: "bacani", name: "Bacani Chambers", status: "active", url_verified: false }),
      ],
    });

    render(<HostOrganizationsPanel />);

    expect(await screen.findByText("main-org")).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith("/api/host/registry/organizations");
    expect(within(rowOf("main-org")).getByText("pending")).toBeInTheDocument();
    expect(within(rowOf("main-org")).getByText("Address proved")).toBeInTheDocument();
    expect(within(rowOf("Bacani Chambers")).getByText("active")).toBeInTheDocument();
    expect(within(rowOf("Bacani Chambers")).getByText("Not proved")).toBeInTheDocument();
  });

  it("disables Approve until the address is proved, and says why", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [org({ url_verified: false })] });

    render(<HostOrganizationsPanel />);

    const approve = await within(await findRow("main-org")).findByRole("button", { name: "Approve" });
    expect(approve).toBeDisabled();
    expect(approve.closest("span")).toHaveAttribute("title", expect.stringMatching(/not proved/i));
  });

  it("approves an organization and refreshes the list", async () => {
    mockedApi.get
      .mockResolvedValueOnce({ data: [org()] })
      .mockResolvedValueOnce({ data: [org({ status: "active" })] });
    mockedApi.post.mockResolvedValueOnce({ data: org({ status: "active" }) });

    render(<HostOrganizationsPanel />);
    fireEvent.click(await within(await findRow("main-org")).findByRole("button", { name: "Approve" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/registry/organizations/1/approve"),
    );
    expect(await within(await findRow("main-org")).findByText("active")).toBeInTheDocument();
    expect(showAlert).toHaveBeenCalledWith(expect.stringContaining("main-org"), "success");
  });

  it("only offers Suspend for an approved organization", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: [org(), org({ id: 2, slug: "bacani", name: "Bacani Chambers", status: "active" })],
    });

    render(<HostOrganizationsPanel />);

    const pendingRow = await findRow("main-org");
    expect(within(pendingRow).getByRole("button", { name: "Suspend" })).toBeDisabled();
    expect(within(rowOf("Bacani Chambers")).getByRole("button", { name: "Suspend" })).toBeEnabled();
  });

  it("asks before removing and does nothing if the Super Admin declines", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [org()] });
    const confirm = jest.spyOn(window, "confirm").mockReturnValue(false);

    render(<HostOrganizationsPanel />);
    fireEvent.click(await within(await findRow("main-org")).findByRole("button", { name: "Remove" }));

    expect(confirm).toHaveBeenCalled();
    expect(mockedApi.post).not.toHaveBeenCalled();
  });

  it("removes after confirmation", async () => {
    mockedApi.get.mockResolvedValue({ data: [org()] });
    mockedApi.post.mockResolvedValueOnce({ data: org({ status: "removed" }) });
    jest.spyOn(window, "confirm").mockReturnValue(true);

    render(<HostOrganizationsPanel />);
    fireEvent.click(await within(await findRow("main-org")).findByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/registry/organizations/1/remove"),
    );
  });

  it("shows the server's reason when an action fails", async () => {
    mockedApi.get.mockResolvedValueOnce({ data: [org()] });
    mockedApi.post.mockRejectedValueOnce(new Error("boom"));

    render(<HostOrganizationsPanel />);
    fireEvent.click(await within(await findRow("main-org")).findByRole("button", { name: "Approve" }));

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("mocked error", "danger"));
  });

  it("re-checks the address on request", async () => {
    mockedApi.get.mockResolvedValue({ data: [org()] });
    mockedApi.post.mockResolvedValueOnce({ data: org() });

    render(<HostOrganizationsPanel />);
    fireEvent.click(await within(await findRow("main-org")).findByRole("button", { name: "Re-check" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/registry/organizations/1/reverify"),
    );
  });

  it("reads the relays now when asked", async () => {
    mockedApi.get.mockResolvedValue({ data: [] });
    mockedApi.post.mockResolvedValueOnce({
      data: { inserted: 2, updated: 0, ignored: 1, rejected: 0, invalid: 0 },
    });

    render(<HostOrganizationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /check relays now/i }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith("/api/host/registry/sync"));
    expect(showAlert).toHaveBeenCalledWith(expect.stringContaining("2 new"), "success");
  });

  it("publishes this Host's registration", async () => {
    mockedApi.get.mockRejectedValueOnce(notFound());
    mockedApi.post.mockResolvedValueOnce({ data: { event_id: "abc123" } });

    render(<HostOrganizationsPanel />);
    fireEvent.click(await screen.findByRole("button", { name: /publish registration/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/organization/directory/republish"),
    );
    expect(showAlert).toHaveBeenCalledWith(expect.stringMatching(/registration published/i), "success");
  });

  it("shows an alert when the registry cannot be loaded for another reason", async () => {
    mockedApi.get.mockRejectedValueOnce(new Error("boom"));

    render(<HostOrganizationsPanel />);

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("mocked error", "danger"));
  });
});

async function findRow(name: string): Promise<HTMLElement> {
  const cell = await screen.findByText(name);
  return cell.closest("tr") as HTMLElement;
}
