import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import CertificateScreeningPage from "../../components/Screening/CertificateScreeningPage";

jest.mock("../../components/Utils/AlertContext", () => ({ __esModule: true, showAlert: jest.fn() }));
jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, extractApiError: jest.fn(() => "error") }));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: () => null,
  fetchMetadata: jest.fn(),
}));

let mockCountry = "JP";
jest.mock("../../components/Utils/accountCountry", () => ({
  __esModule: true,
  getAccountCountry: () => Promise.resolve(mockCountry),
  checkLocation: () => Promise.resolve("outside_philippines"),
}));

const REASON =
  "Source/s of income: Part-time work\nCombined monthly family income: JPY 90,000\n" +
  "Legal aid sought: My landlord kept my deposit and stopped answering.\n" +
  "Explanation: I lost my job in August and support two children.";

let mockSubmissions: unknown[] = [];
jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  fetchLawyers: () =>
    Promise.resolve([
      { id: 106, name: "Atty. Reyes", npub: "npub1reyes" },
      { id: 107, name: "Atty. Cruz", npub: "npub1cruz" },
    ]),
  listScreeningSubmissions: () => Promise.resolve(mockSubmissions),
  uploadScreeningImage: () => Promise.resolve("key"),
  createScreeningSubmission: () => Promise.resolve({ id: 9, status: "pending" }),
}));

const request = (status: string, extra: Record<string, unknown> = {}) => ({
  id: 5,
  lawyer_id: 106,
  certificate_key: null,
  status,
  created_at: "2026-11-01T00:00:00Z",
  reason: REASON,
  ...extra,
});

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[{ pathname: "/screening/certificate-indigency", state: { lawyer: { id: 106 } } }]}>
      <CertificateScreeningPage />
    </MemoryRouter>,
  );
}

describe("asking another lawyer after a decline", () => {
  beforeEach(() => {
    mockCountry = "JP";
    mockSubmissions = [];
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
  });

  it("a declined request from outside the Philippines offers Ask another lawyer, which fills the form", async () => {
    mockSubmissions = [request("rejected", { reviewer_notes: "Outside my practice area." })];
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Ask another lawyer" }));

    expect(await screen.findByLabelText(/Source\/s of income/)).toHaveValue("Part-time work");
    expect(screen.getByLabelText(/Legal aid sought/)).toHaveValue("My landlord kept my deposit and stopped answering.");
  });

  it("no Ask another lawyer on pending or approved requests", async () => {
    mockSubmissions = [request("pending"), request("approved", { id: 6 })];
    renderPage();
    await screen.findByLabelText(/Source\/s of income/);
    expect(screen.queryByRole("button", { name: "Ask another lawyer" })).not.toBeInTheDocument();
  });

  it("is not offered for a declined request when the account is in the Philippines", async () => {
    mockCountry = "PH";
    mockSubmissions = [request("rejected")];
    renderPage();
    await screen.findByText("Not approved");
    expect(screen.queryByRole("button", { name: "Ask another lawyer" })).not.toBeInTheDocument();
  });
});
