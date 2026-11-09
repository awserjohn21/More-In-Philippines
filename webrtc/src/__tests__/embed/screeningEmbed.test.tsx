import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import { listLegacyApprovals, listScreeningSubmissions } from "../../components/Screening/screeningApi";

jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  listScreeningSubmissions: jest.fn(),
  listLegacyApprovals: jest.fn(),
  updateScreeningDecision: jest.fn(),
  decideLegacyApproval: jest.fn(),
}));
jest.mock("../../components/Utils/AlertContext", () => ({
  __esModule: true,
  showAlert: jest.fn(),
  showConfirm: jest.fn(() => Promise.resolve(true)),
}));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: jest.fn(() => "deadbeef"),
  fetchMetadata: jest.fn(() => Promise.resolve(null)),
}));

const pending = {
  id: 12, client_id: 49, client_npub: "npub1testapplicant0000000000000000000000000000000000000000",
  lawyer_id: 3, certificate_key: "certs/12.jpg", status: "pending" as const, reviewer_notes: null,
  created_at: "2026-09-01T00:00:00Z", processing_state: "completed",
  classification_label: "certificate_of_indigency", classification_confidence: 0.91,
};

const renderAt = (path: string) =>
  render(<MemoryRouter initialEntries={[path]}><LawyerScreeningQueuePage /></MemoryRouter>);

beforeEach(() => {
  (listScreeningSubmissions as jest.Mock).mockResolvedValue([pending]);
  (listLegacyApprovals as jest.Mock).mockResolvedValue([]);
  // A wide WebView (a tablet): no phone breakpoint matches.
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false, media: query,
    addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  }));
});

describe("screening queue inside the app", () => {
  it("at /app/screening drops the back link and header and keeps the phone cards on a wide screen", async () => {
    renderAt("/app/screening");
    await screen.findByRole("button", { name: "Approve request #12" });
    expect(screen.queryByRole("button", { name: "Back to Dashboard" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Refresh" })).not.toBeInTheDocument();
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("follows the phone app: a page title and status pills with their counts", async () => {
    renderAt("/app/screening");
    await screen.findByRole("button", { name: "Approve request #12" });
    expect(screen.getByRole("heading", { level: 1, name: "Screening" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Pending \d+$/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
  });

  it("outside the app still offers the way back and the desktop table", async () => {
    renderAt("/lawyer/screening");
    expect(await screen.findByRole("button", { name: "Back to Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh" })).toBeInTheDocument();
    expect(await screen.findByRole("grid")).toBeInTheDocument();
  });
});
