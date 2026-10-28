import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import DirectoryRegistrationPanel from "../../components/SuperAdmin/Accounts/DirectoryRegistrationPanel";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { post: jest.fn() },
  extractApiError: jest.fn(() => "mocked error"),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  showAlert: jest.fn(),
}));

const mockedApi = api as unknown as { post: jest.Mock };

describe("DirectoryRegistrationPanel", () => {
  afterEach(() => jest.clearAllMocks());

  it("publishes this Host's registration and says it is waiting for the maintainer", async () => {
    mockedApi.post.mockResolvedValueOnce({ data: { event_id: "abc123" } });

    render(<DirectoryRegistrationPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Publish registration" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/host/organization/directory/republish"),
    );
    expect(await screen.findByText(/Registration sent\. Waiting for the MoreInLaw maintainer/)).toBeInTheDocument();
  });

  it("shows the server's reason when publishing fails", async () => {
    mockedApi.post.mockRejectedValueOnce(new Error("boom"));

    render(<DirectoryRegistrationPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Publish registration" }));

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith("mocked error", "danger"));
    expect(screen.queryByText(/Registration sent/)).not.toBeInTheDocument();
  });
});
