import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import CertificateScreeningPage from "../../components/Screening/CertificateScreeningPage";

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  ...jest.requireActual("react-router-dom"),
  useNavigate: () => mockNavigate,
}));

jest.mock("../../components/Utils/AlertContext", () => ({ __esModule: true, showAlert: jest.fn() }));
jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, extractApiError: jest.fn(() => "error") }));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: () => null,
  fetchMetadata: jest.fn(),
}));

let mockCountry = "PH";
jest.mock("../../components/Utils/accountCountry", () => ({
  __esModule: true,
  getAccountCountry: () => Promise.resolve(mockCountry),
  checkLocation: () => Promise.resolve("inside_philippines"),
}));
jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  fetchLawyers: () => Promise.resolve([{ id: 106, name: "Atty. Reyes", npub: "npub1lawyer" }]),
  listScreeningSubmissions: () => Promise.resolve([]),
  uploadScreeningImage: () => Promise.resolve("key"),
  createScreeningSubmission: () => Promise.resolve({ id: 7, status: "pending" }),
}));
const sent = (title: string) => ({
  title,
  steps: expect.arrayContaining(["You get a notification with the answer."]),
  message: expect.stringContaining("Requests"),
  notice: "Request sent.",
  next: "requests",
});

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state: { lawyer: { id: 106 } } }]}>
      <CertificateScreeningPage />
    </MemoryRouter>,
  );
}

async function sendReason() {
  fireEvent.change(await screen.findByLabelText(/Source\/s of income/), { target: { value: "Part-time work" } });
  fireEvent.change(screen.getByLabelText(/Combined monthly family income/), { target: { value: "JPY 90,000" } });
  fireEvent.change(screen.getByLabelText(/Legal aid sought/), {
    target: { value: "My landlord kept my deposit and stopped answering." },
  });
  fireEvent.change(screen.getByLabelText(/Explain why you can't pay for a lawyer/), {
    target: { value: "I lost my job and cannot pay a lawyer." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Review your request" }));
  fireEvent.click(screen.getByRole("button", { name: "Send request" }));
}

describe("pro bono request on the phone", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
    mockCountry = "JP";
  });

  it("starts at the lawyer the client came from, not the picker", async () => {
    mockCountry = "PH";
    renderAt("/app/screening/certificate-indigency");
    expect(await screen.findByText("Applying to")).toBeInTheDocument();
    expect(screen.queryByText("Which lawyer are you asking?")).not.toBeInTheDocument();
  });

  it("after sending, opens the sheet's Done page", async () => {
    renderAt("/app/screening/certificate-indigency");
    await sendReason();
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining("booking-done"), { state: sent("Request sent to Atty. Reyes") }),
    );
  });

  it("on the normal site shows the same screen in place", async () => {
    renderAt("/screening/certificate-indigency");
    await sendReason();
    expect(await screen.findByRole("button", { name: "Go to Consultations" })).toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
