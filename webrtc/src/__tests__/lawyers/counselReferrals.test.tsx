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

/** `sent`/`received` default empty; override per test. */
function wireApi(opts: { sent?: unknown[]; received?: unknown[]; matters?: unknown[] } = {}) {
  mockedApi.get.mockImplementation((url: string, config?: { params?: { role?: string } }) => {
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { npub: "npub1me" } } });
    if (url === "/db_api/lawyers") return Promise.resolve({ data: [COLLEAGUE] });
    if (url === "/api/matters") return Promise.resolve({ data: opts.matters ?? [MY_MATTER] });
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
    expect(mockedNotify).toHaveBeenCalledWith("npub1colleague", "referred");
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
    expect(mockedNotify).toHaveBeenCalledWith("npub1sender0000000000000", "accepted");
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
    expect(mockedNotify).not.toHaveBeenCalled();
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
