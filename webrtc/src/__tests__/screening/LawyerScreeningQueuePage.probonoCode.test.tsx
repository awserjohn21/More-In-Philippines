import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import {
  listLegacyApprovals,
  listScreeningSubmissions,
  updateScreeningDecision,
} from "../../components/Screening/screeningApi";
import { showAlert } from "../../components/Utils/AlertContext";
import { sendDecisionMessage } from "../../components/Screening/decisionMessage";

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

jest.mock("../../components/Screening/decisionMessage", () => ({
  __esModule: true,
  sendDecisionMessage: jest.fn(),
}));

const mockApiPost = jest.fn();
jest.mock("../../components/Utils/apiClient", () => ({
  ...jest.requireActual("../../components/Utils/apiClient"),
  __esModule: true,
  default: { post: (...a: unknown[]) => mockApiPost(...a) },
}));

const mockedList = listScreeningSubmissions as jest.Mock;
const mockedLegacy = listLegacyApprovals as jest.Mock;
const mockedDecide = updateScreeningDecision as jest.Mock;
const mockedAlert = showAlert as jest.Mock;
const mockedSend = sendDecisionMessage as jest.Mock;

const SUBMISSION = {
  id: 12,
  client_id: 49,
  client_npub: "npub1testapplicant000000000000000000000000000000000000000000",
  lawyer_id: 3,
  certificate_key: "certs/12.jpg",
  status: "pending" as const,
  reviewer_notes: null,
  created_at: "2026-09-01T00:00:00Z",
  processing_state: "completed",
  classification_label: "certificate_of_indigency",
  classification_confidence: 0.91,
  form_data: {},
};

/** The 409 shape the backend returns once it has no monthly code left to claim. */
function noCodeError() {
  return {
    isAxiosError: true,
    message: "Request failed with status code 409",
    response: {
      status: 409,
      data: {
        error: "Generate a pro bono code for this month before approving requests.",
        code: "NO_PROBONO_CODE_AVAILABLE",
        details: {},
      },
    },
    config: { baseURL: "https://localhost:6969" },
  };
}

function renderQueue() {
  return render(
    <MemoryRouter initialEntries={["/lawyer/screening"]}>
      <Routes>
        <Route path="/lawyer/screening" element={<LawyerScreeningQueuePage />} />
        <Route path="/admin/gain" element={<div>Gain page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

/**
 * The notes control for a row. Resolving straight to the textarea is the assertion: the label
 * is passed through `slotProps.htmlInput`, because a bare `aria-label` on a MUI `TextField`
 * names its FormControl wrapper and leaves the control itself anonymous.
 */
function notesInput(requestId: number) {
  return screen.getByLabelText(`Reviewer notes for request #${requestId}`);
}

/** Clicks Approve on the seeded submission and waits for the decision call to settle. */
async function approve() {
  fireEvent.click(await screen.findByRole("button", { name: "Approve request #12" }));
  await waitFor(() => expect(mockedDecide).toHaveBeenCalled());
}

describe("LawyerScreeningQueuePage — the pro-bono code on a decision", () => {
  beforeEach(() => {
    mockedList.mockResolvedValue([SUBMISSION]);
    mockedLegacy.mockResolvedValue([]);
    // `clearMocks` resets calls but not implementations, so a test that makes the DM reject
    // would otherwise leak that into every test after it.
    mockApiPost.mockReset();
    mockedSend.mockReset();
    mockedSend.mockResolvedValue(true);

    // jsdom reports 0px, so every `useMediaQuery` breakpoint has to be answered explicitly.
    // Matching everything puts the page on its phone card path, which renders the same
    // decision buttons and notes field as the desktop grid without DataGrid's virtualisation
    // (which measures a container jsdom gives no width).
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

  it("explains the blocked approval and offers the code generator", async () => {
    mockedDecide.mockRejectedValue(noCodeError());
    renderQueue();
    await approve();

    // The server's own sentence, not one invented here — it is the only place that knows
    // how the lawyer's quota is phrased.
    expect(
      await screen.findByText(/Generate a pro bono code for this month before approving requests\./),
    ).toBeInTheDocument();
    expect(screen.getByText(/The request is still pending/)).toBeInTheDocument();
    expect(mockedAlert).toHaveBeenCalledWith(
      "Generate a pro bono code for this month before approving requests.",
      "warning",
    );
  });

  it("leaves the request pending with its typed notes intact", async () => {
    mockedDecide.mockRejectedValue(noCodeError());
    renderQueue();

    await screen.findByRole("button", { name: "Approve request #12" });
    fireEvent.change(notesInput(12), {
      target: { value: "Interviewed 2026-09-02, qualifies." },
    });

    await approve();

    // A refused approval must not cost the reviewer their work: the row stays actionable and
    // the note survives, so retrying after generating a code is one click.
    expect(await screen.findByRole("button", { name: "Approve request #12" })).toBeEnabled();
    expect(notesInput(12)).toHaveValue("Interviewed 2026-09-02, qualifies.");
    expect(mockedDecide).toHaveBeenCalledWith(12, {
      status: "approved",
      reviewer_notes: "Interviewed 2026-09-02, qualifies.",
    });
  });

  it("routes to the generator from the banner", async () => {
    mockedDecide.mockRejectedValue(noCodeError());
    renderQueue();
    await approve();

    fireEvent.click(await screen.findByRole("button", { name: "Generate codes" }));

    expect(await screen.findByText("Gain page")).toBeInTheDocument();
  });

  it("messages the client once the approval is saved, as the lawyer the server recorded", async () => {
    mockedDecide.mockResolvedValue({ ...SUBMISSION, status: "approved" });
    renderQueue();
    await approve();

    await waitFor(() =>
      expect(mockedSend).toHaveBeenCalledWith({
        clientNpub: SUBMISSION.client_npub,
        status: "approved",
        lawyerId: 3,
        notes: null,
      }),
    );
    expect(await screen.findByText("Client messaged")).toBeInTheDocument();
    // The chat message is signed in the browser, never handed to the server to post.
    expect(mockApiPost).not.toHaveBeenCalledWith("/api/chat/send", expect.anything());
  });

  it("sends the reviewer's notes with a rejection", async () => {
    mockedDecide.mockResolvedValue({ ...SUBMISSION, status: "rejected", reviewer_notes: "Income above the limit." });
    renderQueue();

    fireEvent.click(await screen.findByRole("button", { name: "Deny request #12" }));
    await waitFor(() =>
      expect(mockedSend).toHaveBeenCalledWith(
        expect.objectContaining({ status: "rejected", notes: "Income above the limit." }),
      ),
    );
  });

  it("never messages the client about a decision that failed to save", async () => {
    mockedDecide.mockRejectedValue(noCodeError());
    renderQueue();
    await approve();

    await screen.findByText(/The request is still pending/);
    expect(mockedSend).not.toHaveBeenCalled();
  });

  it("says when the client was not messaged and resends on Message client", async () => {
    mockedDecide.mockResolvedValue({ ...SUBMISSION, status: "approved" });
    mockedSend.mockResolvedValueOnce(false);
    renderQueue();
    await approve();

    expect(await screen.findByText(/Approved, but the client wasn’t messaged\./)).toBeInTheDocument();
    // Approving opens the downloads dialog over the queue; the row is behind it.
    fireEvent.click(screen.getByRole("button", { name: "Message client", hidden: true }));

    await waitFor(() => expect(mockedSend).toHaveBeenCalledTimes(2));
    expect(mockedSend.mock.calls[1][0]).toEqual(mockedSend.mock.calls[0][0]);
    expect(await screen.findByText("Client messaged")).toBeInTheDocument();
  });

  it("shows no banner for an unrelated failure", async () => {
    mockedDecide.mockRejectedValue({
      isAxiosError: true,
      message: "Request failed with status code 500",
      response: { status: 500, data: { error: "Internal server error" } },
      config: { baseURL: "https://localhost:6969" },
    });
    renderQueue();
    await approve();

    await waitFor(() =>
      expect(mockedAlert).toHaveBeenCalledWith("Internal server error", "danger"),
    );
    expect(screen.queryByRole("button", { name: "Generate codes" })).not.toBeInTheDocument();
  });
});
