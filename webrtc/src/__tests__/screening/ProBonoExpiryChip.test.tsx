// Tests for the top-bar pro-bono expiry chip. If these fail, a lawyer would report a wrong
// count or date, a chip stuck in the wrong urgency color, or the panel not opening on click.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ThemeProvider } from "@mui/material";
import ProBonoExpiryChip from "../../components/Screening/ProBonoExpiryChip";
import { fetchRetentionPolicyOrDefault, listScreeningSubmissions } from "../../components/Screening/screeningApi";
import { ScreeningSubmission } from "../../components/Screening/types";
import { lightTheme } from "../../theme";

jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  listScreeningSubmissions: jest.fn(),
  fetchRetentionPolicyOrDefault: jest.fn(),
}));

const mockNavigate = jest.fn();
jest.mock("../../hooks/useAppNavigate", () => ({
  useAppNavigate: () => mockNavigate,
  useIsEmbedded: () => false,
}));

const mockedList = listScreeningSubmissions as jest.MockedFunction<typeof listScreeningSubmissions>;
const mockedPolicy = fetchRetentionPolicyOrDefault as jest.MockedFunction<typeof fetchRetentionPolicyOrDefault>;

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

function renderChip(variant: "desktop" | "mobile" = "desktop") {
  return render(
    <ThemeProvider theme={lightTheme}>
      <MemoryRouter>
        <ProBonoExpiryChip variant={variant} />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe("ProBonoExpiryChip", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockedList.mockReset();
    mockedPolicy.mockReset();
    mockedPolicy.mockResolvedValue({ enabled: true, retention_days: 7 });
  });

  it("reads the count and the soonest batch's countdown", async () => {
    // Frozen "now" so the two removal batches land exactly 6 and 8 calendar days out.
    jest.useFakeTimers().setSystemTime(new Date("2026-11-10T08:00:00Z"));
    mockedList.mockResolvedValue(
      Array.from({ length: 11 }, (_, i) =>
        approved({ id: i + 1, form_soft_deleted_at: i < 6 ? "2026-11-09T00:00:00Z" : "2026-11-11T00:00:00Z" }),
      ),
    );
    renderChip();
    expect(await screen.findByText("11 forms expire")).toBeInTheDocument();
    expect(screen.getByText("6 days")).toBeInTheDocument();
    jest.useRealTimers();
  });

  it("reads tomorrow inside the last 48 hours", async () => {
    // Removal is exactly 24 real hours away (inside the 48h urgent window) and crosses into
    // the next calendar day in the pinned Asia/Manila test timezone, reading as "tomorrow".
    jest.useFakeTimers().setSystemTime(new Date("2026-11-10T08:00:00Z"));
    mockedList.mockResolvedValue([
      approved({ id: 1, form_soft_deleted_at: "2026-11-04T08:00:00Z" }),
      approved({ id: 2, form_soft_deleted_at: "2026-11-04T08:00:00Z" }),
      approved({ id: 3, form_soft_deleted_at: "2026-11-04T08:00:00Z" }),
    ]);
    renderChip();
    expect(await screen.findByText("3 forms expire")).toBeInTheDocument();
    expect(screen.getByText("tomorrow")).toBeInTheDocument();
    jest.useRealTimers();
  });

  it("reads 1 form expires, not 1 forms expire", async () => {
    mockedList.mockResolvedValue([approved({ id: 1, form_soft_deleted_at: "2026-11-01T00:00:00Z" })]);
    renderChip();
    expect(await screen.findByText("1 form expires")).toBeInTheDocument();
  });

  it("reads All forms saved once every approved form is downloaded", async () => {
    mockedList.mockResolvedValue([
      approved({ id: 1, form_soft_deleted_at: "2026-11-01T00:00:00Z", form_downloaded_at: "2026-11-02T00:00:00Z" }),
    ]);
    renderChip();
    expect(await screen.findByText("All forms saved")).toBeInTheDocument();
  });

  it("renders nothing when no approved form has been stamped", async () => {
    mockedList.mockResolvedValue([]);
    renderChip();
    await waitFor(() => expect(mockedList).toHaveBeenCalled());
    expect(screen.queryByText(/forms expire/)).not.toBeInTheDocument();
  });

  it("opens the panel on click and navigates to the Approved list from it", async () => {
    mockedList.mockResolvedValue([approved({ id: 1, form_soft_deleted_at: "2026-11-01T00:00:00Z" })]);
    const user = userEvent.setup();
    renderChip();
    await user.click(await screen.findByText(/expire/));
    await user.click(await screen.findByRole("button", { name: /download from approved list/i }));
    expect(mockNavigate).toHaveBeenCalledWith("/lawyer/screening?filter=approved");
  });
});
