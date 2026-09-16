import { resolvePresentLane } from "../../components/Video/presentableFile";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("choosing a renderer for a presented file", () => {
  it("sends images to the image lane", () => {
    expect(resolvePresentLane("image/png", "scan.png")).toBe("image");
    expect(resolvePresentLane("IMAGE/JPEG", "id.jpg")).toBe("image");
  });

  it("sends PDFs to the browser's own viewer", () => {
    expect(resolvePresentLane("application/pdf", "annex-b.pdf")).toBe("embed");
  });

  it("sends a DOCX to the document renderer", () => {
    expect(resolvePresentLane(DOCX, "petition.docx")).toBe("docx");
  });

  describe("when the upload did not declare a usable type", () => {
    // The case that sent a real petition to the embed lane, where the browser could only offer
    // it as a download: uploads regularly arrive with no type or as octet-stream.
    it.each(["", undefined, "application/octet-stream"])("believes the extension for %p", (mime) => {
      expect(resolvePresentLane(mime, "Petition for Certiorari under Rule 66 (1).docx")).toBe("docx");
    });

    it("is not fooled by the extension appearing mid-name", () => {
      expect(resolvePresentLane("", "notes-about-docx-files.txt")).toBe("embed");
    });

    it("does not second-guess a type that did say something", () => {
      expect(resolvePresentLane("application/pdf", "mislabelled.docx")).toBe("embed");
    });
  });
});
