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
// The declaration form is covered by its own tests; here it only has to be complete.
jest.mock("../../components/Screening/declarationForm", () => ({
  ...jest.requireActual("../../components/Screening/declarationForm"),
  missingRequiredFields: () => [],
  hasClaimedGround: () => true,
}));

const PENDING = {
  title: "Pending review",
  message: "Certificate submitted. Status is now Pending review.",
  notice: "Certificate submitted. Status is now Pending review.",
};

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: path, state: { lawyer: { id: 106 } } }]}>
      <CertificateScreeningPage />
    </MemoryRouter>,
  );
}

describe("certificate screening on the phone", () => {
  beforeAll(() => {
    URL.createObjectURL = jest.fn(() => "blob:preview");
    URL.revokeObjectURL = jest.fn();
  });
  beforeEach(() => {
    mockNavigate.mockReset();
    mockCountry = "PH";
  });

  it("shows the chosen lawyer as a summary instead of the picker", async () => {
    renderAt("/app/screening/certificate-indigency");
    expect(await screen.findByText("Applying to")).toBeInTheDocument();
    expect(screen.getAllByText("Atty. Reyes").length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Assign to Lawyer")).not.toBeInTheDocument();
  });

  it("leaves the back link and the title to the sheet around it", async () => {
    renderAt("/app/screening/certificate-indigency");
    await screen.findByText("Applying to");
    expect(screen.queryByRole("button", { name: "Back to Home" })).not.toBeInTheDocument();
    expect(screen.queryByText("Certificate of Indigency Screening")).not.toBeInTheDocument();
  });

  it("keeps the picker on the normal site", async () => {
    renderAt("/screening/certificate-indigency");
    expect((await screen.findAllByText("Assign to Lawyer")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Applying to")).not.toBeInTheDocument();
  });

  it("after submitting, opens the Pending review sheet", async () => {
    const { container } = renderAt("/app/screening/certificate-indigency");
    await screen.findByText("Applying to");
    const input = container.querySelector('input[type="file"][accept="image/png,image/jpeg"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "c.png", { type: "image/png" })] } });
    fireEvent.submit(container.querySelector("form") as HTMLFormElement);
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining("booking-done"), { state: PENDING }),
    );
  });

  it("does the same after a request from outside the Philippines", async () => {
    mockCountry = "JP";
    renderAt("/app/screening/certificate-indigency");
    fireEvent.change(await screen.findByLabelText("Why are you asking for Pro Bono?"), {
      target: { value: "I lost my job and cannot pay a lawyer." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining("booking-done"), { state: PENDING }),
    );
  });

  it("on the normal site stays put after submitting", async () => {
    mockCountry = "JP";
    renderAt("/screening/certificate-indigency");
    fireEvent.change(await screen.findByLabelText("Why are you asking for Pro Bono?"), {
      target: { value: "I lost my job." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send request" })).toBeEnabled());
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
