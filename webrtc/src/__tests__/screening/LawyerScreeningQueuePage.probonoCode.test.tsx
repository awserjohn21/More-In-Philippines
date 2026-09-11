import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import {
  listLegacyApprovals,
  listScreeningSubmissions,
  updateScreeningDecision,
} from "../../components/Screening/screeningApi";
import { showAlert } from "../../components/Utils/AlertContext";
import { notifyClient } from "../../components/Utils/notifyMessaging";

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

jest.mock("../../components/Utils/notifyMessaging", () => ({
  __esModule: true,
  notifyClient: jest.fn(() => Promise.resolve(true)),
  probonoApprovedDmBody: jest.fn((code: string) => `code is: ${code}`),
}));

const mockedList = listScreeningSubmissions as jest.Mock;
const mockedLegacy = listLegacyApprovals as jest.Mock;
const mockedDecide = updateScreeningDecision as jest.Mock;
const mockedAlert = showAlert as jest.Mock;
const mockedNotify = notifyClient as jest.Mock;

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
    mockedNotify.mockResolvedValue(true);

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

  it("sends the applicant their code once the approval is recorded", async () => {
    // The decision response is the only place the claimed code appears, so if the page does
    // not pass it on, the applicant is approved and never learns the code they were approved for.
    mockedDecide.mockResolvedValue({
      ...SUBMISSION,
      status: "approved",
      pro_bono_code: "PB-2026-09-004",
      client_npub: SUBMISSION.client_npub,
    });
    renderQueue();
    await approve();

    await waitFor(() =>
      expect(mockedNotify).toHaveBeenCalledWith(
        SUBMISSION.client_npub,
        expect.stringContaining("PB-2026-09-004"),
      ),
    );
  });

  it("sends nothing when the decision carried no code", async () => {
    // A plain certificate approval on a backend without code reservation claims nothing, so
    // there is no code to pass on and a DM would be an empty promise to the applicant.
    mockedDecide.mockResolvedValue({ ...SUBMISSION, status: "approved" });
    renderQueue();
    await approve();

    await waitFor(() => expect(mockedAlert).toHaveBeenCalledWith(expect.any(String), "success"));
    expect(mockedNotify).not.toHaveBeenCalled();
  });

  it("sends nothing on a rejection", async () => {
    mockedDecide.mockResolvedValue({
      ...SUBMISSION,
      status: "rejected",
      pro_bono_code: "PB-2026-09-004",
    });
    renderQueue();

    fireEvent.click(await screen.findByRole("button", { name: "Reject request #12" }));
    await waitFor(() => expect(mockedDecide).toHaveBeenCalled());

    await waitFor(() => expect(mockedAlert).toHaveBeenCalledWith(expect.any(String), "success"));
    expect(mockedNotify).not.toHaveBeenCalled();
  });

  it("still reports a recorded decision when the message cannot be delivered", async () => {
    // The decision is already committed server-side by this point. A relay that will not take
    // the DM must not make a saved approval look like it failed — and must not reject
    // unhandled, since the app buffers those into bug reports.
    mockedNotify.mockRejectedValue(new Error("relay unreachable"));
    mockedDecide.mockResolvedValue({
      ...SUBMISSION,
      status: "approved",
      pro_bono_code: "PB-2026-09-004",
      client_npub: SUBMISSION.client_npub,
    });
    const onUnhandled = jest.fn();
    process.on("unhandledRejection", onUnhandled);

    renderQueue();
    await approve();

    await waitFor(() => expect(mockedAlert).toHaveBeenCalledWith(expect.any(String), "success"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onUnhandled).not.toHaveBeenCalled();
    process.off("unhandledRejection", onUnhandled);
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
