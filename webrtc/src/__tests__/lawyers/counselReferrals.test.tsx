import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ThemeProvider } from "@mui/material";
import { MemoryRouter } from "react-router-dom";

import { buildTheme } from "../../theme";
import CounselPage from "../../components/Admin/Counsel/CounselPage";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";
import { fetchMetadata, fetchMetadataMany } from "../../components/Utils/NostrUtilsGlobal";
import { resetPracticeAreasCache } from "../../components/Utils/practiceAreas";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn() },
    // Real helpers: the page branches on the error *code* to say "already referred", so a
    // stubbed one would take the wrong branch silently.
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));

// Identity hex conversion, so the profile map in each test can be keyed by npub.
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadata: jest.fn(() => Promise.resolve(null)),
  fetchMetadataMany: jest.fn(() => Promise.resolve(new Map())),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const mockedAlert = showAlert as jest.Mock;
const mockedMany = fetchMetadataMany as jest.Mock;
const mockedOne = fetchMetadata as jest.Mock;

interface LawyerFixture {
  id: number;
  npub: string;
  specialization: string[];
  verified_name?: string;
}
interface PageParams {
  limit: number;
  offset: number;
  exclude?: string;
  q?: string;
  specialization?: string;
}

const AREAS = ["Corporate & M&A", "Litigation", "Family & Estate", "Real Estate"];
const COLLEAGUE: LawyerFixture = { id: 7, npub: "npub1colleague", specialization: ["Family & Estate"] };
const MY_MATTER = {
  id: 55,
  client_npub: "npub1client000000000000",
  title: "Consultation matter",
  created_at: "2026-09-01T09:00:00Z",
};
const RECEIVED = {
  id: 91,
  referring_lawyer_id: 4,
  referred_to_lawyer_id: 1,
  matter_id: 55,
  note: "Conflict of interest on my side.",
  status: "pending",
  created_at: "2026-09-08T04:00:00Z",
  referring_lawyer_npub: "npub1sender0000000000000",
  referred_to_lawyer_npub: "npub1me",
  client_npub: "npub1client000000000000",
  matter_title: "Consultation matter",
};

/** `n` colleagues who all practise Litigation, named so their order is easy to read. */
function manyLawyers(n: number): LawyerFixture[] {
  return Array.from({ length: n }, (_, i) => ({
    id: 100 + i,
    npub: `npub1lawyer${i}`,
    specialization: ["Litigation"],
    verified_name: `Atty. Lawyer ${String(i + 1).padStart(2, "0")}`,
  }));
}

/** A stand-in for the server's paging: filters, then slices, in the order given. */
function serverPage(lawyers: LawyerFixture[], p: PageParams) {
  let list = lawyers.filter((l) => l.npub !== p.exclude);
  if (p.specialization) list = list.filter((l) => l.specialization.includes(p.specialization!));
  if (p.q) list = list.filter((l) => (l.verified_name ?? l.npub).toLowerCase().includes(p.q!.toLowerCase()));
  return {
    items: list.slice(p.offset, p.offset + p.limit),
    total: list.length,
    areas: [...new Set(lawyers.flatMap((l) => l.specialization))],
  };
}

/** `sent`/`received` default empty; override per test. */
function wireApi(opts: {
  sent?: unknown[];
  received?: unknown[];
  matters?: unknown[];
  lawyers?: LawyerFixture[];
  lawyersFail?: boolean;
  /** A backend from before paging: answers the plain array whatever the options. */
  lawyersLegacy?: boolean;
  profiles?: Record<string, Record<string, string>>;
} = {}) {
  const profiles = opts.profiles ?? { npub1colleague: { display_name: "Maria Santos" } };
  mockedMany.mockImplementation((hexes: string[]) =>
    Promise.resolve(new Map(hexes.filter((h) => profiles[h]).map((h) => [h, profiles[h]]))),
  );
  mockedApi.get.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { npub: "npub1me" } } });
    if (url === "/db_api/lawyers") {
      if (opts.lawyersFail) return Promise.reject(new Error("network down"));
      if (opts.lawyersLegacy) return Promise.resolve({ data: opts.lawyers ?? [COLLEAGUE] });
      return Promise.resolve({ data: serverPage(opts.lawyers ?? [COLLEAGUE], config?.params as unknown as PageParams) });
    }
    if (url === "/db_api/practice_areas") return Promise.resolve({ data: AREAS });
    if (url === "/api/matters") return Promise.resolve({ data: opts.matters ?? [MY_MATTER] });
    if (url === "/api/referrals") {
      return Promise.resolve({
        data: config?.params?.role === "received" ? (opts.received ?? []) : (opts.sent ?? []),
      });
    }
    return Promise.resolve({ data: [] });
  });
}

function renderPage(mode: "light" | "dark" = "light") {
  // The app theme, not MUI's default: the page reads the practice-area and brand colours from it.
  return render(
    <ThemeProvider theme={buildTheme(mode)}>
      <MemoryRouter>
        <CounselPage />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

function resetMocks(postResult: unknown) {
  mockedApi.get.mockReset();
  mockedApi.post.mockReset();
  mockedAlert.mockReset();
  mockedMany.mockReset();
  mockedOne.mockClear();
  resetPracticeAreasCache();
  mockedApi.post.mockResolvedValue({ data: postResult });
}

const cardNames = () =>
  within(screen.getByRole("region", { name: "Colleagues" }))
    .getAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);

const lawyerRequests = () =>
  mockedApi.get.mock.calls.filter(([url]) => url === "/db_api/lawyers").map(([, config]) => config?.params);

describe("CounselPage — refer a matter", () => {
  beforeEach(() => resetMocks({ id: 1 }));

  it("sends a referral naming one of my own open matters", async () => {
    wireApi();
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));

    const dialog = await screen.findByRole("dialog");
    // The matter is picked from my open matters — the case entity that identifies the client.
    fireEvent.mouseDown(within(dialog).getByLabelText(/Which matter/i));
    fireEvent.click(await screen.findByRole("option"));

    fireEvent.change(within(dialog).getByLabelText(/Note for your colleague/i), {
      target: { value: "Please take this on." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Send referral/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals", {
        referred_to_lawyer_id: 7,
        matter_id: 55,
        note: "Please take this on.",
      }),
    );
    // Best-effort nudge so it is not missed until they next open the tab.
    // The colleague hears about it from their bell (pending referrals), not a chat message.
    expect(mockedApi.post).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("asks only for my open matters and offers exactly those", async () => {
    // The backend accepts only an open matter of mine, so the picker asks for exactly those and
    // never offers a choice that cannot be submitted. (It used to fetch every booking and filter
    // for "booked with a client" in the browser.)
    wireApi({
      matters: [
        MY_MATTER,
        { id: 56, client_npub: "npub1other0000000000", title: "Pro bono request", created_at: "2026-09-05T09:00:00Z" },
      ],
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByLabelText(/Which matter/i));

    expect(mockedApi.get).toHaveBeenCalledWith("/api/matters", { params: { status: "open" } });
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    expect(mockedApi.get).not.toHaveBeenCalledWith("/db_api/lawyer_bookings");
  });

  it("says so plainly when there is nothing to refer", async () => {
    wireApi({ matters: [] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));

    expect(await screen.findByText(/no open matters to refer/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Send referral/i })).toBeDisabled();
  });

  it("reads a repeat referral as already sent, not as a bad request", async () => {
    wireApi();
    mockedApi.post.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 409,
        data: { error: "You have already referred this matter to that colleague", code: "REFERRAL_ALREADY_SENT" },
      },
      config: {},
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByLabelText(/Which matter/i));
    fireEvent.click(await screen.findByRole("option"));
    fireEvent.click(within(dialog).getByRole("button", { name: /Send referral/i }));

    await waitFor(() =>
      expect(mockedAlert).toHaveBeenCalledWith(
        expect.stringMatching(/already referred this matter/i),
        "danger",
      ),
    );
  });

  it("shows the sent state from the server, so it survives a reload", async () => {
    // The old implementation kept this in local state and lost it on refresh, while claiming
    // "awaiting their response" for something never sent.
    wireApi({ sent: [{ ...RECEIVED, referred_to_lawyer_id: 7, status: "pending" }] });
    renderPage();

    expect(await screen.findByText("Awaiting reply")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refer a matter/i })).not.toBeInTheDocument();
    // Booking a consult stays available after a referral.
    expect(screen.getByRole("button", { name: "Book consult" })).toBeInTheDocument();
  });
});

describe("CounselPage — referrals to me", () => {
  beforeEach(() => resetMocks({ id: 91 }));

  it("lists a pending referral with its matter and note", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    expect(await screen.findByText("Waiting for your answer")).toBeInTheDocument();
    expect(await screen.findByText(/Conflict of interest on my side/)).toBeInTheDocument();
    expect(screen.getByText(/Matter: Consultation matter/)).toBeInTheDocument();
  });

  it("accepting hands the matter over and says the fee is still settled in chat", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals/91/respond", { status: "accepted" }),
    );
    // Two things the wording must say together: the matter is now mine, and no money moved.
    expect(mockedAlert).toHaveBeenCalledWith(
      expect.stringMatching(/matter is now in your caseload.*settle the fee.*chat.*nothing is transferred/i),
      "success",
    );
    // The server notifies the sender (referral_accepted); the page writes nothing into chat.
    expect(mockedApi.post).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("shows the server's reason when the matter has already moved on", async () => {
    // If the referring lawyer referred the matter elsewhere and someone else accepted first, the
    // accept is refused (409 MATTER_NOT_AVAILABLE). The recipient must see why, and the sender
    // must not be told an accept happened.
    wireApi({ received: [RECEIVED] });
    mockedApi.post.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 409,
        data: { error: "This matter is no longer with the lawyer who referred it", code: "MATTER_NOT_AVAILABLE" },
      },
      config: {},
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    await waitFor(() =>
      expect(mockedAlert).toHaveBeenCalledWith(
        expect.stringMatching(/no longer with the lawyer who referred it/i),
        "danger",
      ),
    );
    expect(mockedApi.post).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("declining writes no chat message; the server notifies the sender", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals/91/respond", { status: "declined" }),
    );
    expect(mockedApi.post).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("lists an answered referral under Earlier, with nothing left to answer", async () => {
    wireApi({ received: [{ ...RECEIVED, status: "accepted" }] });
    renderPage();

    expect(await screen.findByText("Earlier")).toBeInTheDocument();
    expect(screen.getByText("You accepted")).toBeInTheDocument();
    expect(screen.getByText(/Nothing waiting/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
  });

  it("lists the referrals I sent under Sent, looking up names not on the current page", async () => {
    // The directory now holds one page, so a sent referral's colleague may not be in it: the
    // rows on the open tab get their own small profile lookup.
    wireApi({
      sent: [{
        ...RECEIVED,
        id: 92,
        referred_to_lawyer_id: 300,
        referred_to_lawyer_npub: "npub1elsewhere",
        status: "declined",
        matter_title: "Land title transfer",
      }],
      profiles: { npub1elsewhere: { display_name: "Atty. Elsewhere" } },
    });
    renderPage();

    const panel = await screen.findByRole("region", { name: "Your referrals" });
    fireEvent.click(within(panel).getByRole("button", { name: /^Sent/ }));

    expect(await within(panel).findByText("Referrals you sent")).toBeInTheDocument();
    expect(within(panel).getByText("Land title transfer")).toBeInTheDocument();
    expect(within(panel).getByText("Declined")).toBeInTheDocument();
    expect(await within(panel).findByText("To Atty. Elsewhere")).toBeInTheDocument();
    expect(mockedMany).toHaveBeenCalledWith(["npub1elsewhere"]);
  });
});

describe("CounselPage — directory paging", () => {
  beforeEach(() => resetMocks({ id: 1 }));

  it("asks the server for one page of nine, leaving me out, and never for the whole list", async () => {
    wireApi({ lawyers: manyLawyers(12), profiles: {} });
    renderPage();

    expect(await screen.findByText("Showing 1–9 of 12 colleagues")).toBeInTheDocument();
    expect(lawyerRequests()).toEqual([{ limit: 9, offset: 0, exclude: "npub1me" }]);
  });

  it("shows nine colleagues a page and fetches the next page from the server", async () => {
    wireApi({ lawyers: manyLawyers(12), profiles: {} });
    renderPage();

    await screen.findByText("Showing 1–9 of 12 colleagues");
    expect(screen.getAllByRole("button", { name: "Refer a matter" })).toHaveLength(9);

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(await screen.findByText("Showing 10–12 of 12 colleagues")).toBeInTheDocument();
    expect(lawyerRequests().at(-1)).toEqual({ limit: 9, offset: 9, exclude: "npub1me" });
    expect(screen.getAllByRole("button", { name: "Refer a matter" })).toHaveLength(3);
    expect(cardNames()).toEqual(["Atty. Lawyer 10", "Atty. Lawyer 11", "Atty. Lawyer 12"]);
  });

  it("searches on the server once typing pauses, from the first page", async () => {
    wireApi({ lawyers: manyLawyers(12), profiles: {} });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Next page" }));
    await screen.findByText("Showing 10–12 of 12 colleagues");

    fireEvent.change(screen.getByRole("searchbox", { name: "Search colleagues" }), {
      target: { value: "Lawyer 1" },
    });

    expect(await screen.findByText("Showing 1–3 of 3 colleagues")).toBeInTheDocument();
    expect(lawyerRequests().at(-1)).toEqual({ limit: 9, offset: 0, exclude: "npub1me", q: "Lawyer 1" });
  });

  it("offers every practice area, even one nobody practises, and says so when picked", async () => {
    wireApi({
      lawyers: [{ id: 1, npub: "npub1a", specialization: [], verified_name: "Atty. No Areas" }],
      profiles: {},
    });
    renderPage();

    await screen.findByText("Showing 1–1 of 1 colleague");
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /Practice area/ }));
    for (const a of AREAS) expect(await screen.findByRole("option", { name: a })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "Real Estate" }));

    expect(await screen.findByText("No colleagues practise Real Estate.")).toBeInTheDocument();
    expect(lawyerRequests().at(-1)).toEqual({ limit: 9, offset: 0, exclude: "npub1me", specialization: "Real Estate" });
  });

  it("filters by practice area on the server", async () => {
    wireApi({
      lawyers: [
        { id: 1, npub: "npub1a", specialization: ["Litigation"], verified_name: "Atty. Litigator" },
        { id: 2, npub: "npub1b", specialization: ["Family & Estate"], verified_name: "Atty. Family" },
      ],
      profiles: {},
    });
    renderPage();

    await screen.findByText("Showing 1–2 of 2 colleagues");
    fireEvent.mouseDown(screen.getByRole("combobox", { name: /Practice area/ }));
    fireEvent.click(await screen.findByRole("option", { name: "Family & Estate" }));

    expect(await screen.findByText("Showing 1–1 of 1 colleague")).toBeInTheDocument();
    expect(lawyerRequests().at(-1)).toEqual({ limit: 9, offset: 0, exclude: "npub1me", specialization: "Family & Estate" });
    expect(cardNames()).toEqual(["Atty. Family"]);
  });

  it("shows no pager when everyone fits on one page", async () => {
    wireApi();
    renderPage();

    expect(await screen.findByText("Showing 1–1 of 1 colleague")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next page" })).not.toBeInTheDocument();
  });

  it("shows the cards in the order the server sends them", async () => {
    // Filled-in profiles first is the server's job now, across every page.
    wireApi({
      lawyers: [
        { id: 2, npub: "npub1filled", specialization: ["Litigation"], verified_name: "Atty. Filled In" },
        { id: 1, npub: "npub1emptyprofile0000", specialization: [] },
      ],
      profiles: {},
    });
    renderPage();

    await screen.findByText("Showing 1–2 of 2 colleagues");
    expect(cardNames()[0]).toBe("Atty. Filled In");
  });

  it("looks up profiles only for the colleagues on screen, once each", async () => {
    // Profiles come from relays one batch per page: the nine on screen, never the whole roster.
    wireApi({ lawyers: manyLawyers(12), profiles: {} });
    renderPage();

    await screen.findByText("Showing 1–9 of 12 colleagues");
    await waitFor(() => expect(mockedMany).toHaveBeenCalledTimes(1));
    expect(mockedMany.mock.calls[0][0]).toEqual(manyLawyers(9).map((l) => l.npub));

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByText("Showing 10–12 of 12 colleagues");
    await waitFor(() => expect(mockedMany).toHaveBeenCalledTimes(2));
    expect(mockedMany.mock.calls[1][0]).toEqual(["npub1lawyer9", "npub1lawyer10", "npub1lawyer11"]);

    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    await screen.findByText("Showing 1–9 of 12 colleagues");
    expect(mockedMany).toHaveBeenCalledTimes(2);
    expect(mockedOne).not.toHaveBeenCalled();
  });

  it("says so when the directory cannot be loaded", async () => {
    wireApi({ lawyersFail: true });
    renderPage();

    expect(await screen.findByText("Could not load colleagues.")).toBeInTheDocument();
  });

  it("says it cannot load, rather than crashing, when the server predates paging", async () => {
    // A stale local backend answers the plain array; the page must not fall over on it.
    wireApi({ lawyersLegacy: true });
    renderPage();

    expect(await screen.findByText("Could not load colleagues.")).toBeInTheDocument();
  });
});

describe("CounselPage — readable in both themes", () => {
  beforeEach(() => resetMocks({ id: 1 }));

  it("keeps the selected Received / Sent tab readable in dark mode", async () => {
    // The theme draws a selected toggle as a cream button with dark ink; this one sits on the
    // dark card instead, so the ink has to follow, or the label vanishes.
    wireApi();
    renderPage("dark");

    const panel = await screen.findByRole("region", { name: "Your referrals" });
    const selected = within(panel).getByRole("button", { name: /^Received/ });
    expect(selected).toHaveAttribute("aria-pressed", "true");
    expect(selected).toHaveStyle({ color: buildTheme("dark").palette.text.primary });
  });

  it("labels the practice-area dropdown for screen readers without a floating label", async () => {
    wireApi();
    renderPage();

    await screen.findByText("Showing 1–1 of 1 colleague");
    const combobox = screen.getByRole("combobox", { name: /Practice area/ });
    const label = document.getElementById(combobox.getAttribute("aria-labelledby")!.split(" ")[0]);
    expect(label).toHaveTextContent("Practice area");
    expect(label).toHaveStyle({ position: "absolute", width: "1px" });
  });
});
