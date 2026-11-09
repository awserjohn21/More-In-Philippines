import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import { listLegacyApprovals, listScreeningSubmissions } from "../../components/Screening/screeningApi";
import { setChatAllowed } from "../../components/Chat/chatGate";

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
jest.mock("../../components/Screening/decisionMessage", () => ({ __esModule: true, sendDecisionMessage: jest.fn() }));
jest.mock("../../components/Chat/chatGate", () => ({ __esModule: true, setChatAllowed: jest.fn() }));

const NPUB = "npub1testapplicant000000000000000000000000000000000000000000";
const row = (id: number, chat_allowed: boolean) => ({
  id,
  client_id: 49,
  client_npub: NPUB,
  lawyer_id: 3,
  certificate_key: `certs/${id}.jpg`,
  status: "rejected" as const,
  reviewer_notes: null,
  created_at: "2026-09-01T00:00:00Z",
  chat_allowed,
});
const mockedSet = setChatAllowed as jest.Mock;

describe("LawyerScreeningQueuePage — Allow chat", () => {
  beforeEach(() => {
    (listLegacyApprovals as jest.Mock).mockResolvedValue([]);
    // Two requests from one client share one chat, so both rows must follow one toggle.
    (listScreeningSubmissions as jest.Mock).mockResolvedValue([row(12, false), row(11, false)]);
    mockedSet.mockReset();
    // Phone card path; see the pro bono code test for why.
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

  const render_ = () =>
    render(
      <MemoryRouter initialEntries={["/lawyer/screening?filter=all"]}>
        <LawyerScreeningQueuePage />
      </MemoryRouter>,
    );

  it("allows the client on every one of their rows", async () => {
    mockedSet.mockResolvedValue({ silenced: false });
    render_();
    const buttons = await screen.findAllByRole("button", { name: "Allow chat" });
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0]);

    await waitFor(() => expect(screen.getAllByRole("button", { name: "Close chat" })).toHaveLength(2));
    expect(mockedSet).toHaveBeenCalledWith(NPUB, true);
  });

  it("leaves the client gated when the change fails", async () => {
    mockedSet.mockRejectedValue(new Error("offline"));
    render_();
    fireEvent.click((await screen.findAllByRole("button", { name: "Allow chat" }))[0]);

    await waitFor(() => expect(mockedSet).toHaveBeenCalled());
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Allow chat" })[0]).toBeEnabled());
    expect(screen.queryByRole("button", { name: "Close chat" })).toBeNull();
  });
});
