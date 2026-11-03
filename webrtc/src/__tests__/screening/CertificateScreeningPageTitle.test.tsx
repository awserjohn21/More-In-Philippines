// The tab title matches the page's heading: the certificate in the Philippines, a Pro Bono
// request anywhere else.
import { render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import CertificateScreeningPage from "../../components/Screening/CertificateScreeningPage";
import { useUnreadTitleCount } from "../../components/Chat/unreadTitle";

jest.mock("../../components/Utils/AlertContext", () => ({ __esModule: true, showAlert: jest.fn() }));
jest.mock("../../components/Utils/apiClient", () => ({ __esModule: true, extractApiError: jest.fn(() => "error") }));
jest.mock("../../components/Utils/NostrUtilsGlobal", () => ({
  __esModule: true,
  convertToHex: () => null,
  fetchMetadata: jest.fn(),
}));

let mockCountry: string | null = "PH";
jest.mock("../../components/Utils/accountCountry", () => ({
  __esModule: true,
  getAccountCountry: () => Promise.resolve(mockCountry),
  checkLocation: () => Promise.resolve("inside_philippines"),
}));
jest.mock("../../components/Screening/screeningApi", () => ({
  __esModule: true,
  fetchLawyers: () => Promise.resolve([]),
  listScreeningSubmissions: () => Promise.resolve([]),
  uploadScreeningImage: () => Promise.resolve("key"),
  createScreeningSubmission: () => Promise.resolve({ id: 7, status: "pending" }),
}));

const label = () => useUnreadTitleCount.getState().label;

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/screening/certificate-indigency"]}>
      <CertificateScreeningPage />
    </MemoryRouter>,
  );
}

beforeAll(() => {
  URL.createObjectURL = jest.fn(() => "blob:preview");
  URL.revokeObjectURL = jest.fn();
});
afterEach(() => useUnreadTitleCount.setState({ unread: 0, label: null }));

describe("CertificateScreeningPage tab title", () => {
  it("names the certificate for an account in the Philippines", async () => {
    mockCountry = "PH";
    renderPage();
    await waitFor(() => expect(label()).toBe("Certificate of Indigency Screening"));
  });

  it("names the certificate while the country is still loading, as the heading does", () => {
    mockCountry = "PH";
    renderPage();
    expect(label()).toBe("Certificate of Indigency Screening");
  });

  it("names a Pro Bono request for an account elsewhere", async () => {
    mockCountry = "JP";
    renderPage();
    await waitFor(() => expect(label()).toBe("Request Pro Bono"));
  });

  it("clears when the client leaves the page", () => {
    mockCountry = "PH";
    const { unmount } = renderPage();
    unmount();
    expect(label()).toBeNull();
  });
});
