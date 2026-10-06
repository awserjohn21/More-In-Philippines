import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ProBonoDownloadReminder from "../../components/Screening/ProBonoDownloadReminder";
import { listScreeningSubmissions } from "../../components/Screening/screeningApi";

jest.mock("../../components/Screening/screeningApi", () => ({
  listScreeningSubmissions: jest.fn(),
}));
const mockedList = listScreeningSubmissions as jest.MockedFunction<typeof listScreeningSubmissions>;

const approved = {
  id: 7,
  lawyer_id: 3,
  certificate_key: "pro-bono-uploads/49/a.jpg",
  status: "approved" as const,
  created_at: "2026-10-01T00:00:00Z",
  form_data: { full_name: "Juan" },
  form_soft_deleted_at: "2026-10-01T00:00:00Z",
};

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
  beforeEach(() => sessionStorage.clear());

  it("stays hidden when no approved form is waiting", async () => {
    mockedList.mockResolvedValue([]);
    renderReminder();
    await waitFor(() => expect(mockedList).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens the queue when clicked", async () => {
    mockedList.mockResolvedValue([approved]);
    renderReminder();
    fireEvent.click(await screen.findByRole("button", { name: /approved pro bono form/i }));
    expect(await screen.findByText("queue page")).toBeInTheDocument();
  });

  it("closes with the x and stays closed for the session", async () => {
    mockedList.mockResolvedValue([approved]);
    const { unmount } = renderReminder();
    fireEvent.click(await screen.findByRole("button", { name: /close/i }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    unmount();
    renderReminder();
    await waitFor(() => expect(mockedList).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
