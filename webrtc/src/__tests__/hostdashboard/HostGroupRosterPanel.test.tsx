import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import HostGroupRosterPanel from "../../components/SuperAdmin/Accounts/HostGroupRosterPanel";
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

describe("HostGroupRosterPanel", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it("fetches and displays the current roster on mount", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: {
        members: [{ user_id: 1, npub: "npub1abc" }, { user_id: 2, npub: "npub1def" }],
        last_event_id: null,
        last_published_at: null,
        member_count: 2,
      },
    });

    render(<HostGroupRosterPanel />);

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith("/api/superadmin/host_group/roster");
    });
    expect(await screen.findByText("2 members")).toBeInTheDocument();
    expect(screen.getByText("Never published.")).toBeInTheDocument();
  });

  it("shows an error alert if the initial fetch fails", async () => {
    mockedApi.get.mockRejectedValueOnce(new Error("boom"));

    render(<HostGroupRosterPanel />);

    await waitFor(() => {
      expect(showAlert).toHaveBeenCalledWith("mocked error", "danger");
    });
  });

  it("republishes to Nostr and refetches on success", async () => {
    mockedApi.get
      .mockResolvedValueOnce({
        data: { members: [], last_event_id: null, last_published_at: null, member_count: 0 },
      })
      .mockResolvedValueOnce({
        data: {
          members: [],
          last_event_id: "abc123",
          last_published_at: "2026-09-17T00:00:00Z",
          member_count: 0,
        },
      });
    mockedApi.post.mockResolvedValueOnce({ data: { event_id: "abc123", member_count: 0 } });

    render(<HostGroupRosterPanel />);
    await screen.findByText("Never published.");

    fireEvent.click(screen.getByText("Republish to Nostr"));

    await waitFor(() => {
      expect(mockedApi.post).toHaveBeenCalledWith("/api/superadmin/host_group/roster/republish");
    });
    expect(showAlert).toHaveBeenCalledWith("Host group roster republished to Nostr", "success");
    expect(mockedApi.get).toHaveBeenCalledTimes(2);
  });

  it("shows an error alert if republish fails", async () => {
    mockedApi.get.mockResolvedValue({
      data: { members: [], last_event_id: null, last_published_at: null, member_count: 0 },
    });
    mockedApi.post.mockRejectedValueOnce(new Error("boom"));

    render(<HostGroupRosterPanel />);
    await screen.findByText("Never published.");

    fireEvent.click(screen.getByText("Republish to Nostr"));

    await waitFor(() => {
      expect(showAlert).toHaveBeenCalledWith("mocked error", "danger");
    });
  });
});
