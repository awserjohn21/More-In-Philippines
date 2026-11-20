import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";

import ClientsPage from "../../components/Admin/Clients/ClientsPage";
import api from "../../components/Utils/apiClient";
import { fetchMetadataMany } from "../../components/Utils/NostrUtilsGlobal";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn() },
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadataMany: jest.fn(),
}));

const mockedApi = api as unknown as { get: jest.Mock };

const MARIA = {
  id: 100, client_id: 7, client_npub: "npub1maria", title: "Consultation matter", status: "open",
  created_at: "2026-07-22T00:00:00Z", consultations: 3, last_consultation: "2020-07-26T09:00:00Z",
  next_consultation: null, awaiting_confirmation: 2,
};
const JUAN = {
  ...MARIA, id: 200, client_id: 8, client_npub: "npub1juan", consultations: 1,
  last_consultation: "2020-06-01T10:00:00Z", next_consultation: "2099-01-05T09:00:00Z", awaiting_confirmation: 0,
};
const PAULO = {
  ...MARIA, id: 300, client_id: 9, client_npub: "npub1paulo", consultations: 2, awaiting_confirmation: 0,
};
const NAMES: Record<string, string> = { npub1maria: "Maria Santos", npub1juan: "Juan Dela Cruz", npub1paulo: "Paulo Garcia" };

beforeEach(() => {
  jest.clearAllMocks();
  (fetchMetadataMany as jest.Mock).mockImplementation((hexes: string[]) =>
    Promise.resolve(new Map(hexes.map((h) => [h, { display_name: NAMES[h] }]))));
  mockedApi.get.mockImplementation((url: string) => {
    if (url === "/api/matters") {
      return Promise.resolve({ data: { items: [MARIA, JUAN, PAULO], total: 3, counts: { all: 3, verify: 1, booked: 1 }, awaiting: 2 } });
    }
    return Promise.resolve({ data: [] });
  });
});

const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><ClientsPage /></MemoryRouter>);

describe("Clients tab in the embed", () => {
  it("shows a row per client with the latest status and consult count", async () => {
    renderAt("/app/admin/clients");
    const maria = (await screen.findByText("Maria Santos")).closest('[data-testid="client-card"]') as HTMLElement;
    expect(maria).toHaveTextContent("Completed · 3 consults");
    expect(maria).not.toHaveTextContent(/verification/);
    const juan = screen.getByText("Juan Dela Cruz").closest('[data-testid="client-card"]') as HTMLElement;
    expect(within(juan).getByText("Scheduled")).toBeInTheDocument();
    const paulo = screen.getByText("Paulo Garcia").closest('[data-testid="client-card"]') as HTMLElement;
    expect(within(paulo).getByText("Completed")).toBeInTheDocument();
  });

  it("titles the page as the phone app does, without the website heading", async () => {
    renderAt("/app/admin/clients");
    await screen.findAllByTestId("client-card");
    expect(screen.queryByText("Active matters")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Clients" })).toBeInTheDocument();
  });

  it("filters the cards by the search box", async () => {
    renderAt("/app/admin/clients");
    await screen.findByText("Maria Santos");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search clients" }), "juan");
    expect(screen.queryByText("Maria Santos")).not.toBeInTheDocument();
    expect(screen.getByText("Juan Dela Cruz")).toBeInTheDocument();
  });

  it("offers the existing filters as pills and asks the server when one is picked", async () => {
    renderAt("/app/admin/clients");
    await screen.findByText("Maria Santos");
    expect(screen.queryByRole("button", { name: /^To verify/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Booked/ }));
    expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", {
      params: { status: "open", limit: 5, offset: 0, filter: "booked" },
    });
    expect(screen.getByRole("button", { name: /^Booked/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the client file when a card is tapped", async () => {
    renderAt("/app/admin/clients");
    fireEvent.click((await screen.findByText("Maria Santos")).closest("button") as HTMLElement);
    expect(await screen.findByRole("article", { name: "Client file" })).toBeInTheDocument();
  });

  it("leaves the desktop list without cards or a search box", async () => {
    renderAt("/admin/clients");
    await screen.findAllByText("Maria Santos");
    expect(screen.queryByTestId("client-card")).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });
});
