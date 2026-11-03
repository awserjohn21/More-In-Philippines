// The tab title names the eligibility queue and the filter being shown.
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import { listLegacyApprovals, listScreeningSubmissions } from "../../components/Screening/screeningApi";
import { useUnreadTitleCount } from "../../components/Chat/unreadTitle";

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

jest.mock("../../components/Utils/documentViewer", () => ({
  __esModule: true,
  resolveDocumentUrl: jest.fn(() => Promise.resolve("https://example.test/doc")),
}));

beforeEach(() => {
  (listScreeningSubmissions as jest.Mock).mockResolvedValue([]);
  (listLegacyApprovals as jest.Mock).mockResolvedValue([]);
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: true,
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    addListener: jest.fn(),
    removeListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
});

afterEach(() => useUnreadTitleCount.setState({ unread: 0, label: null }));

function renderQueue(path = "/lawyer/screening") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LawyerScreeningQueuePage />
    </MemoryRouter>,
  );
}

describe("LawyerScreeningQueuePage tab title", () => {
  it("starts on the Pending filter", () => {
    renderQueue();
    expect(useUnreadTitleCount.getState().label).toBe("Eligibility Review - Pending");
  });

  it("follows the filter in the address, as the download reminder sends it", () => {
    renderQueue("/lawyer/screening?filter=approved");
    expect(useUnreadTitleCount.getState().label).toBe("Eligibility Review - Approved");
  });

  it("follows the filter the lawyer picks", () => {
    renderQueue();
    fireEvent.click(screen.getByRole("button", { name: /^rejected/i }));
    expect(useUnreadTitleCount.getState().label).toBe("Eligibility Review - Rejected");
  });

  it("clears when the lawyer leaves the page", () => {
    const { unmount } = renderQueue();
    unmount();
    expect(useUnreadTitleCount.getState().label).toBeNull();
  });
});
