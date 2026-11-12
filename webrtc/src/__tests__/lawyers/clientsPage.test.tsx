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

const MOVING_SESSION = BOOKING({
  id: 4, attorney_confirmed: true, start_time: "2099-03-01T08:00:00Z", end_time: "2099-03-01T09:00:00Z",
});
const MOVING_BOOKINGS = [...MARIA_BOOKINGS, MOVING_SESSION];
const RESCHEDULE = (over: Record<string, unknown> = {}) => ({
  id: 70,
  slot_id: 4,
  client_id: 7,
  client_npub: "npub1maria",
  current_start_time: "2099-03-01T08:00:00Z",
  current_end_time: "2099-03-01T09:00:00Z",
  requested_start_time: "2099-03-03T02:00:00Z",
  requested_end_time: "2099-03-03T03:00:00Z",
  reason: "Hearing moved",
  status: "pending",
  created_at: "2099-02-20T00:00:00Z",
  ...over,
});

type GetConfig = { params?: Record<string, unknown> };

function wireApi(opts: {
  matters?: (params: Record<string, unknown>) => Promise<unknown>;
  bookings?: Record<number, unknown[]>;
  reschedules?: unknown[] | (() => unknown[]);
} = {}) {
  mockedApi.get.mockImplementation((url: string, config: GetConfig = {}) => {
    const params = config.params ?? {};
    if (url === "/api/matters") {
      return opts.matters ? opts.matters(params) : Promise.resolve({ data: page([MARIA, JUAN]) });
    }
    if (url === "/db_api/lawyer_bookings/reschedule_requests") {
      const list = typeof opts.reschedules === "function" ? opts.reschedules() : opts.reschedules ?? [];
      return Promise.resolve({ data: list });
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
    expect(within(file).getByText("Completed")).toBeInTheDocument();
    expect(within(file).getByText(/5:00\s*–\s*6:00\s*PM/)).toBeInTheDocument();
    expect(within(file).getAllByText(/Virtual Room/).length).toBeGreaterThan(0);
  });

  it("shows each request's time as a range and marks it to verify", async () => {
    wireApi();
    renderPage();

    const file = await clientFile();
    await waitFor(() => expect(within(file).getAllByText(/4:00\s*–\s*5:00\s*PM/)).toHaveLength(2));
    expect(within(file).getAllByText("To verify")).toHaveLength(2);
  });

  it("marks a session that is today with \"Today\" in place of the weekday", async () => {
    const now = new Date();
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0);
    const half = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 30);
    wireApi({
      bookings: {
        100: [BOOKING({ id: 5, attorney_confirmed: true, start_time: noon.toISOString(), end_time: half.toISOString() })],
      },
    });
    renderPage();

    const file = await clientFile();
    expect(await within(file).findByText("Today")).toBeInTheDocument();
  });

  describe("reschedule requests", () => {
    it("shows a pending request with both slots, the reason, and Accept and Decline", async () => {
      wireApi({ bookings: { 100: MOVING_BOOKINGS }, reschedules: [RESCHEDULE()] });
      renderPage();

      const file = await clientFile();
      expect(await within(file).findByText("Reschedule requests · 1")).toBeInTheDocument();
      expect(within(file).getByRole("group", { name: /From .* to .*Mar 3/ })).toBeInTheDocument();
      expect(within(file).getByText(/Hearing moved/)).toBeInTheDocument();
      expect(within(file).getByRole("button", { name: "Accept" })).toBeInTheDocument();
      expect(within(file).getByRole("button", { name: "Decline" })).toBeInTheDocument();
    });

    it("leaves out a request for a slot that is not this client's", async () => {
      wireApi({ bookings: { 100: MOVING_BOOKINGS }, reschedules: [RESCHEDULE({ slot_id: 999 })] });
      renderPage();

      const file = await clientFile();
      await within(file).findByText("Sessions");
      expect(within(file).queryByText(/Reschedule requests/)).not.toBeInTheDocument();
    });

    it("marks the session that is being moved", async () => {
      wireApi({ bookings: { 100: MOVING_BOOKINGS }, reschedules: [RESCHEDULE()] });
      renderPage();

      const file = await clientFile();
      expect(await within(file).findByText("Reschedule requested")).toBeInTheDocument();
      expect(within(file).getByText(/Moving to Mar 3/)).toBeInTheDocument();
    });

    it("answers the request, then reloads the file without it", async () => {
      let loads = 0;
      wireApi({ bookings: { 100: MOVING_BOOKINGS }, reschedules: () => (loads++ === 0 ? [RESCHEDULE()] : []) });
      renderPage();

      const file = await clientFile();
      fireEvent.click(await within(file).findByRole("button", { name: "Accept" }));

      await waitFor(() => expect(mockedApi.post).toHaveBeenCalledWith("/db_api/reschedule_request/70/accept"));
      await waitFor(() => expect(within(file).queryByText(/Reschedule requests/)).not.toBeInTheDocument());
    });

    it("still shows the sessions when the requests cannot be loaded", async () => {
      wireApi({ bookings: { 100: MOVING_BOOKINGS } });
      const original = mockedApi.get.getMockImplementation()!;
      mockedApi.get.mockImplementation((url: string, config?: GetConfig) =>
        url === "/db_api/lawyer_bookings/reschedule_requests"
          ? Promise.reject(new Error("boom"))
          : original(url, config));
      renderPage();

      const file = await clientFile();
      expect(await within(file).findByText("Sessions")).toBeInTheDocument();
      expect(within(file).queryByText(/Reschedule requests/)).not.toBeInTheDocument();
    });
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

  describe("opened from a booking's Open file link (?matter=)", () => {
    const PEDRO = { ...MARIA, id: 300, client_id: 9, client_npub: "npub1pedro", awaiting_confirmation: 0 };
    const renderLinked = (matter: string) =>
      render(<MemoryRouter initialEntries={[`/admin/clients?matter=${matter}`]}><ClientsPage /></MemoryRouter>);
    const wireLinked = (found: unknown[]) =>
      wireApi({
        matters: (params) =>
          Promise.resolve({ data: params.id !== undefined ? found : page([MARIA, JUAN]) }),
        bookings: { 100: MARIA_BOOKINGS, 200: JUAN_BOOKINGS, 300: [] },
      });
    beforeEach(() => {
      const names: Record<string, string> = { npub1maria: "Maria Santos", npub1pedro: "Pedro Cruz" };
      mockedMany.mockImplementation((hexes: string[]) =>
        Promise.resolve(new Map(hexes.filter((h) => names[h]).map((h) => [h, { display_name: names[h] }]))),
      );
    });

    it("opens that client's file even when it is not on the first page", async () => {
      wireLinked([PEDRO]);
      renderLinked("300");

      expect(await within(await clientFile()).findByText("Pedro Cruz")).toBeInTheDocument();
      expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", { params: { id: "300" } });
      await waitFor(() => expect(mattersCalls().length).toBeGreaterThan(1));
      expect(within(screen.getByRole("article", { name: "Client file" })).getByText("Pedro Cruz")).toBeInTheDocument();
    });

    it("falls back to the first client when the matter is unknown or not theirs", async () => {
      wireLinked([]);
      renderLinked("999");

      expect(await within(await clientFile()).findByText("Maria Santos")).toBeInTheDocument();
    });

    it("falls back to the first client when the link is not a number", async () => {
      wireLinked([]);
      renderLinked("abc");

      expect(await within(await clientFile()).findByText("Maria Santos")).toBeInTheDocument();
      expect(mockedApi.get).not.toHaveBeenCalledWith("/api/matters", { params: { id: "abc" } });
    });

    it("moves to another client when one is picked", async () => {
      wireLinked([PEDRO]);
      renderLinked("300");
      await within(await clientFile()).findByText("Pedro Cruz");

      fireEvent.click(screen.getByRole("button", { name: /npub1jua…tail1/ }));

      await waitFor(() => expect(within(screen.getByRole("article", { name: "Client file" })).queryByText("Pedro Cruz")).not.toBeInTheDocument());
    });

    it("on a phone, opens the file straight away instead of the list", async () => {
      setPhone(true);
      wireLinked([PEDRO]);
      renderLinked("300");

      expect(await within(await clientFile()).findByText("Pedro Cruz")).toBeInTheDocument();
      setPhone(false);
    });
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
