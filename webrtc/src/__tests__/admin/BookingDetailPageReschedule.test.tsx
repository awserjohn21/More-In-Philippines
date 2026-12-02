// A reschedule notification opens the booking page, which shows the client's request with the
// answer buttons, then the booking in the same style as the client's file.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import BookingDetailPage from "../../components/Admin/Calendar/BookingDetailPage";
import api from "../../components/Utils/apiClient";
import { fetchMetadataMany } from "../../components/Utils/NostrUtilsGlobal";
import { useRealtimeStore, COALESCE_MS } from "../../components/States/RealtimeStore";

const mockNavigate = jest.fn();
let mockEmbedded = false;

jest.mock("../../components/Utils/apiClient", () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn() },
  extractApiError: (e: unknown) => String(e),
}));
jest.mock("../../hooks/useAppNavigate", () => ({
  useAppNavigate: () => mockNavigate,
  useIsEmbedded: () => mockEmbedded,
}));
jest.mock("../../components/Utils/AlertContext", () => ({ __esModule: true, showAlert: jest.fn() }));
jest.mock("../../components/Utils/documentViewer", () => ({
  resolveDocumentUrl: jest.fn(() => Promise.resolve(null)),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadataMany: jest.fn(),
}));
jest.mock("../../components/Client/Calendar/RescheduleDialog", () => ({
  __esModule: true,
  default: ({ open }: { open: boolean }) => (open ? <div>Reschedule picker</div> : null),
}));

const mockedGet = api.get as jest.Mock;
const mockedPost = api.post as jest.Mock;
const mockedMany = fetchMetadataMany as jest.Mock;

// Asia/Manila in jest.config.cjs: 04:00Z is noon and 02:00Z is 10 a.m., so the days never shift.
const OLD_START = "2099-11-20T04:00:00Z";
const OLD_END = "2099-11-20T04:50:00Z";
const NEW_START = "2099-11-24T02:00:00Z";
const NEW_END = "2099-11-24T02:50:00Z";

const makeBooking = (over: Record<string, unknown> = {}) => ({
  id: 42,
  client_id: 7,
  client_npub: "npub1maria",
  matter_id: 5,
  start_time: OLD_START,
  end_time: OLD_END,
  status: "booked",
  reason: "Unpaid wages",
  attorney_confirmed: true,
  payment_tier: null,
  lightning_payment_hash: null,
  payment_proof_key: null,
  ...over,
});

const makeRequest = (over: Record<string, unknown> = {}) => ({
  id: 9,
  slot_id: 42,
  client_id: 7,
  client_npub: "npub1maria",
  current_start_time: OLD_START,
  current_end_time: OLD_END,
  requested_start_time: NEW_START,
  requested_end_time: NEW_END,
  reason: "Court hearing that morning",
  created_at: "2099-11-01T00:00:00Z",
  ...over,
});

let booking = makeBooking();
let requests: unknown[] = [makeRequest()];
let requestsFail = false;

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/admin/bookings/42"]}>
      <Routes>
        <Route path="/admin/bookings/:id" element={<BookingDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

const changeBooking = (id: number) =>
  act(async () => {
    useRealtimeStore.getState().bookingChanged(id);
    await new Promise((r) => setTimeout(r, COALESCE_MS + 20));
  });

beforeEach(() => {
  booking = makeBooking();
  requests = [makeRequest()];
  requestsFail = false;
  mockEmbedded = false;
  mockNavigate.mockReset();
  mockedPost.mockReset();
  mockedGet.mockReset();
  mockedMany.mockReset();
  mockedMany.mockResolvedValue(new Map());
  mockedGet.mockImplementation((url: string) => {
    if (url === "/db_api/user") return Promise.resolve({ data: { user: { id: 3 } } });
    if (url === "/db_api/lawyer_bookings/reschedule_requests") {
      return requestsFail ? Promise.reject(new Error("boom")) : Promise.resolve({ data: requests });
    }
    return Promise.resolve({ data: booking });
  });
});
afterEach(() => useRealtimeStore.getState().reset());

describe("booking page opened from a reschedule notification", () => {
  it("shows the client's pending request as old and new slot with Accept and Decline", async () => {
    requests = [makeRequest({ id: 10, slot_id: 99, reason: "Someone else's request" }), makeRequest()];
    renderPage();

    expect(await screen.findByText("Needs your decision")).toBeInTheDocument();
    expect(screen.getByText("Reschedule request")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /^From .* to / })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline" })).toBeInTheDocument();
    expect(screen.getByText(/Court hearing that morning/)).toBeInTheDocument();
    expect(screen.queryByText(/Someone else's request/)).not.toBeInTheDocument();
  });

  it('marks the booking "Reschedule requested" with a "Moving to" pill and hides the lawyer\'s own Reschedule', async () => {
    renderPage();

    expect(await screen.findByText("Reschedule requested")).toBeInTheDocument();
    expect(screen.getByText(/Moving to Nov 24/)).toBeInTheDocument();
    expect(screen.getByText(/Answer the request above first/)).toBeInTheDocument();
    expect(screen.queryByText("Pick a new time yourself")).not.toBeInTheDocument();
  });

  it('after Accept, shows the new time, a "Was" pill and the Reschedule row', async () => {
    mockedPost.mockImplementation(() => {
      booking = makeBooking({ start_time: NEW_START, end_time: NEW_END });
      requests = [];
      return Promise.resolve({ data: {} });
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Accept" }));

    expect(await screen.findByText(/Was .*Nov 20/)).toBeInTheDocument();
    expect(mockedPost).toHaveBeenCalledWith("/db_api/reschedule_request/9/accept");
    expect(screen.queryByText("Needs your decision")).not.toBeInTheDocument();
    expect(screen.getByText("Upcoming")).toBeInTheDocument();
    expect(screen.getByText("Pick a new time yourself")).toBeInTheDocument();
    expect(screen.queryByText(/already answered/)).not.toBeInTheDocument();
  });

  it('after Decline, keeps the time with no "Was" pill', async () => {
    mockedPost.mockImplementation(() => {
      requests = [];
      return Promise.resolve({ data: {} });
    });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Decline" }));

    expect(await screen.findByText("Upcoming")).toBeInTheDocument();
    expect(mockedPost).toHaveBeenCalledWith("/db_api/reschedule_request/9/decline");
    expect(screen.queryByText(/Was .*Nov 20/)).not.toBeInTheDocument();
    expect(screen.queryByText(/already answered/)).not.toBeInTheDocument();
    expect(screen.getByText("Pick a new time yourself")).toBeInTheDocument();
  });

  it("says the request was already answered when it disappears without an answer here", async () => {
    renderPage();
    await screen.findByText("Needs your decision");

    requests = [];
    booking = makeBooking({ start_time: NEW_START, end_time: NEW_END });
    await changeBooking(42);

    expect(await screen.findByText(/This request was already answered/)).toBeInTheDocument();
    expect(screen.queryByText("Needs your decision")).not.toBeInTheDocument();
    expect(screen.getByText(/Was .*Nov 20/)).toBeInTheDocument();
  });

  // A paid booking is final: an unconfirmed one is only waiting on the network, not on the lawyer.
  it("asks no decision about an unconfirmed booking and keeps its payment closed", async () => {
    requests = [];
    booking = makeBooking({
      attorney_confirmed: false,
      payment_tier: "lud16_manual_confirm",
      lightning_payment_hash: "5b1f0c9e",
    });
    renderPage();

    expect(await screen.findByText("Waiting for payment to confirm")).toBeInTheDocument();
    expect(screen.queryByText("Booking request")).not.toBeInTheDocument();
    expect(screen.queryByText("Needs your decision")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /View proof/ })).toHaveAttribute("aria-expanded", "false");
  });

  it("names the client from their profile and opens their file", async () => {
    mockedMany.mockResolvedValue(new Map([["npub1maria", { display_name: "Maria Santos" }]]));
    renderPage();

    expect(await screen.findAllByText("Maria Santos")).not.toHaveLength(0);
    fireEvent.click(screen.getByRole("link", { name: /Open file/ }));

    expect(mockNavigate).toHaveBeenCalledWith("/admin/clients?matter=5");
  });

  it("does not link the client row when the booking has no matter", async () => {
    booking = makeBooking({ matter_id: null });
    mockedMany.mockResolvedValue(new Map([["npub1maria", { display_name: "Maria Santos" }]]));
    renderPage();

    expect(await screen.findAllByText("Maria Santos")).not.toHaveLength(0);
    expect(screen.queryByRole("link", { name: /Open file/ })).not.toBeInTheDocument();
  });

  it("does not link the client row inside the app's sheet, which cannot leave the sheet", async () => {
    mockEmbedded = true;
    mockedMany.mockResolvedValue(new Map([["npub1maria", { display_name: "Maria Santos" }]]));
    renderPage();

    expect(await screen.findAllByText("Maria Santos")).not.toHaveLength(0);
    expect(screen.queryByRole("link", { name: /Open file/ })).not.toBeInTheDocument();
  });

  it("opens the payment proof on View proof and offers Hide proof", async () => {
    requests = [];
    booking = makeBooking({ payment_tier: "lud16_manual_confirm", payment_proof_key: "proof/1.png" });
    renderPage();

    const toggle = await screen.findByRole("button", { name: /View proof/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);

    expect(await screen.findByRole("button", { name: /Hide proof/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Screenshot the client sent/)).toBeInTheDocument();
  });

  it("still shows the booking when the request list fails to load", async () => {
    requestsFail = true;
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    renderPage();

    expect(await screen.findByText("Consultation")).toBeInTheDocument();
    await waitFor(() => expect(mockedGet).toHaveBeenCalledWith("/db_api/lawyer_bookings/reschedule_requests"));
    expect(screen.queryByText("Needs your decision")).not.toBeInTheDocument();
    expect(screen.queryByText(/Booking not found/)).not.toBeInTheDocument();
  });

  it("opens the lawyer's own reschedule picker from the Move it row", async () => {
    requests = [];
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: /Pick a new time yourself/ }));

    expect(screen.getByText("Reschedule picker")).toBeInTheDocument();
  });
});

// The dashboard card, the calendar panel and the phone calendar open this page with
// `openReschedule` so the lawyer lands on the picker; it opens only where the row would offer it.
describe("booking page opened from a Reschedule button", () => {
  function renderWithReschedule() {
    return render(
      <MemoryRouter initialEntries={[{ pathname: "/admin/bookings/42", state: { openReschedule: true } }]}>
        <Routes>
          <Route path="/admin/bookings/:id" element={<BookingDetailPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it("opens the picker once the booking has loaded", async () => {
    requests = [];
    renderWithReschedule();

    expect(await screen.findByText("Reschedule picker")).toBeInTheDocument();
  });

  it("keeps the picker closed while the client's own request waits, and says why", async () => {
    renderWithReschedule();

    expect(await screen.findByText(/Answer the request above first/)).toBeInTheDocument();
    expect(screen.queryByText("Reschedule picker")).not.toBeInTheDocument();
  });

  it("keeps the picker closed for a session that has already started", async () => {
    requests = [];
    booking = makeBooking({ start_time: "2000-01-01T04:00:00Z", end_time: "2000-01-01T04:50:00Z" });
    renderWithReschedule();

    await waitFor(() => expect(mockedGet).toHaveBeenCalledWith("/db_api/lawyer_bookings/42"));
    await screen.findByText("Open file");
    expect(screen.queryByText("Reschedule picker")).not.toBeInTheDocument();
  });

  it("does not open the picker when the page is opened the ordinary way", async () => {
    requests = [];
    renderPage();

    expect(await screen.findByText("Pick a new time yourself")).toBeInTheDocument();
    expect(screen.queryByText("Reschedule picker")).not.toBeInTheDocument();
  });
});
