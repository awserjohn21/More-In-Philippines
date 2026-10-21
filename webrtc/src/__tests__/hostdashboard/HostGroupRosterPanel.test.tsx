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

  it("shows today's member count, not the last publish's", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: {
        current_member_count: 41,
        last_event_id: null,
        last_published_at: null,
        member_count: 0,
      },
    });

    render(<HostGroupRosterPanel />);

    await waitFor(() => {
      expect(mockedApi.get).toHaveBeenCalledWith("/api/host/organization/roster");
    });
    expect(await screen.findByText("41 members")).toBeInTheDocument();
    expect(screen.getByText("Never published.")).toBeInTheDocument();
  });

  it("says how many the last publish listed when that differs from today", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: {
        current_member_count: 41,
        last_event_id: "abc123def456789",
        last_published_at: "2026-09-17T00:00:00Z",
        member_count: 39,
      },
    });

    render(<HostGroupRosterPanel />);

    expect(await screen.findByText("41 members")).toBeInTheDocument();
    expect(screen.getByText(/39 members at that publish/)).toBeInTheDocument();
  });

  it("does not repeat the count when the last publish is up to date", async () => {
    mockedApi.get.mockResolvedValueOnce({
      data: {
        current_member_count: 41,
        last_event_id: "abc123def456789",
        last_published_at: "2026-09-17T00:00:00Z",
        member_count: 41,
      },
    });

    render(<HostGroupRosterPanel />);

    expect(await screen.findByText("41 members")).toBeInTheDocument();
    expect(screen.getByText(/Last published/)).toBeInTheDocument();
    expect(screen.queryByText(/at that publish/)).not.toBeInTheDocument();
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
        data: { current_member_count: 0, last_event_id: null, last_published_at: null, member_count: 0 },
      })
      .mockResolvedValueOnce({
        data: {
          current_member_count: 0,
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
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/organization/roster/republish");
    });
    expect(showAlert).toHaveBeenCalledWith("Host group roster republished to Nostr", "success");
    expect(mockedApi.get).toHaveBeenCalledTimes(2);
  });

  it("shows an error alert if republish fails", async () => {
    mockedApi.get.mockResolvedValue({
      data: { current_member_count: 0, last_event_id: null, last_published_at: null, member_count: 0 },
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
