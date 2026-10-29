import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import ClientsPage from "../../components/Admin/Clients/ClientsPage";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";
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

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const mockedMany = fetchMetadataMany as jest.Mock;

const LONG_NPUB = "npub1juanjuanjuanjuanjuanjuantail1";

const MARIA = {
  id: 100,
  client_id: 7,
  client_npub: "npub1maria",
  title: "Consultation matter",
  status: "open",
  created_at: "2026-07-22T00:00:00Z",
  consultations: 3,
  last_consultation: "2020-07-26T09:00:00Z",
  next_consultation: null,
  awaiting_confirmation: 2,
};
const JUAN = {
  ...MARIA,
  id: 200,
  client_id: 8,
  client_npub: LONG_NPUB,
  consultations: 2,
  last_consultation: "2020-06-01T10:00:00Z",
  next_consultation: "2099-01-05T09:00:00Z",
  awaiting_confirmation: 0,
};

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  total: 21,
  counts: { all: 21, verify: 1, booked: 1 },
  awaiting: 6,
  ...over,
});

const BOOKING = (over: Record<string, unknown>) => ({
  id: 1,
  client_id: 7,
  client_npub: "npub1maria",
  matter_id: 100,
  start_time: "2020-07-25T08:00:00Z",
  end_time: "2020-07-25T09:00:00Z",
  status: "booked",
  attorney_confirmed: false,
  payment_tier: null,
  payment_proof_key: null,
  ...over,
});

const MARIA_BOOKINGS = [
  BOOKING({ id: 1 }),
  BOOKING({ id: 2, start_time: "2020-07-26T08:00:00Z", end_time: "2020-07-26T09:00:00Z" }),
  BOOKING({ id: 3, attorney_confirmed: true, start_time: "2020-06-01T09:00:00Z", end_time: "2020-06-01T10:00:00Z" }),
];
const JUAN_BOOKINGS = [
  BOOKING({ id: 9, matter_id: 200, client_npub: LONG_NPUB, attorney_confirmed: true, start_time: "2099-01-05T09:00:00Z", end_time: "2099-01-05T10:00:00Z" }),
];

type GetConfig = { params?: Record<string, unknown> };

function wireApi(opts: {
  matters?: (params: Record<string, unknown>) => Promise<unknown>;
  bookings?: Record<number, unknown[]>;
} = {}) {
  mockedApi.get.mockImplementation((url: string, config: GetConfig = {}) => {
    const params = config.params ?? {};
    if (url === "/api/matters") {
      return opts.matters ? opts.matters(params) : Promise.resolve({ data: page([MARIA, JUAN]) });
    }
    if (url === "/db_api/lawyer_bookings") {
      if (params.matter_id === undefined) return Promise.reject(new Error("whole booking history requested"));
      const byMatter = opts.bookings ?? { 100: MARIA_BOOKINGS, 200: JUAN_BOOKINGS };
      return Promise.resolve({ data: byMatter[params.matter_id as number] ?? [] });
    }
    return Promise.reject(new Error(`unexpected url: ${url}`));
  });
  mockedApi.post.mockResolvedValue({ data: {} });
}

const renderPage = () => render(<MemoryRouter><ClientsPage /></MemoryRouter>);
const clientFile = () => screen.findByRole("article", { name: "Client file" });
const mattersCalls = () => mockedApi.get.mock.calls.filter(([url]) => url === "/api/matters");

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** setupTests.ts stubs `matchMedia` (writable, never matching); a phone makes every query match. */
function setPhone(on: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: on, media: query, onchange: null,
    addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  }));
}

describe("Clients tab: a paged client list beside one client's file", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, "warn").mockImplementation(() => {});
    setPhone(false);
    mockedMany.mockImplementation((hexes: string[]) =>
      Promise.resolve(new Map(hexes.includes("npub1maria") ? [["npub1maria", { display_name: "Maria Santos" }]] : [])),
    );
  });

  it("asks for one page of open matters, never the whole booking history", async () => {
    wireApi();
    renderPage();

    await screen.findAllByText("Maria Santos");
    expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", {
      params: { status: "open", limit: 10, offset: 0, filter: "all" },
    });
    const bookingCalls = mockedApi.get.mock.calls.filter(([url]) => url === "/db_api/lawyer_bookings");
    expect(bookingCalls.length).toBeGreaterThan(0);
    bookingCalls.forEach(([, config]) => expect(config.params.matter_id).toBeDefined());
  });

  it("shows each client at once by a short key, then by name when the profile arrives", async () => {
    const profiles = deferred<Map<string, unknown>>();
    mockedMany.mockReturnValue(profiles.promise);
    wireApi();
    renderPage();

    expect(await screen.findByRole("button", { name: /npub1jua…tail1/ })).toBeInTheDocument();
    expect(screen.getAllByText("npub1maria").length).toBeGreaterThan(0);

    await act(async () => { profiles.resolve(new Map([["npub1maria", { display_name: "Maria Santos" }]])); });

    expect(await screen.findAllByText("Maria Santos")).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: /npub1jua…tail1/ })).toBeInTheDocument();
  });

  it("takes the awaiting chip and the matter count from the server", async () => {
    wireApi();
    renderPage();

    expect(await screen.findByText("6 awaiting your confirmation")).toBeInTheDocument();
    expect(screen.getByText("21 matters")).toBeInTheDocument();
  });

  it("opens the first client's file with its requests to verify and its sessions", async () => {
    wireApi();
    renderPage();

    const file = await clientFile();
    await waitFor(() => expect(within(file).getAllByRole("button", { name: "Verify" })).toHaveLength(2));
    expect(mockedApi.get).toHaveBeenCalledWith("/db_api/lawyer_bookings", { params: { matter_id: 100 } });
    expect(within(file).getByText("Sessions")).toBeInTheDocument();
    expect(within(file).getByText("Done")).toBeInTheDocument();
  });

  it("says once that every waiting date has passed, instead of tagging each row", async () => {
    wireApi();
    renderPage();

    const file = await clientFile();
    expect(await within(file).findByText("All 2 dates have already passed.")).toBeInTheDocument();
    expect(within(file).queryByText("Date passed")).not.toBeInTheDocument();
  });

  it("tags only the rows whose date has passed when some are still ahead", async () => {
    wireApi({
      bookings: {
        100: [BOOKING({ id: 1 }), BOOKING({ id: 2, start_time: "2099-02-01T08:00:00Z", end_time: "2099-02-01T09:00:00Z" })],
      },
    });
    renderPage();

    const file = await clientFile();
    await waitFor(() => expect(within(file).getAllByText("Date passed")).toHaveLength(1));
    expect(within(file).queryByText(/dates have already passed/)).not.toBeInTheDocument();
  });

  it("opens another client's file when they are picked from the list", async () => {
    wireApi();
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /npub1jua…tail1/ }));

    const file = await clientFile();
    expect(await within(file).findByText("Upcoming")).toBeInTheDocument();
    expect(mockedApi.get).toHaveBeenCalledWith("/db_api/lawyer_bookings", { params: { matter_id: 200 } });
  });

  it("pages and filters on the server", async () => {
    wireApi();
    renderPage();
    await screen.findAllByText("Maria Santos");

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", {
      params: { status: "open", limit: 10, offset: 10, filter: "all" },
    }));

    fireEvent.click(screen.getByRole("button", { name: /To verify/ }));
    await waitFor(() => expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", {
      params: { status: "open", limit: 10, offset: 0, filter: "verify" },
    }));
  });

  it("verifying a request answers it, drops it from the file and refreshes the page", async () => {
    wireApi();
    renderPage();

    const file = await clientFile();
    await waitFor(() => expect(within(file).getAllByRole("button", { name: "Verify" })).toHaveLength(2));
    const pagesBefore = mattersCalls().length;

    fireEvent.click(within(file).getAllByRole("button", { name: "Verify" })[0]);

    await waitFor(() => expect(within(file).getAllByRole("button", { name: "Verify" })).toHaveLength(1));
    expect(mockedApi.post).toHaveBeenCalledWith("/db_api/confirm_booking/1");
    expect(showAlert).toHaveBeenCalledWith("Booking confirmed", "success");
    await waitFor(() => expect(mattersCalls().length).toBeGreaterThan(pagesBefore));
  });

  it("keeps the request and says why when the answer fails", async () => {
    wireApi();
    mockedApi.post.mockRejectedValue(new Error("Booking not found"));
    renderPage();

    const file = await clientFile();
    await waitFor(() => expect(within(file).getAllByRole("button", { name: "Reject" })).toHaveLength(2));

    fireEvent.click(within(file).getAllByRole("button", { name: "Reject" })[0]);

    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.any(String), "danger"));
    expect(mockedApi.post).toHaveBeenCalledWith("/db_api/decline_booking/1");
    expect(within(file).getAllByRole("button", { name: "Reject" })).toHaveLength(2);
  });

  it("links Message to this client's chat", async () => {
    wireApi();
    renderPage();

    const file = await clientFile();
    expect(within(file).getByRole("link", { name: /Message/ })).toHaveAttribute("href", "/admin/messages?peer=npub1maria");
  });

  it("says the page failed to load instead of claiming there are no clients", async () => {
    wireApi({ matters: () => Promise.reject(new Error("backend down")) });
    renderPage();

    expect(await screen.findByText("Could not load your clients.")).toBeInTheDocument();
    expect(screen.queryByText(/No matters yet/)).not.toBeInTheDocument();
  });

  it("says so when the lawyer has no matters", async () => {
    wireApi({ matters: () => Promise.resolve({ data: page([], { total: 0, counts: { all: 0, verify: 0, booked: 0 }, awaiting: 0 }) }) });
    renderPage();

    expect(await screen.findByText(/No matters yet/)).toBeInTheDocument();
  });

  it("does not let a slow answer to an older page overwrite a newer one", async () => {
    const first = deferred<unknown>();
    let calls = 0;
    wireApi({
      matters: () => {
        calls += 1;
        return calls === 1 ? first.promise : Promise.resolve({ data: page([MARIA], { total: 1 }) });
      },
    });
    renderPage();

    fireEvent.click(screen.getByRole("button", { name: /To verify/ }));
    await screen.findAllByText("Maria Santos");
    await act(async () => { first.resolve({ data: page([MARIA, JUAN]) }); });

    expect(screen.queryByRole("button", { name: /npub1jua…tail1/ })).not.toBeInTheDocument();
  });

  describe("on a phone", () => {
    beforeEach(() => setPhone(true));
    afterEach(() => setPhone(false));

    it("shows the list first, then the file on its own screen, with a way back", async () => {
      wireApi();
      renderPage();

      const row = await screen.findByRole("button", { name: /Maria Santos/ });
      expect(screen.queryByRole("article", { name: "Client file" })).not.toBeInTheDocument();

      fireEvent.click(row);
      await clientFile();

      fireEvent.click(screen.getByRole("button", { name: /All clients/ }));
      await waitFor(() => expect(screen.queryByRole("article", { name: "Client file" })).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: /Maria Santos/ })).toBeInTheDocument();
    });
  });
});
