import { render, screen, waitFor, fireEvent } from "@testing-library/react";

import AccountRosterPanel from "../../components/SuperAdmin/Accounts/AccountRosterPanel";
import api from "../../components/Utils/apiClient";

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
  extractApiError: jest.fn(() => "error"),
  extractApiErrorCode: jest.fn(() => undefined),
}));

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(),
}));

const mockApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

const roster = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    user_id: i + 1,
    npub: `npub1paralegal${String(i).padStart(3, "0")}`,
    persona: "paralegal" as const,
    full_name: `Paralegal ${i + 1}`,
    department: null,
    deactivated_at: null,
  }));

const mount = async (n: number) => {
  mockApi.get.mockResolvedValue({ data: roster(n) });
  render(<AccountRosterPanel />);
  await waitFor(() => expect(mockApi.get).toHaveBeenCalled());
};

describe("paging the paralegal roster", () => {
  beforeEach(() => jest.clearAllMocks());

  it("shows at most one page of accounts at a time", async () => {
    await mount(14);
    expect(await screen.findByText("Paralegal 1")).toBeInTheDocument();
    expect(screen.queryByText("Paralegal 7")).not.toBeInTheDocument();
  });

  it("reports the range and the total, not just the page", async () => {
    await mount(14);
    expect(await screen.findByText("1–6 of 14")).toBeInTheDocument();
  });

  it("moves to the next page", async () => {
    await mount(14);
    await screen.findByText("Paralegal 1");
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText("Paralegal 7")).toBeInTheDocument();
    expect(screen.queryByText("Paralegal 1")).not.toBeInTheDocument();
  });

  it("shows no controls for a single page", async () => {
    // A lone disabled "1" reads as broken.
    await mount(3);
    await screen.findByText("Paralegal 1");
    expect(screen.queryByRole("button", { name: /next page/i })).not.toBeInTheDocument();
  });

  it("keeps the last page usable when the roster shrinks under it", async () => {
    // The regression a stored page index causes: delete the last row of the last page and the
    // list renders blank with the pager pointing past the end.
    mockApi.delete.mockResolvedValue({ data: {} });

    await mount(7);
    await screen.findByText("Paralegal 1");
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(await screen.findByText("Paralegal 7")).toBeInTheDocument();

    // The refetch after deleting returns the shorter roster, collapsing page 2 out of existence.
    mockApi.get.mockResolvedValue({ data: roster(6) });
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));
    fireEvent.click(screen.getByRole("button", { name: /^delete$/i }));

    await waitFor(() => expect(screen.getByText("1–6 of 6")).toBeInTheDocument());
    expect(screen.getByText("Paralegal 1")).toBeInTheDocument();
  });
});
