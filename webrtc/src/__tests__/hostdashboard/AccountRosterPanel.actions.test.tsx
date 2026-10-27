import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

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
}));

const mockApi = api as unknown as { get: jest.Mock; post: jest.Mock; delete: jest.Mock };

const ROSTER = [
  { user_id: 1, npub: "npub1maria", persona: "paralegal", full_name: "Maria Santos", department: "Intake", deactivated_at: null },
  { user_id: 2, npub: "npub1ana", persona: "paralegal", full_name: "Ana Lim", department: "Intake", deactivated_at: "2026-10-01T00:00:00Z" },
];

function setViewport(isPhone: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: isPhone,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

beforeEach(() => {
  jest.clearAllMocks();
  setViewport(false);
  mockApi.get.mockResolvedValue({ data: ROSTER });
  mockApi.delete.mockResolvedValue({ data: {} });
});

const card = (name: string) => screen.findByRole("listitem", { name });

describe("AccountRosterPanel actions", () => {
  it("shows the department, and Deactivated beside it, in one pill", async () => {
    render(<AccountRosterPanel />);

    expect(within(await card("Maria Santos")).getByText("Intake")).toBeInTheDocument();
    expect(within(await card("Maria Santos")).queryByText("Deactivated")).not.toBeInTheDocument();
    expect(within(await card("Ana Lim")).getByText("Deactivated")).toBeInTheDocument();
    expect(within(await card("Ana Lim")).getByRole("button", { name: "Reactivate" })).toBeInTheDocument();
  });

  it("asks in the row before deleting, and Cancel keeps the account", async () => {
    render(<AccountRosterPanel />);
    const row = await card("Maria Santos");

    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    expect(within(row).getByText("Delete Maria Santos? This can't be undone.")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));

    expect(within(row).queryByText(/can't be undone/)).not.toBeInTheDocument();
    expect(mockApi.delete).not.toHaveBeenCalled();
  });

  it("deletes once confirmed in the row", async () => {
    render(<AccountRosterPanel />);
    const row = await card("Maria Santos");

    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith("/api/host/accounts/npub1maria"));
  });

  it("puts a phone's actions behind a menu", async () => {
    setViewport(true);
    render(<AccountRosterPanel />);
    const row = await card("Maria Santos");

    expect(within(row).queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "More actions for Maria Santos" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Deactivate" })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Delete" }));

    expect(await within(row).findByText("Delete Maria Santos? This can't be undone.")).toBeInTheDocument();
  });
});
