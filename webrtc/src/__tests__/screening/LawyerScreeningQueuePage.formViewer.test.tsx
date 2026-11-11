import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import LawyerScreeningQueuePage from "../../components/Screening/LawyerScreeningQueuePage";
import {
  listLegacyApprovals,
  listScreeningSubmissions,
} from "../../components/Screening/screeningApi";
import { fetchDocumentBlob } from "../../components/Utils/documentViewer";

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
  fetchDocumentBlob: jest.fn(() => Promise.resolve(new Blob(["x"], { type: "image/jpeg" }))),
  fileNameFor: (_blob: Blob, base: string) => `${base}.jpg`,
}));

const mockedList = listScreeningSubmissions as jest.Mock;
const mockedLegacy = listLegacyApprovals as jest.Mock;
const mockedFetch = fetchDocumentBlob as jest.Mock;

function submission(overrides: Record<string, unknown> = {}) {
  return {
    id: 12,
    client_id: 49,
    client_npub: "npub1testapplicant0000000000000000000000000000000000000000",
    lawyer_id: 3,
    certificate_key: "certs/12.jpg",
    status: "pending" as const,
    reviewer_notes: null,
    created_at: "2026-09-01T00:00:00Z",
    processing_state: "completed",
    classification_label: "certificate_of_indigency",
    classification_confidence: 0.91,
    ...overrides,
  };
}

/** A form roughly shaped like the Annex "B" declaration, without depending on that shape. */
const FORM = {
  personal_details: { full_name: "Juan Dela Cruz", employer: "" },
  combined_monthly_family_income: 8000,
  grounds_applied_for: ["No sufficient property", "Cannot afford the services"],
  owns_real_property_over_300k: false,
  supporting_documents: [],
};

function renderQueue() {
  return render(
    <MemoryRouter>
      <LawyerScreeningQueuePage />
    </MemoryRouter>,
  );
}

const openForm = () =>
  fireEvent.click(screen.getByRole("button", { name: "View application for request #12" }));

describe("LawyerScreeningQueuePage — reading the submitted application", () => {
  beforeEach(() => {
    mockedLegacy.mockResolvedValue([]);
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

  it("opens a certificate-only request to its certificate, saying there is no form", async () => {
    mockedList.mockResolvedValue([submission()]);
    renderQueue();

    await screen.findByRole("button", { name: "Approve request #12" });
    openForm();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/no application form attached/i)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Open certificate" })).toBeInTheDocument();
  });

  it("offers only Approve and Deny on a pending request", async () => {
    mockedList.mockResolvedValue([submission({ form_data: { full_name: "Juan" } })]);
    renderQueue();

    await screen.findByRole("button", { name: "Approve request #12" });
    expect(screen.getByRole("button", { name: "Deny request #12" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Downloads for request #12" })).not.toBeInTheDocument();
  });

  it("puts the downloads for an approved request in the popup", async () => {
    mockedList.mockResolvedValue([
      submission({
        status: "approved",
        form_data: { full_name: "Juan" },
        form_soft_deleted_at: "2026-10-01T00:00:00Z",
      }),
    ]);
    renderQueue();

    // The queue opens on Pending.
    fireEvent.click(await screen.findByRole("button", { name: /^Approved/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Downloads for request #12" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Annex B-1 (PDF)" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Application form (PDF)" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Uploaded files" })).toBeInTheDocument();
    expect(within(dialog).getByText(/removed from the platform on/i)).toBeInTheDocument();
  });

  it("shows the submitted answers", async () => {
    mockedList.mockResolvedValue([submission({ form_data: FORM })]);
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Pro-bono application #12")).toBeInTheDocument();

    // Nested section, humanised key, and the value beneath it.
    expect(within(dialog).getByText("Personal details")).toBeInTheDocument();
    expect(within(dialog).getByText("Juan Dela Cruz")).toBeInTheDocument();
    expect(within(dialog).getByText("Combined monthly family income")).toBeInTheDocument();
    expect(within(dialog).getByText("8000")).toBeInTheDocument();

    // Multi-select grounds, each its own line.
    expect(within(dialog).getByText("No sufficient property")).toBeInTheDocument();
    expect(within(dialog).getByText("Cannot afford the services")).toBeInTheDocument();
  });

  it("shows a declined ground as No and a blank answer as unanswered", async () => {
    mockedList.mockResolvedValue([submission({ form_data: FORM })]);
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();
    const dialog = await screen.findByRole("dialog");

    // The reviewer has to be able to tell "declared they own no property over ₱300,000" from
    // "never answered that question" — they carry different weight on a statutory declaration.
    expect(within(dialog).getByText("No")).toBeInTheDocument();
    expect(within(dialog).getByText("—")).toBeInTheDocument();
    expect(within(dialog).getByText("None")).toBeInTheDocument();
  });

  it("calls an empty form out rather than showing a blank panel", async () => {
    mockedList.mockResolvedValue([submission({ form_data: {} })]);
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();

    expect(
      await screen.findByText(/An application form was submitted, but it contains no answers/),
    ).toBeInTheDocument();
  });

  it("shows an unexpected shape verbatim instead of hiding it", async () => {
    // form_data is opaque by design, so the page has to survive a shape it did not expect —
    // and show the reviewer what actually arrived rather than an empty dialog.
    mockedList.mockResolvedValue([submission({ form_data: "a bare string" })]);
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();

    expect(await screen.findByText(/not in the expected format/)).toBeInTheDocument();
    expect(screen.getByText(/a bare string/)).toBeInTheDocument();
  });

  it("reaches the certificate without closing the form", async () => {
    // Verifying an application means checking it against the document it cites.
    mockedList.mockResolvedValue([submission({ form_data: FORM })]);
    URL.createObjectURL = jest.fn(() => "blob:certificate");
    URL.revokeObjectURL = jest.fn();
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Open certificate" }));

    await waitFor(() => expect(mockedFetch).toHaveBeenCalledWith("certs/12.jpg"));
    // Shown on the page: window.open did nothing inside the phone app.
    expect(await screen.findByRole("img", { name: "Certificate of Indigency" })).toBeInTheDocument();
  });

  it("closes on request", async () => {
    mockedList.mockResolvedValue([submission({ form_data: FORM })]);
    renderQueue();

    await screen.findByRole("button", { name: "View application for request #12" });
    openForm();
    const dialog = await screen.findByRole("dialog");

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});
