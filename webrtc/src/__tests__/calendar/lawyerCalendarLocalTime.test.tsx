import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material/styles";

import LawyerCalendar from "../../components/Admin/Calendar/LawyerCalendar";
import api from "../../components/Utils/apiClient";
import { buildTheme } from "../../theme";

jest.mock("../../components/Utils/apiClient", () => {
  const actual = jest.requireActual("../../components/Utils/apiClient");
  return {
    __esModule: true,
    default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
    extractApiError: actual.extractApiError,
    extractApiErrorCode: actual.extractApiErrorCode,
  };
});

jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));

jest.mock("../../components/Utils/AuthContext", () => ({
  ...jest.requireActual("../../components/Utils/AuthContext"),
  getNamespacedAccountInfo: jest.fn(() => ({ pubkey: "ab".repeat(32) })),
}));

jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn((npub: string) => npub),
  fetchMetadata: jest.fn(() => Promise.resolve({})),
}));

jest.mock("../../components/Admin/Calendar/NostrCalendar", () => ({
  __esModule: true,
  fetchNostrCalendarEvents: jest.fn(() => Promise.resolve([])),
  publishCalendarEvent: jest.fn(() => Promise.resolve()),
}));

const mockHolidayHook = { holidays: [], onVisibleRangeChange: jest.fn() };
jest.mock("../../components/Calendar/useHolidays", () => ({
  __esModule: true,
  useHolidays: () => mockHolidayHook,
}));

const mockedApi = api as unknown as { get: jest.Mock; post: jest.Mock; patch: jest.Mock };

// The client booking page builds its slots in local time (bookingAvailability.ts), so a
// block the lawyer types as 9:00 AM has to be stored as 9:00 AM local to block that slot.
const now = new Date();
const localAt = (day: number, h: number, m = 0) => new Date(now.getFullYear(), now.getMonth(), day, h, m);
const today = now.getDate();

function ownBlock(start: Date, end: Date, reason: string) {
  return {
    id: 31, client_id: null, start_time: start.toISOString(), end_time: end.toISOString(),
    status: "unavailable", reason, event_type: "unavailable", title: null, description: null,
  };
}

function serve(slots: unknown[]) {
  mockedApi.get.mockImplementation((url: string) =>
    Promise.resolve({ data: url === "/db_api/lawyer_unavailable_slots" ? slots : [] }),
  );
}

const renderPage = () =>
  render(
    <ThemeProvider theme={buildTheme("dark")}>
      <MemoryRouter>
        <LawyerCalendar />
      </MemoryRouter>
    </ThemeProvider>,
  );

/** The chip-click and drag paths below go through the month grid, which sits behind the Month switch. */
function renderMonth() {
  renderPage();
  fireEvent.click(screen.getByRole("button", { name: "Month" }));
}

async function openCreateForm() {
  renderPage();
  await waitFor(() => expect(screen.queryByText("Loading calendar...")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "New event" }));
  fireEvent.change(screen.getByPlaceholderText("Unavailable"), { target: { value: "Hearing" } });
}

describe("Schedule tab: the times a lawyer types are local time", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    mockedApi.post.mockResolvedValue({ data: { id: 99 } });
    mockedApi.patch.mockResolvedValue({ data: {} });
    serve([]);
  });

  it("saves 9:00 – 10:00 AM as 9:00 – 10:00 AM local, not UTC", async () => {
    await openCreateForm();
    fireEvent.click(screen.getByRole("button", { name: "Create Event" }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalled());
    const [url, body] = mockedApi.post.mock.calls[0];
    expect(url).toBe("/db_api/add_unavailable_slot");
    expect(body.start_time).toBe(localAt(today, 9).toISOString());
    expect(body.end_time).toBe(localAt(today, 10).toISOString());
  });

  it("blocks a whole day from local midnight to the end of that local day", async () => {
    await openCreateForm();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Create Event" }));

    await waitFor(() => expect(mockedApi.post).toHaveBeenCalled());
    const body = mockedApi.post.mock.calls[0][1];
    expect(body.start_time).toBe(localAt(today, 0).toISOString());
    expect(body.end_time).toBe(new Date(now.getFullYear(), now.getMonth(), today, 23, 59, 59, 999).toISOString());
  });

  it("opens an existing block at the hour it shows on the calendar, and saves it unchanged", async () => {
    const start = localAt(today, 13, 30);
    const end = localAt(today, 15);
    serve([ownBlock(start, end, "Hearing")]);
    renderMonth();

    fireEvent.click(await screen.findByTitle(/^Hearing ·/));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));

    const [startHour, startMinute, endHour, endMinute] = screen.getAllByRole("spinbutton") as HTMLInputElement[];
    expect([startHour.value, startMinute.value, endHour.value, endMinute.value]).toEqual(["01", "30", "03", "00"]);

    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await waitFor(() => expect(mockedApi.patch).toHaveBeenCalled());
    const body = mockedApi.patch.mock.calls[0][1];
    expect(body.start_time).toBe(start.toISOString());
    expect(body.end_time).toBe(end.toISOString());
  });

  it("keeps the local time of day when a block is dragged to another day", async () => {
    const target = today < 28 ? today + 1 : today - 1;
    serve([ownBlock(localAt(today, 7, 30), localAt(today, 8, 30), "Early call")]);
    renderMonth();

    const chip = await screen.findByTitle(/^Early call ·/);
    const cell = screen.getByText(String(target), { selector: "div" }).parentElement!.parentElement!;
    const dataTransfer = { effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(chip, { dataTransfer });
    fireEvent.dragOver(cell, { dataTransfer });
    fireEvent.drop(cell, { dataTransfer });

    await waitFor(() => expect(mockedApi.patch).toHaveBeenCalled());
    const body = mockedApi.patch.mock.calls[0][1];
    expect(body.start_time).toBe(localAt(target, 7, 30).toISOString());
    expect(body.end_time).toBe(localAt(target, 8, 30).toISOString());
  });
});
