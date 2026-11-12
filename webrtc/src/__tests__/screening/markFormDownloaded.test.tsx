// Tests that saving an approved form's files stamps it as downloaded, without ever turning a
// failed stamp into a failed download. If these fail, the expiry chip could show a form as
// unsaved after the lawyer already has it, or a server hiccup could block a download that
// otherwise would have worked.
import { stampFormDownloaded } from "../../components/Screening/LawyerScreeningQueuePage";
import { markFormDownloaded } from "../../components/Screening/screeningApi";
import { QueueRow } from "../../components/Screening/queueRows";

jest.mock("../../components/Screening/screeningApi", () => ({
  markFormDownloaded: jest.fn(),
}));
const mockedMark = markFormDownloaded as jest.MockedFunction<typeof markFormDownloaded>;

const row = (over: Partial<QueueRow> = {}): QueueRow => ({
  key: "sub-7",
  source: "submission",
  id: 7,
  status: "approved",
  createdAt: "2026-10-01T00:00:00Z",
  clientId: 49,
  clientNpub: "npub1abc",
  hasForm: true,
  formData: { full_name: "Juan" },
  documentKeys: [],
  signedDeclarationKey: null,
  formDeletedAt: "2026-11-01T00:00:00Z",
  formDownloadedAt: null,
  reviewerNotes: null,
  withoutCertificate: false,
  clientCountry: null,
  locationCheck: null,
  reason: null,
  chatAllowed: false,
  ...over,
});

describe("stampFormDownloaded", () => {
  beforeEach(() => mockedMark.mockReset());

  it("stamps a submission row's id", () => {
    mockedMark.mockResolvedValue(undefined);
    stampFormDownloaded(row({ id: 42 }));
    expect(mockedMark).toHaveBeenCalledWith(42);
    expect(mockedMark).toHaveBeenCalledTimes(1);
  });

  it("never calls the endpoint for a legacy approval, which has no form_downloaded_at column", () => {
    stampFormDownloaded(row({ source: "legacy_approval" }));
    expect(mockedMark).not.toHaveBeenCalled();
  });

  it("a rejected stamp is swallowed, not thrown", () => {
    mockedMark.mockRejectedValue(new Error("network error"));
    expect(() => stampFormDownloaded(row())).not.toThrow();
  });
});
