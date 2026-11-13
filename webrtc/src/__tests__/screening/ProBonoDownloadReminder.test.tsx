import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProBonoDownloadReminder from "../../components/Screening/ProBonoDownloadReminder";
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from "../../components/Screening/screeningApi";

jest.mock("../../components/Screening/screeningApi", () => ({
  listScreeningSubmissions: jest.fn(),
  fetchRetentionPolicyOrDefault: jest.fn(),
}));
const mockedList = listScreeningSubmissions as jest.MockedFunction<typeof listScreeningSubmissions>;
const mockedPolicy = fetchRetentionPolicyOrDefault as jest.MockedFunction<typeof fetchRetentionPolicyOrDefault>;

// Frozen "now": fixtures below are written relative to it so the 48-hour gate is deterministic.
const NOW = new Date("2026-11-10T08:00:00Z");

const approvedDueAt = (removedAt: string, id = 7) => ({
  id,
  lawyer_id: 3,
  certificate_key: `pro-bono-uploads/49/${id}.jpg`,
  status: "approved" as const,
  created_at: "2026-10-01T00:00:00Z",
  form_data: { full_name: "Juan" },
  form_soft_deleted_at: removedAt,
});

function renderReminder() {
  return render(
    <MemoryRouter initialEntries={["/admin/dashboard"]}>
      <Routes>
        <Route path="/admin/dashboard" element={<ProBonoDownloadReminder />} />
        <Route path="/lawyer/screening" element={<div>queue page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ProBonoDownloadReminder", () => {
  beforeEach(() => {
    sessionStorage.clear();
    mockedList.mockReset();
    mockedPolicy.mockReset();
    jest.useFakeTimers().setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("stays hidden when the sweep is disabled, even with forms about to be removed", async () => {
    mockedPolicy.mockResolvedValue({ enabled: false, retention_days: 7 });
    mockedList.mockResolvedValue([approvedDueAt("2026-11-04T00:00:00Z")]); // removal in 1 day
    renderReminder();
    await waitFor(() => expect(mockedPolicy).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mockedList).not.toHaveBeenCalled();
  });

  it("stays hidden outside the last 48 hours", async () => {
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 7 });
    mockedList.mockResolvedValue([approvedDueAt("2026-11-11T08:00:00Z")]); // removal 8 days out
    renderReminder();
    await waitFor(() => expect(mockedList).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("shows inside the last 48 hours, reading the real retention window from the API", async () => {
    // A 10-day window (not the 7-day default) is what puts this removal inside the 48h gate:
    // 2026-11-01 + 10 days = 2026-11-11, 16 hours from the frozen "now".
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 10 });
    mockedList.mockResolvedValue([approvedDueAt("2026-11-01T00:00:00Z")]);
    renderReminder();
    fireEvent.click(await screen.findByRole("button", { name: /approved pro bono form/i }));
    expect(await screen.findByText("queue page")).toBeInTheDocument();
  });

  it("counts only the undismissed forms", async () => {
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 7 });
    mockedList.mockResolvedValue([
      approvedDueAt("2026-11-04T00:00:00Z", 7),
      approvedDueAt("2026-11-04T00:00:00Z", 8),
    ]);
    renderReminder();
    expect(await screen.findByText(/2 approved pro bono forms/i)).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: /close/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closes with the x and stays closed for the session", async () => {
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 7 });
    mockedList.mockResolvedValue([approvedDueAt("2026-11-04T00:00:00Z")]);
    const { unmount } = renderReminder();
    fireEvent.click(await screen.findByRole("button", { name: /close/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    unmount();
    renderReminder();
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
