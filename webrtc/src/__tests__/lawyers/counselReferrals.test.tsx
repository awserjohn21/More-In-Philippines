import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import CounselPage from "../../components/Admin/Counsel/CounselPage";
import api from "../../components/Utils/apiClient";
import { showAlert } from "../../components/Utils/AlertContext";
import { notifyLawyer } from "../../components/Utils/notifyMessaging";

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

jest.mock("../../components/Utils/notifyMessaging", () => ({
  __esModule: true,
  notifyLawyer: jest.fn(() => Promise.resolve(true)),
  referralDmBody: jest.fn(() => "referred"),
  referralAcceptedDmBody: jest.fn(() => "accepted"),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn(() => "hex"),
  fetchMetadata: jest.fn(() => Promise.resolve({ display_name: "Maria Santos" })),
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock };
const mockedAlert = showAlert as jest.Mock;
const mockedNotify = notifyLawyer as jest.Mock;

const COLLEAGUE = { id: 7, npub: "npub1colleague", specialization: ["Family Law"] };
const MY_BOOKING = {
  id: 55,
  client_npub: "npub1client000000000000",
  start_time: "2026-10-01T09:00:00Z",
  status: "booked",
};
const RECEIVED = {
  id: 91,
  referring_lawyer_id: 4,
  referred_to_lawyer_id: 1,
  booking_id: 55,
  note: "Conflict of interest on my side.",
  status: "pending",
  created_at: "2026-09-08T04:00:00Z",
  referring_lawyer_npub: "npub1sender0000000000000",
  referred_to_lawyer_npub: "npub1me",
  client_npub: "npub1client000000000000",
  booking_start_time: "2026-10-01T09:00:00Z",
};

/** `sent`/`received` default empty; override per test. */
function wireApi(opts: { sent?: unknown[]; received?: unknown[]; bookings?: unknown[] } = {}) {
  mockedApi.get.mockImplementation((url: string, config?: { params?: { role?: string } }) => {
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { npub: "npub1me" } } });
    if (url === "/db_api/lawyers") return Promise.resolve({ data: [COLLEAGUE] });
    if (url === "/db_api/lawyer_bookings") return Promise.resolve({ data: opts.bookings ?? [MY_BOOKING] });
    if (url === "/api/referrals") {
      return Promise.resolve({
        data: config?.params?.role === "received" ? (opts.received ?? []) : (opts.sent ?? []),
      });
    }
    return Promise.resolve({ data: [] });
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <CounselPage />
    </MemoryRouter>,
  );
}

describe("CounselPage — refer a matter", () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedAlert.mockReset();
    mockedNotify.mockReset();
    mockedNotify.mockResolvedValue(true);
    mockedApi.post.mockResolvedValue({ data: { id: 1 } });
  });

  it("sends a referral naming one of my own bookings", async () => {
    wireApi();
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));

    const dialog = await screen.findByRole("dialog");
    // The matter is picked from my bookings — that row is what identifies the client.
    fireEvent.mouseDown(within(dialog).getByLabelText(/Which matter/i));
    fireEvent.click(await screen.findByRole("option"));

    fireEvent.change(within(dialog).getByLabelText(/Note for your colleague/i), {
      target: { value: "Please take this on." },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /Send referral/i }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals", {
        referred_to_lawyer_id: 7,
        booking_id: 55,
        note: "Please take this on.",
      }),
    );
    // Best-effort nudge so it is not missed until they next open the tab.
    expect(mockedNotify).toHaveBeenCalledWith("npub1colleague", "referred");
  });

  it("only offers booked matters that have a client", async () => {
    // An `unavailable` block is not a matter, and the backend refuses it — so it must not be
    // offered as a choice that cannot be submitted.
    wireApi({
      bookings: [
        MY_BOOKING,
        { id: 56, client_npub: null, start_time: "2026-10-02T09:00:00Z", status: "unavailable" },
        { id: 57, client_npub: "npub1x", start_time: "2026-10-03T09:00:00Z", status: "pending" },
      ],
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.mouseDown(within(dialog).getByLabelText(/Which matter/i));

    expect(await screen.findAllByRole("option")).toHaveLength(1);
  });

  it("says so plainly when there is nothing to refer", async () => {
    wireApi({ bookings: [] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Refer a matter/i }));

    expect(await screen.findByText(/no booked matters to refer/i)).toBeInTheDocument();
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

    expect(await screen.findByText(/Referral sent — awaiting reply/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refer a matter/i })).not.toBeInTheDocument();
  });
});

describe("CounselPage — referrals to me", () => {
  beforeEach(() => {
    mockedApi.get.mockReset();
    mockedApi.post.mockReset();
    mockedAlert.mockReset();
    mockedNotify.mockReset();
    mockedNotify.mockResolvedValue(true);
    mockedApi.post.mockResolvedValue({ data: { id: 91 } });
  });

  it("lists a pending referral with its matter and note", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    expect(await screen.findByText("Referred to me")).toBeInTheDocument();
    expect(screen.getByText(/Conflict of interest on my side/)).toBeInTheDocument();
    expect(screen.getByText(/Matter booked/)).toBeInTheDocument();
  });

  it("accepting records agreement and says the fee is settled in chat", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals/91/respond", { status: "accepted" }),
    );
    // The whole point of this wording: accepting moves no money.
    expect(mockedAlert).toHaveBeenCalledWith(
      expect.stringMatching(/settle the fee.*chat.*nothing is transferred/i),
      "success",
    );
    expect(mockedNotify).toHaveBeenCalledWith("npub1sender0000000000000", "accepted");
  });

  it("declining does not notify the sender", async () => {
    wireApi({ received: [RECEIVED] });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    await waitFor(() =>
      expect(mockedApi.post).toHaveBeenCalledWith("/api/referrals/91/respond", { status: "declined" }),
    );
    expect(mockedNotify).not.toHaveBeenCalled();
  });

  it("hides answered referrals — an answered one is history", async () => {
    wireApi({ received: [{ ...RECEIVED, status: "accepted" }] });
    renderPage();

    await screen.findByText("Counsel network");
    expect(screen.queryByText("Referred to me")).not.toBeInTheDocument();
  });
});
