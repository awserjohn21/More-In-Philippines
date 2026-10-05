import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import ClientsPage from "../../components/Admin/Clients/ClientsPage";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";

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
  // Names keyed by npub, so two matters for the same client resolve to one name.
  fetchMetadata: jest.fn((hex: string) =>
    Promise.resolve(hex === "npub1maria" ? { display_name: "Maria Santos" } : null),
  ),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };

const MATTER_A = {
  id: 100,
  client_id: 7,
  client_npub: "npub1maria",
  title: "Consultation matter",
  status: "open",
  created_at: "2026-08-01T00:00:00Z",
  consultations: 3,
  last_consultation: "2026-09-10T10:00:00Z",
  next_consultation: null,
  awaiting_confirmation: 1,
};
// The same client, a second matter: the case the old client-id grouping could not represent.
const MATTER_B = {
  ...MATTER_A,
  id: 200,
  title: "Pro bono request",
  consultations: 1,
  awaiting_confirmation: 0,
};

const BOOKING = (over: Record<string, unknown>) => ({
  id: 1,
  client_id: 7,
  client_npub: "npub1maria",
  matter_id: 100,
  start_time: "2099-01-05T09:00:00Z",
  end_time: "2099-01-05T10:00:00Z",
  status: "booked",
  attorney_confirmed: false,
  payment_tier: null,
  payment_proof_key: null,
  ...over,
});

function wireApi(opts: { matters?: unknown[]; bookings?: unknown[]; bookingsFail?: boolean } = {}) {
  mockedApi.get.mockImplementation((url: string) => {
    if (url === "/api/matters") return Promise.resolve({ data: opts.matters ?? [MATTER_A, MATTER_B] });
    if (url === "/db_api/lawyer_bookings") {
      return opts.bookingsFail
        ? Promise.reject(new Error("bookings down"))
        : Promise.resolve({ data: opts.bookings ?? [BOOKING({})] });
    }
    return Promise.reject(new Error(`unexpected url: ${url}`));
  });
  mockedApi.post.mockResolvedValue({ data: {} });
}

describe("Clients tab, built on matters", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("asks the server for the lawyer's open matters instead of grouping bookings itself", async () => {
    wireApi();
    render(<ClientsPage />);

    await screen.findAllByText("Maria Santos");
    expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", { params: { status: "open" } });
  });

  it("shows one card per matter, so a client with two matters appears twice", async () => {
    wireApi();
    render(<ClientsPage />);

    expect(await screen.findAllByText("Maria Santos")).toHaveLength(2);
    expect(screen.getByText(/Consultation matter · opened/)).toBeInTheDocument();
    expect(screen.getByText(/Pro bono request · opened/)).toBeInTheDocument();
    expect(screen.getByText("2 matters")).toBeInTheDocument();
  });

  it("shows the statistics the server computed, not numbers derived here", async () => {
    wireApi({ matters: [MATTER_A], bookings: [] });
    render(<ClientsPage />);

    await screen.findByText("Maria Santos");
    // `consultations: 3` comes straight off the matter; with no bookings loaded the page could
    // not have worked it out for itself.
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("attaches a waiting request to its own matter, not to the client's other one", async () => {
    wireApi({ bookings: [BOOKING({ id: 9, matter_id: 200 })] });
    render(<ClientsPage />);

    await screen.findAllByText("Maria Santos");
    const cards = screen.getAllByText(/opened/).map((el) => el.closest(".MuiCard-root") as HTMLElement);
    const consultation = cards.find((c) => within(c).queryByText(/Consultation matter/));
    const proBono = cards.find((c) => within(c).queryByText(/Pro bono request/));

    expect(within(proBono!).getByText("Awaiting your confirmation")).toBeInTheDocument();
    expect(within(consultation!).queryByText("Awaiting your confirmation")).not.toBeInTheDocument();
  });

  it("still renders every matter when the bookings request fails, just without pending requests", async () => {
    wireApi({ bookingsFail: true });
    render(<ClientsPage />);

    expect(await screen.findAllByText("Maria Santos")).toHaveLength(2);
    expect(screen.queryByText("Awaiting your confirmation")).not.toBeInTheDocument();
  });

  it("says so when the lawyer has no matters", async () => {
    wireApi({ matters: [], bookings: [] });
    render(<ClientsPage />);

    expect(await screen.findByText(/No matters yet/)).toBeInTheDocument();
  });

  it("confirming a request removes it and drops the awaiting count", async () => {
    wireApi({ matters: [MATTER_A], bookings: [BOOKING({ id: 5 })] });
    render(<ClientsPage />);

    await screen.findByText("Awaiting your confirmation");
    expect(screen.getByText("1 awaiting your confirmation")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.queryByText("Awaiting your confirmation")).not.toBeInTheDocument());
    expect(mockedApi.post).toHaveBeenCalledWith("/db_api/confirm_booking/5");
    expect(screen.queryByText(/awaiting your confirmation/)).not.toBeInTheDocument();
    expect(showAlert).toHaveBeenCalledWith("Booking confirmed", "success");
  });
});
