// Tests that the expiry chip and banner both trust the backend's retention policy rather than
// a hardcoded 7-day guess. If these fail, either could show a countdown to a deletion that will
// never happen (the sweep is off), or disagree with the server about when a form is actually due.
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import ProBonoExpiryChip from "../../components/Screening/ProBonoExpiryChip";
import ProBonoDownloadReminder from "../../components/Screening/ProBonoDownloadReminder";
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from "../../components/Screening/screeningApi";
import { ScreeningSubmission } from "../../components/Screening/types";
import { lightTheme } from "../../theme";

jest.mock("../../components/Screening/screeningApi", () => ({
  listScreeningSubmissions: jest.fn(),
  fetchRetentionPolicyOrDefault: jest.fn(),
}));
jest.mock("../../hooks/useAppNavigate", () => ({
  useAppNavigate: () => jest.fn(),
  useIsEmbedded: () => false,
}));

const mockedList = listScreeningSubmissions as jest.MockedFunction<typeof listScreeningSubmissions>;
const mockedPolicy = fetchRetentionPolicyOrDefault as jest.MockedFunction<typeof fetchRetentionPolicyOrDefault>;

const NOW = new Date("2026-11-10T08:00:00Z");

const approved = (over: Partial<ScreeningSubmission>): ScreeningSubmission => ({
  id: 1,
  client_id: 49,
  lawyer_id: 30,
  certificate_key: "pro-bono-uploads/abc.jpg",
  status: "approved",
  created_at: "2026-08-20T10:00:00Z",
  form_data: { a: 1 },
  ...over,
});

function renderWithRoutes(node: React.ReactElement) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter initialEntries={["/admin/dashboard"]}>
        <Routes>
          <Route path="/admin/dashboard" element={node} />
          <Route path="/lawyer/screening" element={<div>queue page</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  mockedList.mockReset();
  mockedPolicy.mockReset();
  jest.useFakeTimers().setSystemTime(NOW);
});

afterEach(() => {
  jest.useRealTimers();
});

describe("when the sweep is disabled", () => {
  // Removal is only 1 day out — the loudest possible case — yet nothing is actually expiring,
  // so neither surface should say otherwise.
  const dueSoon = approved({ form_soft_deleted_at: "2026-11-04T08:00:00Z" });

  it("the chip renders nothing", async () => {
    mockedPolicy.mockResolvedValue({ enabled: false, retention_days: 7 });
    mockedList.mockResolvedValue([dueSoon]);
    renderWithRoutes(<ProBonoExpiryChip variant="desktop" />);
    await waitFor(() => expect(mockedPolicy).toHaveBeenCalled());
    expect(screen.queryByText(/forms expire/)).not.toBeInTheDocument();
    expect(mockedList).not.toHaveBeenCalled();
  });

  it("the banner renders nothing", async () => {
    mockedPolicy.mockResolvedValue({ enabled: false, retention_days: 7 });
    mockedList.mockResolvedValue([dueSoon]);
    renderWithRoutes(<ProBonoDownloadReminder />);
    await waitFor(() => expect(mockedPolicy).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("when the window is not the 7-day default", () => {
  it("the chip's removal date follows the API's retention_days", async () => {
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 14 });
    // +14 days from 2026-11-02 lands on 2026-11-16, 6 calendar days from the frozen NOW; the
    // old hardcoded 7-day default would have put this a week earlier, already past due.
    mockedList.mockResolvedValue([approved({ form_soft_deleted_at: "2026-11-02T00:00:00Z" })]);
    renderWithRoutes(<ProBonoExpiryChip variant="desktop" />);
    expect(await screen.findByText("1 form expires")).toBeInTheDocument();
    expect(screen.getByText("6 days")).toBeInTheDocument();
  });
});
